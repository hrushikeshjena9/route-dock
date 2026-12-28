import type { ProviderId, SourceTier } from "@routedock/contracts";
import { blendedPrice, formatDecimal, parseDecimal } from "@routedock/core";
import type { Db, Tx } from "@routedock/db";
import { Prisma } from "@routedock/db";
import type { DiscoveredModel } from "@routedock/providers";
import { CATALOG_ADAPTERS } from "@routedock/providers";
import { decideField, massRemoval, priceKey, suspiciousPrice, trust } from "./rules";
import type { FieldProvenance } from "./rules";

/** Per-field sources, used by reviewed entries where each value has its own page. */
export type IncomingModel = DiscoveredModel & { sources?: Record<string, { url: string; verifiedAt: Date }> };

export interface ApplyInput {
  source: string;
  providerId: ProviderId;
  tier: SourceTier;
  sourceUrl: string;
  models: IncomingModel[];
  skipped?: number;
  /** The list is complete and the same for everyone, so a missing model really is gone. */
  authoritative: boolean;
  /** The account whose key was used. Private models become visible to its owner only. */
  account?: { id: string; userId: string };
  now?: Date;
}
export interface ApplyResult { status: "ok" | "held"; discovered: number; created: number; updated: number; queued: number; skipped: number }

const FIELDS = [
  "name", "description", "contextWindow", "servingContextLength", "maxOutputTokens", "inputModalities", "outputModalities",
  "lifecycle", "retiresAt", "releasedAt",
] as const;
const json = (v: unknown) => (v === undefined || v === null ? Prisma.JsonNull : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));
const comparable = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
const decimal = (v: { toFixed(): string } | null) => (v === null ? null : formatDecimal(parseDecimal(v.toFixed())));

type Review = { modelId: string | null; field: string; reason: string; currentValue: unknown; proposedValue: unknown };

/** Two updates of one provider can add the same new model at the same moment. The second then starts over and finds it. */
export async function applyModels(db: Db, input: ApplyInput): Promise<ApplyResult> {
  try {
    return await applyOnce(db, input);
  } catch (e) {
    if ((e as { code?: string }).code !== "P2002") throw e;
    return applyOnce(db, input);
  }
}

/** Without this, a list that needs a key can only add models, because one key may see less than another. */
const listIsPublic = (providerId: ProviderId) => CATALOG_ADAPTERS[providerId].auth !== "required";

