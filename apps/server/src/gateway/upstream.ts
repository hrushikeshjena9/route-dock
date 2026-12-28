import type { CanonicalEvent, CanonicalRequest } from "@routedock/core";
import { GatewayError } from "@routedock/core";
import { redact } from "@routedock/crypto";
import type { BuiltRequest, InferenceAdapter } from "@routedock/providers";
import { providerName } from "@routedock/providers";
import type { Ctx } from "../app-context";
import { isUserAddress } from "../app-context";
import { BlockedAddressError, readLimited } from "../net";
import type { HttpResponse } from "../net";
import type { Target } from "./resolve";
import { stripState } from "./state";

const HEADER_TIMEOUT_MS = 120_000;
/** A local model may have to be loaded into memory first. */
const LOCAL_HEADER_TIMEOUT_MS = 600_000;

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(done, ms);
  function done() { signal.removeEventListener("abort", stop); resolve(); }
  function stop() { clearTimeout(t); reject(signal.reason as Error); }
  signal.addEventListener("abort", stop, { once: true });
});

/** Sends one request. The timeout covers only the wait for response headers. */
export async function sendUpstream(ctx: Ctx, target: Target, path: string, init: { headers: Record<string, string>; body: string | Uint8Array }, signal: AbortSignal): Promise<HttpResponse> {
  const limit = new AbortController();
  const local = isUserAddress(target.providerId);
  const timer = setTimeout(() => limit.abort(new GatewayError("provider_timeout", `${providerName(target.providerId)} did not start answering in time.`, { provider: target.providerId })), local ? LOCAL_HEADER_TIMEOUT_MS : HEADER_TIMEOUT_MS);
  const url = `${target.account.baseUrl}${path}`;
  const request = { method: "POST", headers: init.headers, body: init.body, signal: AbortSignal.any([signal, limit.signal]) };
  try {
    return await (local ? ctx.http.untrusted(url, request) : ctx.http.trusted(url, request));
  } catch (e) {
    if (signal.aborted) throw e;
    if (limit.signal.aborted) throw limit.signal.reason as Error;
    if (e instanceof BlockedAddressError) throw new GatewayError("provider_unavailable", e.message, { provider: target.providerId });
    const cause = (e as { cause?: { code?: string } }).cause?.code;
    const where = local ? ` at ${target.account.baseUrl}` : "";
    const hint = cause === "ECONNREFUSED" && local ? " Check that it is running." : "";
    throw new GatewayError("provider_unavailable", `${providerName(target.providerId)} could not be reached${where}${cause ? ` (${cause})` : ""}.${hint}`, { provider: target.providerId });
  } finally {
    clearTimeout(timer);
  }
}

/** Removes anything that looks like a key, because some providers repeat it in error messages. */
export function cleanError(e: GatewayError, credential: string | null): GatewayError {
  const message = redact(e.message, [credential]);
  return message === e.message ? e : new GatewayError(e.code, message, e.details);
}

export interface OpenStream {
  built: BuiltRequest;
  warnings: string[];
  events: AsyncGenerator<CanonicalEvent>;
  upstreamRequestId: string | null;
}

/** Opens a stream, retrying as documented. Nothing is retried once it returns. */
export async function openStream(ctx: Ctx, target: Target, adapter: InferenceAdapter, req: CanonicalRequest, signal: AbortSignal): Promise<OpenStream> {
  let request = req;
  let serverErrors = 0, timeouts = 0, limited = 0, stateDropped = false;
  for (;;) {
    const built = adapter.buildRequest(request, target.facts);
    let error: GatewayError;
    try {
      const res = await sendUpstream(ctx, target, built.path, {
        headers: { "content-type": "application/json", accept: "text/event-stream, application/x-ndjson, application/json", ...adapter.authHeaders(target.credential), ...built.headers },
        body: JSON.stringify(built.body),
      }, signal);
      if (res.status >= 200 && res.status < 300 && res.body) {
        return {
          built, warnings: [...built.warnings, ...(stateDropped ? ["reasoning_state_rejected"] : [])],
          events: adapter.parseStream(res.body as unknown as AsyncIterable<Uint8Array>),
          upstreamRequestId: res.headers.get("x-request-id") ?? res.headers.get("request-id"),
        };
      }
      const failure = { status: res.status, headers: res.headers as unknown as Headers, body: await readLimited(res, 256 * 1024).catch(() => "") };
      if (built.usedState && !stateDropped && adapter.rejectedState?.(failure)) {
        request = stripState(request);
        stateDropped = true;
        continue;
      }
      error = res.status >= 300 && res.status < 400
        ? new GatewayError("provider_unavailable", `${providerName(target.providerId)} answered with a redirect, which the gateway does not follow.`, { provider: target.providerId, upstreamStatus: res.status })
        : adapter.mapError(failure);
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      error = e;
    }
    error = cleanError(error, target.credential);
    const after = Number(error.details.retryAfter ?? NaN);
    const refusedLocally = isUserAddress(target.providerId) && error.details.upstreamStatus === undefined;
    if (error.code === "provider_unavailable" && !refusedLocally && serverErrors < 2) {
      serverErrors++;
      await wait((serverErrors === 1 ? 400 : 1200) * (0.75 + Math.random() / 2), signal);
    } else if (error.code === "provider_timeout" && timeouts < 1) {
      timeouts++;
    } else if (error.code === "provider_rate_limited" && limited < 1 && after >= 0 && after <= 5) {
      limited++;
      await wait(after * 1000 + Math.random() * 250, signal);
    } else throw error;
  }
}
