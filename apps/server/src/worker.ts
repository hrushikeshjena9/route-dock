import type { ProviderId } from "@routedock/contracts";
import { PROVIDERS } from "@routedock/providers";
import { syncModelsDev, syncProviders, syncPublicCatalog, syncReviewed, withLease } from "@routedock/registry";
import type { Ctx } from "./app-context";
import { catalogFetch } from "./net";
import { testAccount } from "./services/accounts";
import { runHealthChecks } from "./services/health";
import { readSettings } from "./services/settings";

/** Reads every catalog that needs no key. A failing source never removes data and never stops the others. */
export async function syncCatalogs(ctx: Ctx): Promise<void> {
  const fetch = catalogFetch(ctx.http, true);
  const { config, db } = ctx;
  const base = (p: ProviderId) => config.ROUTEDOCK_PROVIDER_BASE_URLS[p] ?? PROVIDERS[p].baseUrl;
  const steps: [string, () => Promise<unknown>][] = [
    ["models.dev", () => syncModelsDev(db, fetch, { openrouter: config.ROUTEDOCK_CATALOG_OPENROUTER })], ["cerebras", () => syncPublicCatalog(db, fetch, "cerebras", base("cerebras"))],
    ...(config.ROUTEDOCK_CATALOG_OPENROUTER ? [["openrouter", () => syncPublicCatalog(db, fetch, "openrouter", base("openrouter"))] as [string, () => Promise<unknown>]] : []),
    ["reviewed", () => syncReviewed(db, config.ROUTEDOCK_CATALOG_DIR)],
  ];
  await syncProviders(db);
  for (const [name, run] of steps) {
    try { await run(); } catch (e) { ctx.log.warn({ source: name, reason: (e as Error).message }, "catalog sync failed"); }
  }
}

export async function cleanUp(ctx: Ctx): Promise<void> {
  const { retentionDays } = await readSettings(ctx);
  const old = new Date(Date.now() - retentionDays * 86_400_000);
  await ctx.db.$transaction([
    ctx.db.requestLog.deleteMany({ where: { createdAt: { lt: old } } }), ctx.db.healthCheck.deleteMany({ where: { checkedAt: { lt: old } } }), ctx.db.reasoningState.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
    ctx.db.syncRun.deleteMany({ where: { startedAt: { lt: new Date(Date.now() - 90 * 86_400_000) } } }), ctx.db.auditLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 365 * 86_400_000) } } }),
    ctx.db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
  ]);
}

/** Wakes once a minute and runs whatever is due. A lease in the database keeps replicas from doing the same work. */
export class Worker {
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<void> | null = null;
  private readonly startedAt = Date.now();
  constructor(private readonly ctx: Ctx, private readonly syncOnStart: boolean) {}

  start() {
    const tick = () => {
      if (!this.busy) this.busy = this.run().catch((e: Error) => this.ctx.log.error({ reason: e.message }, "background work failed")).finally(() => { this.busy = null; });
      this.timer = setTimeout(tick, 55_000 + Math.random() * 10_000);
    };
    this.timer = setTimeout(tick, 1000);
  }
  async stop() { clearTimeout(this.timer); await Promise.race([this.busy, new Promise((r) => setTimeout(r, 5000).unref())]); }

  async run(now = Date.now()): Promise<void> {
    const { ctx } = this;
    const s = await readSettings(ctx);
    const due = async (job: string, everyMs: number, work: () => Promise<void>, notBefore = 0) => {
      const key = `last:${job}`;
      const last = Number((await ctx.db.setting.findUnique({ where: { key } }))?.value ?? 0);
      if (now - Math.max(last, notBefore) < everyMs) return;
      await withLease(ctx.db, `job:${job}`, 1800, async () => {
        await ctx.db.setting.upsert({ where: { key }, create: { key, value: now }, update: { value: now } });
        await work();
      });
    };
    await due("health", s.healthCheckMinutes * 60_000, () => runHealthChecks(ctx));
    // Without an update at start, the first one comes a full interval later.
    await due("catalog", s.catalogSyncHours * 3600_000, () => syncCatalogs(ctx), this.syncOnStart ? 0 : this.startedAt);
    await due("accounts", 24 * 3600_000, async () => {
      for (const a of await ctx.db.providerAccount.findMany({ select: { id: true, userId: true } })) await testAccount(ctx, a.userId, a.id).catch(() => undefined);
    });
    await due("cleanup", 6 * 3600_000, () => cleanUp(ctx));
  }
}
