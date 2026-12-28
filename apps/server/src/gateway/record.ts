import type { PriceConditions, PriceComponent, PriceUnit } from "@routedock/contracts";
import type { PriceRow, Usage } from "@routedock/core";
import { estimateCost, formatDecimal, parseDecimal } from "@routedock/core";
import type { Ctx } from "../app-context";
import type { Caller } from "./auth";

export interface RequestRecord {
  id: string;
  caller: Caller;
  modelId: string | null;
  label: string;
  providerId: string;
  route: string;
  status: number;
  errorCode: string | null;
  startedAt: Date;
  latencyMs: number;
  firstTokenMs: number | null;
  usage: Usage;
}

export async function currentPrices(ctx: Ctx, modelId: string): Promise<PriceRow[]> {
  const rows = await ctx.db.modelPricing.findMany({ where: { modelId, effectiveTo: null } });
  return rows.map((p) => ({
    component: p.component as PriceComponent, amountUsd: p.amountUsd === null ? null : formatDecimal(parseDecimal(p.amountUsd.toFixed())),
    unit: p.unit as PriceUnit, conditions: p.conditions as PriceConditions | null,
  }));
}

/** Writes the log entry and the daily total. Returns the estimate, or null when it cannot be known. */
export async function recordRequest(ctx: Ctx, r: RequestRecord): Promise<string | null> {
  const { caller, usage } = r;
  let cost: string | null = null;
  try {
    if (r.modelId && usage.inputTokens !== null) cost = estimateCost(await currentPrices(ctx, r.modelId), usage, r.startedAt).usd;
    const ok = r.status < 400;
    const day = new Date(r.startedAt.toISOString().slice(0, 10));
    const unpriced = usage.inputTokens !== null && cost === null ? 1 : 0;
    await ctx.db.$transaction([
      ctx.db.requestLog.create({
        data: {
          id: r.id, userId: caller.userId, apiKeyId: caller.apiKeyId, modelId: r.modelId, modelLabel: r.label.slice(0, 300), providerId: r.providerId, route: r.route,
          status: r.status, errorCode: r.errorCode, latencyMs: r.latencyMs, firstTokenMs: r.firstTokenMs, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
          cachedTokens: usage.cachedInputTokens, cacheWriteTokens: usage.cacheWriteTokens, reasoningTokens: usage.reasoningTokens, estimatedCostUsd: cost, createdAt: r.startedAt,
        },
      }),
      ctx.db.$executeRaw`
        INSERT INTO "UsageRecord" ("id","userId","day","modelLabel","providerId","keyRef","requests","errors","inputTokens","outputTokens","estimatedCostUsd","unpricedRequests")
        VALUES (gen_random_uuid(), ${caller.userId}::uuid, ${day}::date, ${r.label.slice(0, 300)}, ${r.providerId}, ${caller.apiKeyId ?? "session"}, 1, ${ok ? 0 : 1}, ${usage.inputTokens ?? 0}, ${usage.outputTokens ?? 0}, ${cost ?? "0"}::numeric, ${unpriced})
        ON CONFLICT ("userId","day","modelLabel","keyRef") DO UPDATE SET
          "requests" = "UsageRecord"."requests" + 1, "errors" = "UsageRecord"."errors" + EXCLUDED."errors",
          "inputTokens" = "UsageRecord"."inputTokens" + EXCLUDED."inputTokens", "outputTokens" = "UsageRecord"."outputTokens" + EXCLUDED."outputTokens",
          "estimatedCostUsd" = "UsageRecord"."estimatedCostUsd" + EXCLUDED."estimatedCostUsd", "unpricedRequests" = "UsageRecord"."unpricedRequests" + EXCLUDED."unpricedRequests"`,
      ...(caller.apiKeyId ? [
        ctx.db.aPIKey.updateMany({ where: { id: caller.apiKeyId }, data: { lastUsedAt: new Date() } }),
        ...(ok ? [ctx.db.harnessConnection.updateMany({ where: { apiKeyId: caller.apiKeyId, firstRequestAt: null }, data: { firstRequestAt: r.startedAt } })] : []),
      ] : []),
    ]);
  } catch (e) {
    // The user already has the answer, so a failed write must not become a failed request.
    ctx.log.error({ requestId: r.id, reason: (e as Error).message }, "usage could not be recorded");
  }
  return cost;
}
