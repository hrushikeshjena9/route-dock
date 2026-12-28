import { randomUUID } from "node:crypto";
import type { CollectedMessage, ParsedChat } from "@routedock/core";
import { ChatChunkEncoder, emptyUsage, GatewayError, MessageCollector, toChatCompletion } from "@routedock/core";
import { INFERENCE_ADAPTERS } from "@routedock/providers";
import type { Ctx } from "../app-context";
import type { Caller } from "./auth";
import { recordRequest } from "./record";
import { resolveTarget } from "./resolve";
import type { Target } from "./resolve";
import { restoreState, saveState } from "./state";
import { cleanError, openStream } from "./upstream";

const KEEP_ALIVE_MS = 15_000;

export interface ChatRun {
  requestId: string;
  target: Target;
  headers: Record<string, string>;
  dropped: string[];
  warnings: string[];
  /** Server-sent events, ready to write. */
  stream(): AsyncGenerator<string>;
  complete(): Promise<object>;
}
export interface RunSummary { message: CollectedMessage; latencyMs: number; firstTokenMs: number | null; estimatedCostUsd: string | null }

export function toGatewayError(e: unknown, target: Target | null): GatewayError {
  if (e instanceof GatewayError) return cleanError(e, target?.credential ?? null);
  // A connection that breaks while the answer is being read.
  if (target && e instanceof Error) return new GatewayError("invalid_provider_response", "The connection to the provider was lost before the answer was complete.", { provider: target.providerId });
  return new GatewayError("internal_error", "Something went wrong inside RouteDock. The server log has the details.");
}

export async function startChat(ctx: Ctx, caller: Caller, chat: ParsedChat, options: { signal: AbortSignal; route: string; accountId?: string; requestId?: string; onSummary?: (s: RunSummary) => void }): Promise<ChatRun> {
  const requestId = options.requestId ?? randomUUID();
  const startedAt = new Date();
  const t0 = performance.now();
  let target: Target | null = null;
  let collector: MessageCollector | null = null;
  let firstTokenMs: number | null = null;
  let recorded = false;
  /** True while a failure can only come from the connection to the provider. */
  let talking = false;

  const record = async (status: number, errorCode: string | null) => {
    if (recorded || !target) return null;
    recorded = true;
    return recordRequest(ctx, {
      id: requestId, caller, modelId: target.modelId, label: target.label, providerId: target.providerId, route: options.route, status, errorCode,
      startedAt, latencyMs: Math.round(performance.now() - t0), firstTokenMs, usage: collector?.result.usage ?? emptyUsage(),
    });
  };
  const failed = async (e: unknown): Promise<GatewayError> => {
    if (options.signal.aborted) { await record(499, "client_closed"); return new GatewayError("invalid_request", "The client closed the connection."); }
    const error = toGatewayError(e, e instanceof GatewayError || talking ? target : null);
    if (error.code === "internal_error") ctx.log.error({ requestId, reason: (e as Error)?.stack }, "gateway failure");
    await record(error.status, error.code);
    return error;
  };

  try {
    target = await resolveTarget(ctx, caller, chat.model, options.accountId ? { accountId: options.accountId } : {});
    const adapter = INFERENCE_ADAPTERS[target.providerId];
    if (!adapter) throw new GatewayError("model_not_found", "The gateway does not support this provider yet.");
    const t = target;
    const extra: string[] = t.modelId ? [] : ["model_not_in_catalog"];
    let request = { ...chat.request, providerOptions: chat.providerOptions[t.providerId] ?? {} };
    const max = t.facts.maxOutputTokens;
    if (max && request.maxOutputTokens && request.maxOutputTokens > max) {
      if (request.strict) throw new GatewayError("unsupported_parameter", `This model can write at most ${max} tokens.`, { param: "max_completion_tokens" });
      request.maxOutputTokens = max;
      extra.push("max_tokens_clamped");
    }
    request = await restoreState(ctx, request, t, adapter, caller.apiKeyId) as typeof request;
    talking = true;
    const open = await openStream(ctx, t, adapter, request, options.signal);
    talking = false;
    const warnings = [...open.warnings, ...extra];
    collector = new MessageCollector({ provider: t.providerId, model: t.providerModelId, accountId: t.account.id });
    const c = collector;
    const meta = { id: `chatcmpl-${requestId}`, model: t.label, created: Math.floor(startedAt.getTime() / 1000) };

    async function* events() {
      talking = true;
      for await (const e of open.events) {
        if (firstTokenMs === null && (e.type === "text_delta" || e.type === "reasoning_delta" || e.type === "tool_call_start" || e.type === "refusal_delta")) firstTokenMs = Math.round(performance.now() - t0);
        c.add(e);
        yield e;
      }
      talking = false;
    }
    const finish = async () => {
      await saveState(ctx, c.result, t, caller.apiKeyId).catch((e: Error) => ctx.log.error({ requestId, reason: e.message }, "reasoning state could not be saved"));
      const estimatedCostUsd = await record(200, null);
      options.onSummary?.({ message: c.result, latencyMs: Math.round(performance.now() - t0), firstTokenMs, estimatedCostUsd });
    };
    const header = (list: string[]) => list.join(",").replace(/[^\x20-\x7e]/g, "?").slice(0, 2000);

    return {
      requestId, target: t, dropped: open.built.dropped, warnings,
      headers: {
        "x-routedock-provider": t.providerId,
        "x-routedock-account": encodeURIComponent(t.account.label),
        ...(open.upstreamRequestId ? { "x-routedock-upstream-request-id": header([open.upstreamRequestId]) } : {}),
        ...(open.built.dropped.length ? { "x-routedock-dropped-params": header(open.built.dropped) } : {}),
        ...(warnings.length ? { "x-routedock-warnings": header(warnings) } : {}),
      },
      async *stream() {
        const encoder = new ChatChunkEncoder(meta);
        const source = events();
        try {
          let next = source.next();
          for (;;) {
            const r = await orKeepAlive(next);
            if (r === "quiet") { yield ": keep-alive\n\n"; continue; }
            if (r.done) break;
            const chunk = encoder.encode(r.value);
            if (chunk) yield `data: ${JSON.stringify(chunk)}\n\n`;
            next = source.next();
          }
          await finish();
          yield `data: ${JSON.stringify(encoder.finish(c.result))}\n\n`;
          if (chat.includeUsage && c.result.hasUsage) yield `data: ${JSON.stringify(encoder.usage(c.result))}\n\n`;
          yield "data: [DONE]\n\n";
        } catch (e) {
          // No [DONE]: a cut-off answer must not look complete.
          const error = await failed(e);
          if (!options.signal.aborted) yield `data: ${JSON.stringify(error.toBody(requestId))}\n\n`;
        } finally {
          await record(499, "client_closed");
          void source.return(undefined).catch(() => undefined);
        }
      },
      async complete() {
        try {
          for await (const e of events()) void e;
          await finish();
          return toChatCompletion(c.result, meta);
        } catch (e) {
          throw await failed(e);
        }
      },
    };
  } catch (e) {
    throw await failed(e);
  }
}

async function orKeepAlive<T>(p: Promise<T>): Promise<T | "quiet"> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<"quiet">((r) => { timer = setTimeout(() => r("quiet"), KEEP_ALIVE_MS); })]);
  } finally {
    clearTimeout(timer);
  }
}
