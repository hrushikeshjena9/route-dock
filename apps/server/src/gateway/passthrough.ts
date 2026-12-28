import type { FastifyReply, FastifyRequest } from "fastify";
import { Readable } from "node:stream";
import type { ProviderId } from "@routedock/contracts";
import { emptyUsage, GatewayError } from "@routedock/core";
import { redact } from "@routedock/crypto";
import { ANTHROPIC_VERSION, providerName, upstreamMessage } from "@routedock/providers";
import type { Ctx } from "../app-context";
import type { HttpResponse } from "../net";
import { readLimited } from "../net";
import type { Caller } from "./auth";
import { toGatewayError } from "./chat";
import { UsageObserver } from "./observe";
import { recordRequest } from "./record";
import { resolveTarget } from "./resolve";
import type { Target } from "./resolve";
import { sendUpstream } from "./upstream";

/** Never forwarded: connection details, and anything that identifies the caller to RouteDock. */
const REQUEST_BLOCKED = new Set([
  "host", "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "content-length",
  "authorization", "x-api-key", "cookie", "accept-encoding", "expect", "forwarded", "via", "x-real-ip", "origin", "referer",
]);
const RESPONSE_BLOCKED = new Set(["connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding", "set-cookie", "server", "date", "strict-transport-security", "alt-svc", "x-request-id"]);

export function forwardedHeaders(headers: FastifyRequest["headers"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || REQUEST_BLOCKED.has(k) || k.startsWith("x-forwarded-") || k.startsWith("sec-") || k.startsWith("cf-")) continue;
    out[k] = Array.isArray(v) ? v.join(", ") : v;
  }
  return { ...out, "accept-encoding": "identity" };
}

export function routeError(provider: ProviderId, e: GatewayError, requestId: string): object {
  if (provider !== "anthropic") return e.toBody(requestId);
  const type = e.status === 401 ? "authentication_error" : e.status === 403 ? "permission_error" : e.status === 404 ? "not_found_error" : e.status === 429 ? "rate_limit_error" : e.status < 500 ? "invalid_request_error" : "api_error";
  return { type: "error", error: { type, message: e.message }, request_id: requestId };
}

export async function passThrough(ctx: Ctx, req: FastifyRequest, reply: FastifyReply, caller: Caller, route: { provider: "openai" | "anthropic"; path: string; logged: boolean }, signal: AbortSignal) {
  const startedAt = new Date();
  const t0 = performance.now();
  let target: Target | null = null;
  let done = false;
  const record = async (status: number, errorCode: string | null, o?: UsageObserver) => {
    if (done || !target || !route.logged) return;
    done = true;
    await recordRequest(ctx, {
      id: req.id, caller, modelId: target.modelId, label: target.label, providerId: target.providerId, route: `/v1${route.path}`, status, errorCode, startedAt,
      latencyMs: Math.round(performance.now() - t0), firstTokenMs: o?.firstTokenAt ? Math.round(o.firstTokenAt - t0) : null, usage: o?.usage ?? emptyUsage(),
    });
  };
  try {
    const raw = req.body as Buffer;
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    } catch { throw new GatewayError("invalid_request", "The request body is not a JSON object."); }
    if (typeof body["model"] !== "string" || !body["model"]) throw new GatewayError("invalid_request", "\"model\" is required.", { param: "model" });
    target = await resolveTarget(ctx, caller, body["model"], { fixed: route.provider });
    // The original bytes are sent unless the model name carries RouteDock's prefix.
    const prefix = `${route.provider}/`;
    const outgoing: string | Uint8Array = body["model"].startsWith(prefix) ? JSON.stringify({ ...body, model: body["model"].slice(prefix.length) }) : raw;
    const headers = forwardedHeaders(req.headers);
    if (target.credential) headers["authorization"] = `Bearer ${target.credential}`;
    if (route.provider === "anthropic") headers["anthropic-version"] ??= ANTHROPIC_VERSION;
    const query = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    const base = target.account.baseUrl;
    const path = route.provider === "anthropic" ? `/v1${route.path}` : route.path;
    const res: HttpResponse = await sendUpstream(ctx, { ...target, account: { ...target.account, baseUrl: base } }, path + query, { headers, body: outgoing }, signal);

    reply.header("x-routedock-provider", target.providerId).header("x-routedock-account", encodeURIComponent(target.account.label));
    const upstreamId = res.headers.get("request-id") ?? res.headers.get("x-request-id");
    if (upstreamId) reply.header("x-routedock-upstream-request-id", upstreamId);
    for (const [k, v] of res.headers) if (!RESPONSE_BLOCKED.has(k)) reply.header(k, v);

    if (res.status >= 300 && res.status < 400) throw new GatewayError("provider_unavailable", `${providerName(target.providerId)} answered with a redirect, which the gateway does not follow.`);
    if (res.status >= 400) {
      const text = redact(await readLimited(res, 1024 * 1024).catch(() => ""), [target.credential]);
      if (res.status === 401) {
        const said = upstreamMessage(text).message;
        throw new GatewayError("provider_auth", `${providerName(target.providerId)} rejected the stored credential. Update it under Providers.${said ? ` ${providerName(target.providerId)} said: ${said.slice(0, 300)}` : ""}`, { provider: target.providerId, upstreamStatus: 401 });
      }
      await record(res.status, "provider_error");
      return await reply.code(res.status).send(text);
    }

    const streaming = (res.headers.get("content-type") ?? "").includes("event-stream");
    const observer = new UsageObserver(route.provider, streaming);
    const source = res.body as unknown as AsyncIterable<Uint8Array>;
    async function* forward() {
      try {
        for await (const chunk of source) {
          observer.push(chunk);
          yield Buffer.from(chunk);
        }
        observer.end();
        await record(observer.complete ? res.status : 502, observer.complete ? null : "invalid_provider_response", observer);
      } catch (e) {
        await record(signal.aborted ? 499 : 502, signal.aborted ? "client_closed" : "invalid_provider_response", observer);
        throw e; // Breaks the client's connection too, so the answer cannot look complete.
      } finally {
        await record(499, "client_closed", observer);
      }
    }
    return await reply.code(res.status).send(Readable.from(forward(), { objectMode: false }));
  } catch (e) {
    if (signal.aborted) { await record(499, "client_closed"); return reply; }
    const error = toGatewayError(e, target);
    await record(error.status, error.code);
    if (error.details.retryAfter) reply.header("retry-after", error.details.retryAfter);
    return reply.code(error.status).header("content-type", "application/json").send(JSON.stringify(routeError(route.provider, error, req.id)));
  }
}
