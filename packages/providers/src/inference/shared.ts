import type { CanonicalRequest, ErrorCode, FinishReason } from "@routedock/core";
import { GatewayError, unsupported } from "@routedock/core";
import { providerName } from "../definitions";
import type { UpstreamFailure } from "./types";

/** Records everything an adapter leaves out. In strict mode, leaving something out is an error. */
export class Report {
  readonly dropped = new Set<string>();
  readonly warnings = new Set<string>();
  constructor(private readonly req: CanonicalRequest, private readonly provider: string) {
    for (const p of req.unknownParams) this.drop(p, "is not a parameter the gateway knows");
  }
  drop(param: string, why = "is not supported by this model") {
    if (this.req.strict) throw unsupported(param, `"${param}" ${why}. Strict mode is on, so the request was refused.`, this.provider);
    this.dropped.add(param);
  }
  warn(code: string) { this.warnings.add(code); }
  get lists() { return { dropped: [...this.dropped], warnings: [...this.warnings] }; }
}

const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/** Maps a requested level to the closest one the model accepts. Ties go to the lower level. */
export function mapEffort(requested: string, accepted: string[] | undefined, report: Report): string {
  if (!accepted?.length || accepted.includes(requested)) return requested;
  const want = EFFORT_ORDER.indexOf(requested);
  if (want < 0) return requested;
  const best = accepted
    .filter((a) => EFFORT_ORDER.includes(a) && (a !== "none" || requested === "none"))
    .sort((a, b) => {
      const da = Math.abs(EFFORT_ORDER.indexOf(a) - want), db = Math.abs(EFFORT_ORDER.indexOf(b) - want);
      return da - db || EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b);
    })[0];
  if (!best) return requested;
  report.warn("reasoning_effort_mapped");
  return best;
}

const PROTECTED = new Set(["model", "messages", "input", "contents", "stream", "store"]);
export function mergeOptions(body: Record<string, unknown>, options: Record<string, unknown>) {
  for (const [k, v] of Object.entries(options)) {
    if (PROTECTED.has(k)) throw new GatewayError("invalid_request", `"${k}" cannot be set through provider_options.`, { param: "routedock.provider_options" });
    const current = body[k];
    body[k] = isObject(current) && isObject(v) ? { ...current, ...v } : v;
  }
}
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseArguments(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json || "{}");
    if (isObject(v)) return v;
  } catch { /* reported below */ }
  throw new GatewayError("invalid_request", "A tool call in the history has arguments that are not a JSON object.", { param: "messages" });
}

export function parseJson(data: string, provider: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(data);
    if (isObject(v)) return v;
  } catch { /* reported below */ }
  throw new GatewayError("invalid_provider_response", `${providerName(provider)} sent a response that could not be read.`, { provider });
}

/** Must be called when a stream ends. A missing finish means the answer was cut off. */
export function requireFinish(finish: FinishReason | null, provider: string): asserts finish is FinishReason {
  if (!finish) {
    throw new GatewayError("invalid_provider_response", `${providerName(provider)} closed the connection before the answer was complete.`, { provider });
  }
}

export function upstreamMessage(body: string): { message: string | null; code: string | null; type: string | null } {
  try {
    let v: unknown = JSON.parse(body);
    if (Array.isArray(v)) v = v[0];
    if (!isObject(v)) return { message: null, code: null, type: null };
    const e = v["error"] ?? v;
    if (typeof e === "string") return { message: e, code: null, type: null };
    if (!isObject(e)) return { message: null, code: null, type: null };
    const s = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" ? String(x) : null);
    return { message: s(e["message"]) ?? s(e["detail"]), code: s(e["code"]) ?? s(e["status"]), type: s(e["type"]) ?? s(e["status"]) };
  } catch {
    return { message: null, code: null, type: null };
  }
}

/** An error that arrives inside a stream that had already started, so there is no HTTP status to go by. */
export function streamError(provider: string, err: Record<string, unknown>): GatewayError {
  const name = providerName(provider);
  const kind = [err["code"], err["type"], err["status"]].filter((x) => typeof x === "string" || typeof x === "number").join(" ");
  const code: ErrorCode = /insufficient_quota/.test(kind) ? "provider_quota" : /\b429\b|rate_limit|RESOURCE_EXHAUSTED/.test(kind) ? "provider_rate_limited" : "provider_unavailable";
  const message = typeof err["message"] === "string" ? err["message"].slice(0, 500) : "no reason given";
  return new GatewayError(code, `${name} stopped the response: ${message}`, { provider });
}

export function mapUpstreamError(provider: string, res: UpstreamFailure, quota?: (code: string | null, res: UpstreamFailure) => boolean): GatewayError {
  const name = providerName(provider);
  const { message, code } = upstreamMessage(res.body);
  const said = message ? ` ${name} said: ${message.slice(0, 500)}` : "";
  const make = (c: ErrorCode, text: string) => new GatewayError(c, text, {
    provider,
    upstreamStatus: res.status,
    upstreamRequestId: res.headers.get("x-request-id") ?? res.headers.get("request-id"),
    retryAfter: res.headers.get("retry-after"),
  });
  if (res.status === 401 || res.status === 403) return make("provider_auth", `${name} rejected the stored credential. Update it under Providers.${said}`);
  if (res.status === 402) return make("provider_billing", `The ${name} account has no credit or billing is not enabled.${said}`);
  if (res.status === 404) return make("model_not_found", `${name} does not offer this model to the connected account.${said}`);
  if (res.status === 408) return make("provider_timeout", `${name} timed out.${said}`);
  if (res.status === 429) {
    if (code === "insufficient_quota" || quota?.(code, res)) return make("provider_quota", `The ${name} account has reached its quota or spending limit.${said}`);
    return make("provider_rate_limited", `${name} is limiting requests from this account.${said}`);
  }
  if (res.status >= 500) return make("provider_unavailable", `${name} is having problems (HTTP ${res.status}).${said}`);
  return make("provider_rejected_request", `${name} refused the request.${said || ` HTTP ${res.status}.`}`);
}