async function applyOnce(db: Db, input: ApplyInput): Promise<ApplyResult> {
  const now = input.now ?? new Date();
  const result: ApplyResult = { status: "ok", discovered: input.models.length, created: 0, updated: 0, queued: 0, skipped: input.skipped ?? 0 };
  const localOnly = input.providerId === "ollama";
  const scopeOf = (m: IncomingModel) => (localOnly || m.private ? (input.account?.userId ?? null) : "global");
  // The last entry wins if a source repeats an identifier.
  const incoming = [...new Map(input.models.filter((m) => scopeOf(m) !== null).map((m) => [`${scopeOf(m)}|${m.providerModelId}`, m])).values()];

  const scopes = ["global", ...(input.account ? [input.account.userId] : [])];
  const existing = await db.model.findMany({
    where: { providerId: input.providerId, scope: { in: scopes } },
    include: { prices: { where: { effectiveTo: null } }, capabilities: true, _count: { select: { access: true } } },
  });
  const gone: { id: string; data: Prisma.ModelUpdateInput }[] = [];
  const byKey = new Map(existing.map((m) => [`${m.scope}|${m.providerModelId}`, m]));

  if (input.authoritative) {
    const listed = new Set(incoming.map((m) => m.providerModelId));
    const active = existing.filter((m) => m.scope === "global" && m.lifecycle !== "delisted" && trustedBy(m.provenance, input.tier));
    const missing = active.filter((m) => !listed.has(m.providerModelId));
    const allowKey = `allow-shrink:${input.source}`;
    // An administrator accepted a certain number of models. Losing more than that is a new question.
    const accepted = (await db.setting.findUnique({ where: { key: allowKey } }))?.value as { remaining?: number } | null | undefined;
    const allowed = !!accepted && active.length - missing.length >= (accepted.remaining ?? 0);
    if (massRemoval(active.length, missing.length) && !allowed) {
      await queue(db, input, [{
        modelId: null, field: "catalog", currentValue: active.length, proposedValue: active.length - missing.length,
        reason: `${missing.length} of ${active.length} models disappeared at once. Nothing from this run was applied.`,
      }], result);
      return { ...result, status: "held" };
    }
    await db.setting.deleteMany({ where: { key: allowKey } });
    for (const m of missing) {
      const missed = m.missedSyncs + 1;
      gone.push({ id: m.id, data: { missedSyncs: missed, ...(missed >= 2 || allowed ? { lifecycle: "delisted" } : {}) } });
    }
    // A model that only users' keys have shown, and that no connected account lists any more. This source then has the last word.
    if (incoming.length && !listIsPublic(input.providerId)) {
      for (const m of existing) {
        if (m.scope !== "global" || m.lifecycle === "delisted" || m._count.access || listed.has(m.providerModelId) || trustedBy(m.provenance, input.tier) || listingOf(m.provenance)?.source !== "official_api") continue;
        const missed = m.missedSyncs + 1;
        const listing = { source: input.tier, sourceUrl: input.sourceUrl, verifiedAt: now.toISOString() };
        gone.push({ id: m.id, data: { missedSyncs: missed, ...(missed >= 2 ? { lifecycle: "delisted", provenance: json({ ...(m.provenance as object), listing }) } : {}) } });
      }
    }
  }

  const familyIds = await ensureFamilies(db, incoming);
  const seen: string[] = [];
  const CHUNK = 40;
  for (let i = 0; i < incoming.length; i += CHUNK) {
    const reviews: Review[] = [];
    await db.$transaction(async (tx) => {
      for (const m of incoming.slice(i, i + CHUNK)) {
        const scope = scopeOf(m) as string;
        const current = byKey.get(`${scope}|${m.providerModelId}`);
        const outcome = await applyOne(tx, input, m, scope, current, familyIds, reviews, now);
        seen.push(outcome.id);
        if (outcome.created) result.created++; else if (outcome.changed) result.updated++;
      }
    }, { timeout: 60_000, maxWait: 20_000 });
    await queue(db, input, reviews, result);
  }

  for (const g of gone) await db.model.update({ where: { id: g.id }, data: g.data });

  if (input.account) {
    const accountId = input.account.id;
    await db.$transaction([
      db.accountModel.deleteMany({ where: { accountId, modelId: { notIn: seen } } }),
      db.accountModel.createMany({ data: seen.map((modelId) => ({ accountId, modelId, lastSeenAt: now })), skipDuplicates: true }),
      db.accountModel.updateMany({ where: { accountId }, data: { lastSeenAt: now } }),
      // A private model that none of the owner's accounts lists any more is gone.
      db.model.updateMany({ where: { providerId: input.providerId, scope: input.account.userId, access: { none: {} } }, data: { lifecycle: "delisted" } }),
    ]);
  }
  if (input.models.some((m) => m.popularityRank)) {
    await db.$executeRaw`UPDATE "ModelFamily" f SET "popularityRank" = r.rank, "updatedAt" = now()
      FROM (SELECT "familyId", MIN("popularityRank") AS rank FROM "Model" WHERE "popularityRank" IS NOT NULL AND "familyId" IS NOT NULL GROUP BY "familyId") r
      WHERE f.id = r."familyId" AND f."popularityRank" IS DISTINCT FROM r.rank`;
  }
  return result;
}

const listingOf = (provenance: unknown) => (provenance as Record<string, FieldProvenance> | null)?.["listing"];
function trustedBy(provenance: unknown, tier: SourceTier): boolean {
  const p = listingOf(provenance);
  return !!p && trust(p.source) >= trust(tier);
}

type Existing = Prisma.ModelGetPayload<{ include: { prices: true; capabilities: true } }>;

