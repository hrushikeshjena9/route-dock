import type { CanonicalEvent, CanonicalRequest, FinishReason, LayoutItem, Part, Usage } from "@routedock/core";
import { applyLayout, emptyUsage, GatewayError, LayoutBuilder, readSse, stateOf, unsupported } from "@routedock/core";
import { num } from "./openai";
import { isObject, mapEffort, mapUpstreamError, mergeOptions, parseArguments, parseJson, Report, requireFinish, upstreamMessage } from "./shared";
import type { BuiltRequest, InferenceAdapter, ModelFacts, UpstreamFailure } from "./types";

type Block = Record<string, unknown>;
const P = "anthropic";
export const ANTHROPIC_VERSION = "2026-10-21";
/** Used only when neither the client nor the registry gives a limit, because the field is required. */
const FALLBACK_MAX_TOKENS = 4096;

function userBlocks(parts: Part[]): Block[] {
  return parts.flatMap((p): Block[] => {
    switch (p.type) {
      case "text": return p.text ? [{ type: "text", text: p.text }] : [];
      case "image":
        return [{ type: "image", source: p.url ? { type: "url", url: p.url } : { type: "base64", media_type: p.mimeType, data: p.data } }];
      case "file":
        if (p.mimeType !== "application/pdf") throw unsupported("messages", "Anthropic accepts PDF files only.", P);
        return [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: p.data }, ...(p.filename ? { title: p.filename } : {}) }];
      case "tool_result": return [{ type: "tool_result", tool_use_id: p.toolCallId, content: p.content }];
      case "audio": throw unsupported("messages", "Anthropic does not accept audio input.", P);
      default: throw new GatewayError("invalid_request", `A user message cannot contain "${p.type}".`, { param: "messages" });
    }
  });
}

function assistantBlocks(parts: Part[], withState: boolean): Block[] {
  const layout = withState ? (stateOf(parts)?.data as LayoutItem<Block>[] | undefined) : undefined;
  const rebuilt = Array.isArray(layout) ? applyLayout(layout, parts) : null;
  if (rebuilt) {
    return rebuilt.flatMap((r): Block[] =>
      r.t === "opaque" ? [r.v]
        : r.t === "text" ? (r.text ? [{ type: "text", text: r.text }] : [])
          : [{ type: "tool_use", id: r.id, name: r.name, input: parseArguments(r.arguments) }]);
  }
  return parts.flatMap((p): Block[] =>
    p.type === "text" || p.type === "refusal" ? (p.text ? [{ type: "text", text: p.text }] : [])
      : p.type === "tool_call" ? [{ type: "tool_use", id: p.id, name: p.name, input: parseArguments(p.arguments) }] : []);
}

/** Thinking blocks are all kept or all dropped: removing only some can fail the prefix check. */
function stateComplete(req: CanonicalRequest): boolean {
  const assistant = req.turns.filter((t) => t.role === "assistant");
  return assistant.length > 0 && assistant.every((t) => {
    const layout = stateOf(t.parts)?.data;
    return Array.isArray(layout) && applyLayout(layout as LayoutItem<Block>[], t.parts) !== null;
  });
}

