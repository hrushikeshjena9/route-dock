import type { IncomingHttpHeaders } from "node:http";
import { GatewayError } from "@routedock/core";
import { isWellFormedApiKey } from "@routedock/crypto";
import type { Ctx } from "../app-context";
import type { RateLimiter } from "./limits";

/** Who is calling: an API key, or a signed-in user in the playground. */
export interface Caller {
  userId: string;
  apiKeyId: string | null;
  allowedModels: string[];
  pinnedAccountId: string | null;
}

const refuse = (why: string) => new GatewayError("invalid_api_key", `${why} Create or check keys under API Keys in RouteDock.`);

export function readKey(headers: IncomingHttpHeaders): string | null {
  const bearer = /^Bearer\s+(\S+)$/i.exec(headers.authorization ?? "")?.[1];
  const other = headers["x-api-key"];
  return bearer ?? (typeof other === "string" ? other.trim() : null);
}

export async function authenticate(ctx: Ctx, limiter: RateLimiter, headers: IncomingHttpHeaders, countRequest = true): Promise<Caller> {
  const secret = readKey(headers);
  if (!secret) throw refuse("No RouteDock API key was sent.");
  if (!isWellFormedApiKey(secret)) throw refuse("This is not a RouteDock API key. RouteDock keys start with rdk_.");
  const digests = ctx.vault.apiKeyDigests(secret);
  const key = await ctx.db.aPIKey.findFirst({ where: { digest: { in: digests } } });
  if (!key) throw refuse("This RouteDock API key does not exist.");
  if (key.revokedAt) throw refuse("This RouteDock API key was revoked.");
  if (key.expiresAt && key.expiresAt <= new Date()) throw refuse("This RouteDock API key has expired.");
  if (key.digest !== digests[0]) await ctx.db.aPIKey.update({ where: { id: key.id }, data: { digest: digests[0] as string } });
  if (countRequest && key.requestsPerMinute) {
    const wait = limiter.take(key.id, key.requestsPerMinute);
    if (wait) throw new GatewayError("rate_limited", `This key is limited to ${key.requestsPerMinute} requests per minute.`, { retryAfter: String(wait) });
  }
  if (countRequest && key.monthlyBudgetUsd) {
    const spent = await spentThisMonth(ctx, key.id);
    if (spent >= Number(key.monthlyBudgetUsd)) {
      throw new GatewayError("budget_exceeded", `This key has reached its estimated monthly budget of $${Number(key.monthlyBudgetUsd)}.`);
    }
  }
  return { userId: key.userId, apiKeyId: key.id, allowedModels: key.allowedModels, pinnedAccountId: key.providerAccountId };
}

export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
export async function spentThisMonth(ctx: Ctx, keyId: string): Promise<number> {
  const sum = await ctx.db.usageRecord.aggregate({ where: { keyRef: keyId, day: { gte: monthStart() } }, _sum: { estimatedCostUsd: true } });
  return Number(sum._sum.estimatedCostUsd ?? 0);
}