async function applyOne(
  tx: Tx, input: ApplyInput, m: IncomingModel, scope: string, current: Existing | undefined,
  families: Map<string, string>, reviews: Review[], now: Date,
): Promise<{ id: string; created: boolean; changed: boolean }> {
  const origin = (field: string): FieldProvenance => ({
    source: input.tier, sourceUrl: m.sources?.[field]?.url ?? input.sourceUrl, verifiedAt: (m.sources?.[field]?.verifiedAt ?? now).toISOString(),
  });
  const provenance: Record<string, FieldProvenance> = { ...((current?.provenance as unknown as Record<string, FieldProvenance> | undefined) ?? {}) };
  const data: Prisma.ModelUncheckedUpdateInput = {};
  const own: Review[] = [];
  let changed = false;

  for (const field of FIELDS) {
    const value = m[field];
    if (value === undefined) continue;
    const before = current?.[field];
    // Fallback names and states written when a model was first seen carry no provenance.
    const d = decideField(field, comparable(before), provenance[field], comparable(value), input.tier);
    if (field === "lifecycle" && current?.lifecycle === "delisted" && d.do === "keep") continue;
    if (d.do === "set") { (data as Record<string, unknown>)[field] = value; provenance[field] = origin(field); changed ||= JSON.stringify(comparable(before)) !== JSON.stringify(comparable(value)); }
    else if (d.do === "refresh") provenance[field] = origin(field);
    else if (d.do === "review") own.push({ modelId: "", field, reason: d.reason, currentValue: comparable(before), proposedValue: comparable(value) });
  }
  if (m.apiFacts && Object.keys(m.apiFacts).length) {
    const before = (current?.apiFacts as Record<string, unknown> | undefined) ?? {};
    const lower = provenance["apiFacts"] && trust(input.tier) > trust(provenance["apiFacts"].source);
    data.apiFacts = json(lower ? { ...m.apiFacts, ...before } : { ...before, ...m.apiFacts });
    if (!lower) provenance["apiFacts"] = origin("apiFacts");
  }
  if (m.familyKey) data.familyId = families.get(m.familyKey) ?? null;
  if (m.popularityRank) data.popularityRank = m.popularityRank;
  // A provider's own public list decides whether a model still exists. Being named elsewhere does not bring it back.
  const counts = !provenance["listing"] || trust(input.tier) <= trust(provenance["listing"].source) || !listIsPublic(input.providerId);
  if (!provenance["listing"] || trust(input.tier) <= trust(provenance["listing"].source)) provenance["listing"] = origin("listing");
  // Listed again after having disappeared.
  if (current?.lifecycle === "delisted" && data.lifecycle === undefined && trust(input.tier) <= trust(provenance["listing"].source)) data.lifecycle = m.lifecycle ?? "active";
  Object.assign(data, { provenance: json(provenance), ...(counts ? { missedSyncs: 0 } : {}), lastSeenAt: now });

  let id: string;
  if (current) {
    id = current.id;
  } else {
    const created = await tx.model.create({
      data: { ...(data as Prisma.ModelUncheckedCreateInput), name: m.name ?? m.providerModelId, providerId: input.providerId, providerModelId: m.providerModelId, scope },
      select: { id: true },
    });
    id = created.id;
  }

  const priced = await applyPrices(tx, input, m, id, current, own, now, origin);
  if (current) await tx.model.update({ where: { id }, data: { ...data, ...priced.columns } });
  else if (Object.keys(priced.columns).length) await tx.model.update({ where: { id }, data: priced.columns });
  changed ||= priced.changed;

  for (const [capability, support] of Object.entries(m.capabilities ?? {})) {
    const before = current?.capabilities.find((c) => c.capability === capability);
    if (before && trust(input.tier) > trust(before.source as SourceTier)) continue;
    const o = origin(`capabilities.${capability}`);
    const row = { support, source: o.source, sourceUrl: o.sourceUrl, verifiedAt: new Date(o.verifiedAt) };
    if (before) await tx.modelCapability.update({ where: { id: before.id }, data: row });
    else await tx.modelCapability.create({ data: { modelId: id, capability, ...row } });
    changed ||= before?.support !== support;
  }
  if (m.aliases?.length) {
    // An alias such as "latest" moves to a newer model over time.
    await tx.modelAlias.deleteMany({ where: { providerId: input.providerId, alias: { in: m.aliases }, modelId: { not: id }, model: { scope } } });
    await tx.modelAlias.createMany({ data: m.aliases.filter((a) => a !== m.providerModelId).map((alias) => ({ providerId: input.providerId, alias, modelId: id })), skipDuplicates: true });
  }
  reviews.push(...own.map((r) => ({ ...r, modelId: id })));
  return { id, created: !current, changed };
}

