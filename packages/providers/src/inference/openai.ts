import type { CanonicalEvent, CanonicalRequest, FinishReason, LayoutItem, Part } from "@routedock/core";
import { applyLayout, emptyUsage, GatewayError, LayoutBuilder, readSse, spokenOf, stateOf, toolCallsOf, unsupported } from "@routedock/core";
import { isObject, mapEffort, mapUpstreamError, mergeOptions, parseJson, Report, requireFinish, streamError, upstreamMessage } from "./shared";
import type { BuiltRequest, InferenceAdapter, ModelFacts, UpstreamFailure } from "./types";

type Item = Record<string, unknown>;
const P = "openai";

function userContent(parts: Part[]): Item[] {
  return parts.map((p): Item => {
    switch (p.type) {
      case "text": return { type: "input_text", text: p.text };
      case "image": return { type: "input_image", image_url: p.url ?? `data:${p.mimeType};base64,${p.data}`, detail: p.detail ?? "auto" };
      case "file": return { type: "input_file", filename: p.filename ?? "file.pdf", file_data: `data:${p.mimeType};base64,${p.data}` };
      case "audio": throw unsupported("messages", "Audio input is not available on this route.", P);
      default: throw new GatewayError("invalid_request", `A user message cannot contain "${p.type}".`, { param: "messages" });
    }
  });
}

function assistantItems(parts: Part[], report: Report): { items: Item[]; used: boolean } {
  const layout = stateOf(parts)?.data as LayoutItem<Item>[] | undefined;
  const rebuilt = Array.isArray(layout) ? applyLayout(layout, parts) : null;
  if (rebuilt) {
    return {
      used: true,
      items: rebuilt.flatMap((r): Item[] => {
        if (r.t === "opaque") return [r.v];
        if (r.t === "text") return r.text ? [{ role: "assistant", content: r.text, ...(r.v ?? {}) }] : [];
        return [{ type: "function_call", call_id: r.id, name: r.name, arguments: r.arguments }];
      }),
    };
  }
  if (toolCallsOf(parts).length) report.warn("reasoning_state_missing");
  const text = spokenOf(parts);
  return {
    used: false,
    items: [
      ...(text ? [{ role: "assistant", content: text }] : []),
      ...toolCallsOf(parts).map((c) => ({ type: "function_call", call_id: c.id, name: c.name, arguments: c.arguments })),
    ],
  };
}

