import type { z } from "zod";
import type { DashboardDto, RequestLogDto, UsageDto, usageQuerySchema } from "@routedock/contracts";
import { formatDecimal, parseDecimal } from "@routedock/core";
import type { Ctx } from "../app-context";
import { listAccounts } from "./accounts";
import { listConnections } from "./harnesses";
import { listModels, modelsByIds, visibleTo } from "./models";

const money = (d: { toFixed(): string } | null | undefined) => formatDecimal(parseDecimal(d?.toFixed() ?? "0"));

export async function usage(ctx: Ctx, userId: string, q: z.infer<typeof usageQuerySchema>): Promise<UsageDto> {
  const today = new Date(new Date().toISOString().slice(0, 10));
  const since = new Date(today.getTime() - (q.days - 1) * 86_400_000);
  const field = q.groupBy === "day" ? "day" : q.groupBy === "model" ? "modelLabel" : "keyRef";
  const sums = { requests: true, errors: true, inputTokens: true, outputTokens: true, estimatedCostUsd: true, unpricedRequests: true } as const;
  const [groups, keys] = await Promise.all([
    ctx.db.usageRecord.groupBy({ by: [field], where: { userId, day: { gte: since } }, _sum: sums }),
    q.groupBy === "key" ? ctx.db.aPIKey.findMany({ where: { userId }, select: { id: true, name: true } }) : [],
  ]);
  const rows = groups.map((g) => {
    const raw = (g as unknown as Record<string, unknown>)[field];
    const key = raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw);
    const label = q.groupBy !== "key" ? key : key === "session" ? "Playground and checks" : (keys.find((k) => k.id === key)?.name ?? "Deleted key");
    return { key, label, requests: g._sum.requests ?? 0, inputTokens: Number(g._sum.inputTokens ?? 0), outputTokens: Number(g._sum.outputTokens ?? 0), estimatedCostUsd: money(g._sum.estimatedCostUsd), errors: g._sum.errors ?? 0, unpriced: g._sum.unpricedRequests ?? 0 };
  });
  if (q.groupBy === "day") {
    const byDay = new Map(rows.map((r) => [r.key, r]));
    rows.length = 0;
    for (let i = 0; i < q.days; i++) {
      const key = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      rows.push(byDay.get(key) ?? { key, label: key, requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: "0", errors: 0, unpriced: 0 });
    }
  } else rows.sort((a, b) => b.requests - a.requests);
  const sum = (f: "requests" | "errors" | "inputTokens" | "outputTokens" | "unpriced") => rows.reduce((n, r) => n + r[f], 0);
  return {
    totals: { requests: sum("requests"), errors: sum("errors"), inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), unpricedRequests: sum("unpriced"), estimatedCostUsd: formatDecimal(rows.reduce((n, r) => n + parseDecimal(r.estimatedCostUsd), 0n)) },
    rows: rows.map(({ errors: _e, unpriced: _u, ...r }) => r),
  };
}

export async function recentRequests(ctx: Ctx, userId: string, limit: number, before?: string): Promise<RequestLogDto[]> {
  const rows = await ctx.db.requestLog.findMany({ where: { userId, ...(before ? { createdAt: { lt: new Date(before) } } : {}) }, include: { apiKey: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: limit });
  return rows.map((r) => ({
    id: r.id, createdAt: r.createdAt.toISOString(), route: r.route, model: r.modelLabel, modelId: r.modelId, provider: r.providerId, keyName: r.apiKey?.name ?? null, status: r.status, errorCode: r.errorCode, latencyMs: r.latencyMs,
    firstTokenMs: r.firstTokenMs, inputTokens: r.inputTokens, outputTokens: r.outputTokens, estimatedCostUsd: r.estimatedCostUsd === null ? null : money(r.estimatedCostUsd),
  }));
}

export async function dashboard(ctx: Ctx, userId: string): Promise<DashboardDto> {
  const [accounts, favorites, recent, stats, connections, requests, modelCount] = await Promise.all([
    listAccounts(ctx, userId), ctx.db.favorite.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 6 }), ctx.db.recentModel.findMany({ where: { userId }, orderBy: { viewedAt: "desc" }, take: 6 }),
    usage(ctx, userId, { days: 14, groupBy: "day" }), listConnections(ctx, userId), recentRequests(ctx, userId, 8), ctx.db.model.count({ where: { AND: [visibleTo(userId), { lifecycle: { notIn: ["delisted", "retired"] } }] } }),
  ]);
  const picks = accounts.length ? await listModels(ctx, userId, { provider: [], capability: ["tools"], minContext: 64_000, favorites: false, connected: true, includeUnknown: false, includeInactive: false, outputModality: "text", sort: "popular", cursor: 0, limit: 5 }) : null;
  return {
    accounts, connections, requests, modelCount, usage: stats,
    favorites: await modelsByIds(ctx, userId, favorites.map((f) => f.modelId)), recent: await modelsByIds(ctx, userId, recent.map((r) => r.modelId)),
    recommended: { rule: "Supports tools, has a context window of at least 64,000 tokens, and is available to your connected accounts. Most popular first.", items: picks?.items ?? [] },
  };
}
