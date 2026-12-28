import type { Availability, ProviderId, ProviderStatusDto } from "@routedock/contracts";
import { redact } from "@routedock/crypto";
import { fetchStatus, PROVIDERS } from "@routedock/providers";
import type { Ctx } from "../app-context";
import { baseUrlOf } from "../app-context";
import { catalogFetch } from "../net";
import { readSettings } from "./settings";

export const UNKNOWN: ProviderStatusDto = { status: "unknown", checkedAt: null, lastSuccessAt: null, latencyMs: null, detail: "No check has run yet.", method: null, rateLimitedAt: null };
interface Check { kind: string; result: string; detail: string | null; latencyMs: number | null; checkedAt: Date }
interface Traffic { ok: number; failed: number; lastOk: Date | null; rateLimited: Date | null }
const METHODS: Record<string, string> = { status_page: "Provider status page", catalog: "Model list endpoint", account: "Your connection", requests: "Requests through this instance" };

/** Turns evidence into one status. Anything older than the freshness window counts as unknown. */
export function combineStatus(checks: Check[], traffic: Traffic, now: Date, windowMs: number): ProviderStatusDto {
  const fresh = checks.filter((c) => now.getTime() - c.checkedAt.getTime() <= windowMs);
  const latest = (kind: string) => fresh.find((c) => c.kind === kind);
  const page = latest("status_page");
  const probe = [latest("account"), latest("catalog")].filter((c) => c !== undefined).sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime())[0];
  const probes = fresh.filter((c) => c.kind !== "status_page");
  const failing = probes.length >= 2 && probes.slice(0, 2).every((c) => c.result === "unavailable");
  const total = traffic.ok + traffic.failed;
  let status: Availability = "unknown", detail: string | null = null, method: string | null = null;
  const set = (s: Availability, d: string | null, m: string) => { status = s; detail = d; method = METHODS[m] ?? m; };

  if (page && page.result === "unavailable") set("unavailable", page.detail, "status_page");
  else if (failing) set("unavailable", probe?.detail ?? "The last two checks failed.", probe?.kind ?? "catalog");
  else if (page && page.result === "degraded") set("degraded", page.detail, "status_page");
  else if (total >= 5 && traffic.failed / total >= 0.25) set("degraded", `${traffic.failed} of the last ${total} requests from this instance failed.`, "requests");
  else if (probe?.result === "unavailable") set("degraded", probe.detail ?? "The last check failed.", probe.kind);
  else if (page && page.result === "operational") set("operational", page.detail, "status_page");
  else if (probe?.result === "operational") set("operational", probe.detail, probe.kind);
  else if (traffic.lastOk) set("operational", "A recent request succeeded.", "requests");
  else detail = checks.length ? "The last check is too old to rely on." : UNKNOWN.detail;

  const newest = checks[0] ?? null;
  const successes = checks.filter((c) => c.result === "operational").map((c) => c.checkedAt.getTime());
  if (traffic.lastOk) successes.push(traffic.lastOk.getTime());
  return {
    status, detail, method, checkedAt: newest?.checkedAt.toISOString() ?? null, latencyMs: probe?.latencyMs ?? null,
    lastSuccessAt: successes.length ? new Date(Math.max(...successes)).toISOString() : null, rateLimitedAt: traffic.rateLimited?.toISOString() ?? null,
  };
}

/** Ollama servers belong to one user each, so only their own checks and requests say something about them. */
export async function providerStatuses(ctx: Ctx, userId: string, now = new Date()): Promise<Map<string, ProviderStatusDto>> {
  const { healthCheckMinutes } = await readSettings(ctx);
  const windowMs = healthCheckMinutes * 2 * 60_000;
  const [checks, traffic] = await Promise.all([
    ctx.db.$queryRaw<(Check & { providerId: string })[]>`
      SELECT "providerId", kind, result, detail, "latencyMs", "checkedAt" FROM (
        SELECT *, row_number() OVER (PARTITION BY "providerId", kind ORDER BY "checkedAt" DESC) AS n FROM "HealthCheck" WHERE "checkedAt" > now() - interval '30 days'
          AND ("providerId" <> 'ollama' OR "providerAccountId" IN (SELECT id FROM "ProviderAccount" WHERE "userId" = ${userId}::uuid))
      ) h WHERE n <= 5 ORDER BY "checkedAt" DESC`,
    ctx.db.$queryRaw<{ providerId: string; ok: bigint; failed: bigint; lastOk: Date | null; rateLimited: Date | null }[]>`
      SELECT "providerId", count(*) FILTER (WHERE status < 400) AS ok,
        count(*) FILTER (WHERE "errorCode" IN ('provider_unavailable', 'provider_timeout', 'invalid_provider_response')) AS failed,
        max("createdAt") FILTER (WHERE status < 400) AS "lastOk", max("createdAt") FILTER (WHERE "errorCode" = 'provider_rate_limited') AS "rateLimited"
      FROM "RequestLog" WHERE "createdAt" > ${new Date(now.getTime() - windowMs)} AND ("providerId" <> 'ollama' OR "userId" = ${userId}::uuid) GROUP BY "providerId"`,
  ]);
  const byProvider = new Map(traffic.map((t) => [t.providerId, { ok: Number(t.ok), failed: Number(t.failed), lastOk: t.lastOk, rateLimited: t.rateLimited }]));
  return new Map(Object.keys(PROVIDERS).map((id) => [id, combineStatus(checks.filter((c) => c.providerId === id), byProvider.get(id) ?? { ok: 0, failed: 0, lastOk: null, rateLimited: null }, now, windowMs)]));
}

const save = (ctx: Ctx, providerId: string, kind: string, result: string, detail: string | null, latencyMs: number | null) =>
  ctx.db.healthCheck.create({ data: { providerId, kind, result, detail: detail ? redact(detail).slice(0, 300) : null, latencyMs } });

/** Checks providers that someone has connected. No check sends a prompt or uses tokens. */
export async function runHealthChecks(ctx: Ctx, onlyProvider?: ProviderId): Promise<void> {
  const connected = await ctx.db.providerAccount.findMany({ where: { providerId: onlyProvider ?? { not: "ollama" } }, distinct: ["providerId"], select: { providerId: true } });
  const fetch = catalogFetch(ctx.http, true, 15_000);
  await Promise.all(connected.map(async ({ providerId }) => {
    const p = PROVIDERS[providerId as ProviderId];
    if (!p || p.local) return;
    if (p.statusApi) {
      const t = performance.now();
      try {
        const r = await fetchStatus(p, fetch);
        if (r) await save(ctx, p.id, "status_page", r.status, r.detail, Math.round(performance.now() - t));
      } catch {
        await save(ctx, p.id, "status_page", "unknown", "The status page could not be read.", null);
      }
    }
    // An unauthenticated call proves the endpoint is up: a refusal for lack of a key is still an answer.
    const t = performance.now();
    try {
      const res = await fetch(`${baseUrlOf(ctx, p.id, null)}${p.id === "anthropic" ? "/v1/models" : "/models"}`);
      const latency = Math.round(performance.now() - t);
      if (res.status >= 500) await save(ctx, p.id, "catalog", "unavailable", `The model list answered HTTP ${res.status}.`, latency);
      else await save(ctx, p.id, "catalog", "operational", "The provider's API is answering.", latency);
    } catch {
      await save(ctx, p.id, "catalog", "unavailable", "The provider's API could not be reached.", null);
    }
  }));
}