export const openaiAdapter: InferenceAdapter = {
  providerId: P,
  stateScope: "model",
  authHeaders: (key): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {}),

  buildRequest(req: CanonicalRequest, model: ModelFacts): BuiltRequest {
    const report = new Report(req, P);
    let usedState = false;
    const input: Item[] = [];
    for (const t of req.turns) {
      if (t.role === "assistant") {
        const a = assistantItems(t.parts, report);
        usedState ||= a.used;
        input.push(...a.items);
      } else if (t.role === "tool") {
        for (const p of t.parts) if (p.type === "tool_result") input.push({ type: "function_call_output", call_id: p.toolCallId, output: p.content });
      } else input.push({ role: t.role, content: userContent(t.parts) });
    }
    const body: Item = { model: model.id, input, stream: true, store: false };
    if (req.tools.length) {
      // strict is always sent: leaving it out makes the Responses API attempt strict mode.
      body["tools"] = req.tools.map((t) => ({
        type: "function", name: t.name, strict: t.strict ?? false,
        ...(t.description ? { description: t.description } : {}),
        parameters: t.parameters ?? { type: "object", properties: {} },
      }));
      if (req.toolChoice) body["tool_choice"] = typeof req.toolChoice === "string" ? req.toolChoice : { type: "function", name: req.toolChoice.name };
      if (req.parallelToolCalls !== undefined) body["parallel_tool_calls"] = req.parallelToolCalls;
    }
    if (req.responseFormat && req.responseFormat.type !== "text") {
      const f = req.responseFormat;
      body["text"] = {
        format: f.type === "json_object" ? { type: "json_object" }
          : { type: "json_schema", name: f.name, schema: f.schema, strict: f.strict ?? false, ...(f.description ? { description: f.description } : {}) },
      };
    }
    if (req.maxOutputTokens) body["max_output_tokens"] = req.maxOutputTokens;
    if (req.reasoningEffort) {
      if (model.capabilities.reasoning === "unsupported") report.drop("reasoning_effort");
      else body["reasoning"] = { effort: mapEffort(req.reasoningEffort, model.efforts, report) };
    }
    for (const [param, key, value] of [["temperature", "temperature", req.temperature], ["top_p", "top_p", req.topP]] as const) {
      if (value === undefined) continue;
      if (model.temperature === false) report.drop(param);
      else body[key] = value;
    }
    if (req.stop) report.drop("stop");
    if (req.seed !== undefined) report.drop("seed");
    if (req.presencePenalty !== undefined) report.drop("presence_penalty");
    if (req.frequencyPenalty !== undefined) report.drop("frequency_penalty");
    if (req.logprobs) report.drop("logprobs");
    if (req.topLogprobs !== undefined) report.drop("top_logprobs");
    if (req.logitBias) report.drop("logit_bias");
    if (req.user) report.drop("user");
    mergeOptions(body, req.providerOptions);
    return { path: "/responses", headers: {}, body, ...report.lists, usedState };
  },

  async *parseStream(stream): AsyncGenerator<CanonicalEvent> {
    const layout = new LayoutBuilder<Item>();
    let finish: FinishReason | null = null;
    let calls = 0;
    for await (const { data } of readSse(stream)) {
      if (data === "[DONE]") break;
      const e = parseJson(data, P);
      switch (e["type"]) {
        case "response.created": {
          const r = e["response"] as Item | undefined;
          yield { type: "start", ...(typeof r?.["model"] === "string" ? { model: r["model"] } : {}) };
          break;
        }
        case "response.output_item.added": {
          const item = e["item"] as Item;
          if (item["type"] === "function_call") {
            calls++;
            yield { type: "tool_call_start", index: Number(e["output_index"]), id: String(item["call_id"]), name: String(item["name"]) };
          }
          break;
        }
        case "response.function_call_arguments.delta":
          yield { type: "tool_call_delta", index: Number(e["output_index"]), arguments: String(e["delta"]) };
          break;
        case "response.output_text.delta": yield { type: "text_delta", text: String(e["delta"]) }; break;
        case "response.refusal.delta": yield { type: "refusal_delta", text: String(e["delta"]) }; break;
        case "response.reasoning_summary_text.delta": yield { type: "reasoning_delta", text: String(e["delta"]) }; break;
        case "response.output_item.done": {
          const item = e["item"] as Item;
          if (item["type"] === "reasoning") {
            const { status: _status, ...keep } = item;
            layout.opaque(keep);
          } else if (item["type"] === "function_call") layout.tool(String(item["call_id"]));
          else if (item["type"] === "message") {
            const parts = Array.isArray(item["content"]) ? (item["content"] as Item[]) : [];
            const n = parts.reduce((sum, p) => sum + (p["type"] === "output_text" ? String(p["text"]).length : 0), 0);
            layout.text(n, typeof item["phase"] === "string" ? { phase: item["phase"] } : undefined);
          }
          break;
        }
        case "response.completed":
        case "response.incomplete": {
          const r = e["response"] as Item;
          const u = r["usage"];
          if (isObject(u)) {
            const inD = isObject(u["input_tokens_details"]) ? u["input_tokens_details"] : {};
            const outD = isObject(u["output_tokens_details"]) ? u["output_tokens_details"] : {};
            yield {
              type: "usage",
              usage: {
                ...emptyUsage(),
                inputTokens: num(u["input_tokens"]), outputTokens: num(u["output_tokens"]),
                cachedInputTokens: num(inD["cached_tokens"]), cacheWriteTokens: num(inD["cache_write_tokens"]),
                reasoningTokens: num(outD["reasoning_tokens"]),
              },
            };
          }
          const why = isObject(r["incomplete_details"]) ? String(r["incomplete_details"]["reason"]) : null;
          finish = e["type"] === "response.completed" ? (calls ? "tool_calls" : "stop") : why === "content_filter" ? "content_filter" : "length";
          if (layout.useful) yield { type: "provider_state", data: layout.items };
          yield { type: "finish", reason: finish, native: why ?? String(r["status"] ?? "completed") };
          break;
        }
        case "response.failed":
        case "error": {
          const r = e["response"] as Item | undefined;
          const err = (isObject(r?.["error"]) ? r["error"] : isObject(e["error"]) ? e["error"] : e) as Item;
          throw streamError(P, err);
        }
      }
    }
    requireFinish(finish, P);
  },

  mapError: (res) => mapUpstreamError(P, res),
  rejectedState: (res: UpstreamFailure) => res.status === 400 && /encrypted|reasoning/i.test(`${upstreamMessage(res.body).message} ${upstreamMessage(res.body).code}`),
};

export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
