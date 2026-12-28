import type { ProviderId } from "@routedock/contracts";
import type { Db } from "@routedock/db";
import type { CatalogFetch } from "@routedock/providers";
import { CATALOG_ADAPTERS, MODELS_DEV_IDS, MODELS_DEV_URL, parseModelsDev, PROVIDERS } from "@routedock/providers";
import { readReviewed, toIncoming } from "./reviewed";
import { applyModels } from "./sync";
import type { ApplyInput, ApplyResult } from "./sync";

export async function syncProviders(db: Db) {
  for (const p of Object.values(PROVIDERS)) {
    const row = { name: p.name, docsUrl: p.docsUrl, statusUrl: p.statusUrl, gatewaySupport: p.gateway };
    await db.provider.upsert({ where: { id: p.id }, create: { id: p.id, ...row }, update: row });
  }
}

/**
 * Takes a lease row so two replicas never run the same job together. A row is used, not an
 * advisory lock, because pooled connections can release a session lock from the wrong session.
 */
export async function withLease<T>(db: Db, name: string, seconds: number, work: () => Promise<T>): Promise<T | null> {
  const key = `lease:${name}`;
  const until = Date.now() + seconds * 1000;
  const taken = await db.$queryRaw<{ key: string }[]>`
    INSERT INTO "Setting" ("key", "value", "updatedAt") VALUES (${key}, jsonb_build_object('until', ${until}::bigint), now())
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now()
    WHERE ("Setting"."value"->>'until')::bigint < ${Date.now()}::bigint
    RETURNING "key"`;
  if (!taken.length) return null;
  try {
    return await work();
  } finally {
    await db.setting.deleteMany({ where: { key } });
  }
}

async function recorded(db: Db, source: string, work: () => Promise<ApplyResult>): Promise<ApplyResult | null> {
  return withLease(db, `sync:${source}`, 900, async () => {
    const run = await db.syncRun.create({ data: { source } });
    try {
      const { status, ...counts } = await work();
      await db.syncRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), status, ...counts } });
      return { status, ...counts };
    } catch (e) {
      await db.syncRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), status: "failed", error: (e as Error).message.slice(0, 500) } });
      throw e;
    }
  });
}
const total = (rs: ApplyResult[]): ApplyResult => rs.reduce((a, r) => ({
  status: a.status === "held" || r.status === "held" ? "held" : "ok", discovered: a.discovered + r.discovered, created: a.created + r.created,
  updated: a.updated + r.updated, queued: a.queued + r.queued, skipped: a.skipped + r.skipped,
}), { status: "ok", discovered: 0, created: 0, updated: 0, queued: 0, skipped: 0 });

export function syncModelsDev(db: Db, fetch: CatalogFetch, options: { openrouter: boolean }) {
  return recorded(db, "models.dev", async () => {
    const res = await fetch(MODELS_DEV_URL);
    if (res.status !== 200) throw new Error(`models.dev answered HTTP ${res.status}`);
    const results: ApplyResult[] = [];
    for (const providerId of Object.keys(MODELS_DEV_IDS) as ProviderId[]) {
      if (providerId === "openrouter" && !options.openrouter) continue;
      const { models, skipped } = parseModelsDev(res.json, providerId);
      results.push(await applyModels(db, { source: `models.dev:${providerId}`, providerId, tier: "aggregator", sourceUrl: "https://models.dev", models, skipped, authoritative: true }));
    }
    return total(results);
  });
}

export function syncReviewed(db: Db, dir: string) {
  return recorded(db, "reviewed", async () => {
    const results: ApplyResult[] = [];
    for (const file of readReviewed(dir)) {
      const base = { source: `reviewed:${file.provider}`, providerId: file.provider, tier: "official_docs" as const, sourceUrl: PROVIDERS[file.provider].docsUrl, authoritative: false };
      if (file.models.length) results.push(await applyModels(db, { ...base, models: toIncoming(file) }));
      const defaults = Object.entries(file.text_models?.capabilities ?? {});
      if (!defaults.length) continue;
      const all = await db.model.findMany({ where: { providerId: file.provider, outputModalities: { has: "text" } }, select: { id: true, providerModelId: true, capabilities: { select: { capability: true, source: true } } } });
      for (const [capability, v] of defaults) {
        // A value reviewed for one model is more precise than the provider-wide one.
        const own = new Set(file.models.filter((m) => m.capabilities?.[capability as "tools"]).map((m) => m.id));
        const models = all.filter((m) => !own.has(m.providerModelId));
        const row = { support: v.value, source: "official_docs", sourceUrl: v.source, verifiedAt: new Date(v.verified_at) };
        const has = (m: (typeof models)[number]) => m.capabilities.find((c) => c.capability === capability);
        await db.modelCapability.createMany({ data: models.filter((m) => !has(m)).map((m) => ({ modelId: m.id, capability, ...row })), skipDuplicates: true });
        await db.modelCapability.updateMany({ where: { capability, source: { in: ["official_docs", "aggregator"] }, modelId: { in: models.map((m) => m.id) } }, data: row });
      }
    }
    return total(results);
  });
}

/** Reads a catalog that needs no key. */
export function syncPublicCatalog(db: Db, fetch: CatalogFetch, providerId: "openrouter" | "cerebras", baseUrl: string) {
  return recorded(db, `catalog:${providerId}`, async () => {
    const a = CATALOG_ADAPTERS[providerId];
    const { models, skipped } = await a.listModels({ baseUrl, credential: null, fetch });
    return applyModels(db, { source: `catalog:${providerId}`, providerId, tier: a.tier, sourceUrl: a.sourceUrl, models, skipped, authoritative: true });
  });
}

/** Reads a catalog with a user's own key. It cannot prove a model is gone, because keys can be restricted. */
export function syncAccountCatalog(db: Db, fetch: CatalogFetch, account: { id: string; userId: string; providerId: ProviderId; baseUrl: string; credential: string | null }) {
  return recorded(db, `account:${account.id}`, async () => {
    const a = CATALOG_ADAPTERS[account.providerId];
    const { models, skipped } = await a.listModels({ baseUrl: account.baseUrl, credential: account.credential, fetch });
    const input: ApplyInput = {
      source: `catalog:${account.providerId}`, providerId: account.providerId, tier: a.tier, models, skipped, authoritative: false,
      sourceUrl: account.providerId === "ollama" ? account.baseUrl : a.sourceUrl, account: { id: account.id, userId: account.userId },
    };
    return applyModels(db, input);
  });
}