async function applyPrices(
  tx: Tx, input: ApplyInput, m: IncomingModel, modelId: string, current: Existing | undefined, reviews: Review[], now: Date,
  origin: (f: string) => FieldProvenance,
): Promise<{ columns: Prisma.ModelUncheckedUpdateInput; changed: boolean }> {
  if (!m.prices) return { columns: {}, changed: false };
  const before = current?.prices ?? [];
  const beforeTier = before[0]?.source as SourceTier | undefined;
  // "No price" removes only what the same kind of source said earlier. It never outweighs a price from somewhere else.
  if (!m.prices.length && beforeTier !== input.tier) return { columns: {}, changed: false };
  const pinned = (current?.provenance as Record<string, FieldProvenance> | undefined)?.["price"]?.pinned;
  const old = new Map(before.map((p) => [priceKey({ component: p.component as "input", unit: p.unit as "per_request", conditions: p.conditions ?? undefined }), p]));
  const next = new Map(m.prices.map((p) => [priceKey(p), { ...p, amountUsd: p.amountUsd === null ? null : formatDecimal(parseDecimal(p.amountUsd)) }]));
  const main = [["input", priceKey({ component: "input", unit: "per_1m_tokens" })], ["output", priceKey({ component: "output", unit: "per_1m_tokens" })]] as const;

  if (pinned || (beforeTier && trust(input.tier) > trust(beforeTier))) {
    for (const [component, key] of main) {
      const a = decimal(old.get(key)?.amountUsd ?? null), b = next.get(key)?.amountUsd ?? null;
      if (a !== null && b !== null && a !== b) reviews.push({ modelId, field: `price.${component}`, reason: pinned ? "The source now disagrees with a manual override" : "Two sources disagree", currentValue: a, proposedValue: b });
    }
    return { columns: {}, changed: false };
  }
  if (beforeTier && beforeTier === input.tier) {
    let hold = false;
    for (const [component, key] of main) {
      const a = decimal(old.get(key)?.amountUsd ?? null), b = next.get(key)?.amountUsd ?? null;
      const reason = suspiciousPrice(a, b);
      if (reason) { hold = true; reviews.push({ modelId, field: `price.${component}`, reason, currentValue: a, proposedValue: b }); }
    }
    if (hold) return { columns: {}, changed: false };
  }

  const o = origin("price");
  const keep: string[] = [];
  const close: string[] = [];
  const add: Prisma.ModelPricingCreateManyInput[] = [];
  for (const [key, p] of next) {
    const b = old.get(key);
    if (b && decimal(b.amountUsd) === p.amountUsd) { keep.push(b.id); continue; }
    if (b) close.push(b.id);
    add.push({
      modelId, component: p.component, amountUsd: p.amountUsd, unit: p.unit, ...(p.conditions ? { conditions: json(p.conditions) } : {}),
      effectiveFrom: now, source: o.source, sourceUrl: o.sourceUrl, verifiedAt: new Date(o.verifiedAt),
    });
  }
  for (const [key, b] of old) if (!next.has(key)) close.push(b.id);
  if (keep.length) await tx.modelPricing.updateMany({ where: { id: { in: keep } }, data: { source: o.source, sourceUrl: o.sourceUrl, verifiedAt: new Date(o.verifiedAt) } });
  if (close.length) await tx.modelPricing.updateMany({ where: { id: { in: close } }, data: { effectiveTo: now } });
  if (add.length) await tx.modelPricing.createMany({ data: add });
  const inputPrice = next.get(main[0][1])?.amountUsd ?? null, outputPrice = next.get(main[1][1])?.amountUsd ?? null;
  return { columns: { inputPrice, outputPrice, blendedPrice: blendedPrice(inputPrice, outputPrice) }, changed: add.length + close.length > 0 };
}

async function ensureFamilies(db: Db, models: IncomingModel[]): Promise<Map<string, string>> {
  const keys = [...new Set(models.flatMap((m) => (m.familyKey ? [m.familyKey] : [])))];
  if (!keys.length) return new Map();
  await db.modelFamily.createMany({ data: keys.map((key) => ({ key })), skipDuplicates: true });
  return new Map((await db.modelFamily.findMany({ where: { key: { in: keys } } })).map((f) => [f.key, f.id]));
}

/** Adds review items, skipping ones already open or already rejected with the same value. */
async function queue(db: Db, input: ApplyInput, reviews: Review[], result: ApplyResult) {
  if (!reviews.length) return;
  const earlier = await db.modelReview.findMany({
    where: { providerId: input.providerId, status: { in: ["open", "rejected"] }, OR: reviews.map((r) => ({ modelId: r.modelId, field: r.field })) },
  });
  const key = (r: { modelId: string | null; field: string; proposedValue: unknown }) => `${r.modelId}|${r.field}|${JSON.stringify(r.proposedValue)}`;
  const known = new Set(earlier.map(key));
  const fresh = reviews.filter((r) => !known.has(key(r)));
  if (!fresh.length) return;
  await db.modelReview.createMany({
    data: fresh.map((r) => ({
      modelId: r.modelId, field: r.field, reason: r.reason, currentValue: json(r.currentValue), proposedValue: json(r.proposedValue),
      providerId: input.providerId, source: input.tier, sourceUrl: input.sourceUrl,
    })),
  });
  result.queued += fresh.length;
}