export const anthropicAdapter: InferenceAdapter = {
  providerId: P,
  stateScope: "model",
  authHeaders: (key): Record<string, string> => ({ "anthropic-version": ANTHROPIC_VERSION, ...(key ? { authorization: `Bearer ${key}` } : {}) }),

  buildRequest(req: CanonicalRequest, model: ModelFacts): BuiltRequest {
    const report = new Report(req, P);
    const hasAssistant = req.turns.some((t) => t.role === "assistant");
    const withState = stateComplete(req);
    if (hasAssistant && !withState && req.tools.length) report.warn("reasoning_state_missing");

    const system: string[] = [];
    const messages: { role: string; content: Block[] }[] = [];
    let leading = true;
    for (const t of req.turns) {
      if (t.role === "system" || t.role === "developer") {
        const text = t.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
        if (!text) continue;
        if (leading) system.push(text);
        // Later system messages keep their place. Moving them would invalidate earlier thinking.
        else messages.push({ role: "system", content: [{ type: "text", text }] });
        continue;
      }
      leading = false;
      const role = t.role === "assistant" ? "assistant" : "user";
      const content = role === "assistant" ? assistantBlocks(t.parts, withState) : userBlocks(t.parts);
      if (!content.length) continue;
      const last = messages.at(-1);
      if (last?.role === role && role === "user") last.content.push(...content);
      else messages.push({ role, content });
    }

    let maxTokens = req.maxOutputTokens ?? model.maxOutputTokens;
    if (!maxTokens) { maxTokens = FALLBACK_MAX_TOKENS; report.warn("max_tokens_defaulted"); }
    const body: Record<string, unknown> = { model: model.id, max_tokens: maxTokens, stream: true, messages };
    if (system.length) body["system"] = system.map((text) => ({ type: "text", text }));

    if (req.tools.length) {
      body["tools"] = req.tools.map((t) => ({
        name: t.name, ...(t.description ? { description: t.description } : {}),
        input_schema: t.parameters ?? { type: "object", properties: {} },
        ...(t.strict ? { strict: true } : {}),
      }));
      const choice = req.toolChoice ?? "auto";
      const serial = req.parallelToolCalls === false ? { disable_parallel_tool_use: true } : {};
      if (choice === "none") body["tool_choice"] = { type: "none" };
      else if (choice === "auto") { if (req.parallelToolCalls === false) body["tool_choice"] = { type: "auto", ...serial }; }
      else if (model.capabilities.reasoning === "supported") {
        throw unsupported("tool_choice", "Current Claude models do not accept a forced tool. Use \"auto\" and ask for the tool in the prompt.", P);
      } else body["tool_choice"] = choice === "required" ? { type: "any", ...serial } : { type: "tool", name: choice.name, ...serial };
    }

    const output: Record<string, unknown> = {};
    if (req.reasoningEffort && req.reasoningEffort !== "none") {
      if (model.efforts && !model.efforts.length) report.drop("reasoning_effort");
      else output["effort"] = mapEffort(req.reasoningEffort, model.efforts, report);
    } else if (req.reasoningEffort === "none") report.drop("reasoning_effort", "cannot be \"none\" here; choose a low level instead");
    if (req.responseFormat?.type === "json_object") {
      throw unsupported("response_format", "Anthropic has no plain JSON mode. Use \"json_schema\" with a schema.", P);
    }
    if (req.responseFormat?.type === "json_schema") output["format"] = { type: "json_schema", schema: req.responseFormat.schema };
    if (Object.keys(output).length) body["output_config"] = output;

    if (req.stop) body["stop_sequences"] = req.stop;
    if (req.temperature !== undefined) report.drop("temperature");
    if (req.topP !== undefined) report.drop("top_p");
    if (req.seed !== undefined) report.drop("seed");
    if (req.presencePenalty !== undefined) report.drop("presence_penalty");
    if (req.frequencyPenalty !== undefined) report.drop("frequency_penalty");
    if (req.logprobs) report.drop("logprobs");
    if (req.topLogprobs !== undefined) report.drop("top_logprobs");
    if (req.logitBias) report.drop("logit_bias");
    if (req.user) report.drop("user");
    mergeOptions(body, req.providerOptions);
    return { path: "/v1/messages", headers: {}, body, ...report.lists, usedState: withState };
  },

  async *parseStream(stream): AsyncGenerator<CanonicalEvent> {
    const layout = new LayoutBuilder<Block>();
    const blocks = new Map<number, Block & { length?: number }>();
    const usage: Usage = emptyUsage();
    let finish: FinishReason | null = null;
    let replayable = true;
    const readUsage = (u: unknown) => {
      if (!isObject(u)) return;
      const read = num(u["cache_read_input_tokens"]), write = num(u["cache_creation_input_tokens"]), input = num(u["input_tokens"]);
      if (read !== null) usage.cachedInputTokens = read;
      if (write !== null) usage.cacheWriteTokens = write;
      // Anthropic reports cached tokens separately; the gateway's input total includes them.
      if (input !== null) usage.inputTokens = input + (usage.cachedInputTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
      const out = num(u["output_tokens"]);
      if (out !== null) usage.outputTokens = out;
    };

    for await (const { data } of readSse(stream)) {
      const e = parseJson(data, P);
      const index = Number(e["index"]);
      switch (e["type"]) {
        case "message_start": {
          const m = e["message"] as Block;
          readUsage(m["usage"]);
          yield { type: "start", ...(typeof m["model"] === "string" ? { model: m["model"] } : {}) };
          break;
        }
        case "content_block_start": {
          const b = { ...(e["content_block"] as Block) };
          blocks.set(index, b);
          if (b["type"] === "tool_use") yield { type: "tool_call_start", index, id: String(b["id"]), name: String(b["name"]) };
          else if (b["type"] === "text" && b["text"]) { b.length = String(b["text"]).length; yield { type: "text_delta", text: String(b["text"]) }; }
          else if (!["text", "thinking", "redacted_thinking"].includes(String(b["type"]))) replayable = false;
          break;
        }
        case "content_block_delta": {
          const d = e["delta"] as Block;
          const b = blocks.get(index);
          if (!b) break;
          if (d["type"] === "text_delta") {
            b.length = (b.length ?? 0) + String(d["text"]).length;
            yield { type: "text_delta", text: String(d["text"]) };
          } else if (d["type"] === "input_json_delta") yield { type: "tool_call_delta", index, arguments: String(d["partial_json"]) };
          else if (d["type"] === "thinking_delta") {
            b["thinking"] = String(b["thinking"] ?? "") + String(d["thinking"]);
            if (d["thinking"]) yield { type: "reasoning_delta", text: String(d["thinking"]) };
          } else if (d["type"] === "signature_delta") b["signature"] = String(b["signature"] ?? "") + String(d["signature"]);
          break;
        }
        case "content_block_stop": {
          const b = blocks.get(index);
          if (b?.["type"] === "thinking" || b?.["type"] === "redacted_thinking") layout.opaque(b);
          else if (b?.["type"] === "text") layout.text(b.length ?? 0);
          else if (b?.["type"] === "tool_use") layout.tool(String(b["id"]));
          break;
        }
        case "message_delta": {
          readUsage(e["usage"]);
          const reason = isObject(e["delta"]) ? e["delta"]["stop_reason"] : null;
          if (typeof reason !== "string") break;
          if (reason === "schema_enforcement_failed") {
            throw new GatewayError("invalid_provider_response", "Claude could not produce an answer that matches the schema. Sending the request again can succeed.", { provider: P });
          }
          finish = reason === "max_tokens" || reason === "model_context_window_exceeded" ? "length"
            : reason === "tool_use" ? "tool_calls" : reason === "refusal" ? "content_filter" : "stop";
          yield { type: "usage", usage: { ...usage } };
          // Always reported, even without thinking, so a turn that had none is not mistaken for a lost one.
          if (replayable) yield { type: "provider_state", data: layout.items };
          yield { type: "finish", reason: finish, native: reason };
          break;
        }
        case "error": {
          const err = isObject(e["error"]) ? e["error"] : {};
          throw new GatewayError(err["type"] === "rate_limit_error" ? "provider_rate_limited" : "provider_unavailable",
            `Anthropic stopped the response: ${String(err["message"] ?? "no reason given").slice(0, 500)}`, { provider: P });
        }
      }
    }
    requireFinish(finish, P);
  },

  mapError: (res) => mapUpstreamError(P, res, (_code, r) => !r.headers.get("retry-after")),
  rejectedState: (res: UpstreamFailure) => res.status === 400 && /thinking|signature/i.test(upstreamMessage(res.body).message ?? ""),
};
