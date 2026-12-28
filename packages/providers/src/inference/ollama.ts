import { randomUUID } from "node:crypto";
import type { CanonicalEvent, CanonicalRequest, FinishReason } from "@routedock/core";
import { emptyUsage, GatewayError, readLines, reasoningTextOf, spokenOf, stateOf, toolCallsOf, unsupported } from "@routedock/core";
import { num } from "./openai";
import { isObject, mapUpstreamError, mergeOptions, parseArguments, parseJson, Report, requireFinish } from "./shared";
import type { BuiltRequest, InferenceAdapter, ModelFacts } from "./types";

type Json = Record<string, unknown>;
const P = "ollama";

export const ollamaAdapter: InferenceAdapter = {
  providerId: P,
  stateScope: "provider",
  authHeaders: (key): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {}),

  buildRequest(req: CanonicalRequest, model: ModelFacts): BuiltRequest {
    const report = new Report(req, P);
    if (req.tools.length && req.toolChoice && req.toolChoice !== "auto" && req.toolChoice !== "none") {
      throw unsupported("tool_choice", "Ollama cannot be forced to call a tool. Use \"auto\".", P);
    }
    const names = new Map<string, string>();
    let usedState = false;
    const messages = req.turns.flatMap((t): Json[] => {
      if (t.role === "tool") {
        return t.parts.flatMap((p) => (p.type === "tool_result"
          ? [{ role: "tool", content: p.content, ...(names.has(p.toolCallId) ? { tool_name: names.get(p.toolCallId) } : {}) }] : []));
      }
      const images: string[] = [];
      for (const p of t.parts) {
        if (p.type === "image") {
          if (!p.data) throw unsupported("messages", "Send images to Ollama as base64 data. The gateway does not download image URLs.", P);
          images.push(p.data);
        } else if (p.type === "audio" || p.type === "file") throw unsupported("messages", `Ollama does not accept "${p.type}" content.`, P);
      }
      const m: Json = { role: t.role === "developer" ? "system" : t.role, content: spokenOf(t.parts) };
      if (images.length) m["images"] = images;
      if (t.role === "assistant") {
        const calls = toolCallsOf(t.parts);
        for (const c of calls) names.set(c.id, c.name);
        if (calls.length) m["tool_calls"] = calls.map((c) => ({ function: { name: c.name, arguments: parseArguments(c.arguments) } }));
        const saved = stateOf(t.parts)?.data;
        const thinking = typeof saved === "string" ? saved : reasoningTextOf(t.parts);
        if (thinking && calls.length) { m["thinking"] = thinking; usedState = true; }
      }
      return [m];
    });
    const body: Json = { model: model.id, messages, stream: true };
    if (req.tools.length && req.toolChoice !== "none") {
      body["tools"] = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.parameters ?? { type: "object", properties: {} } } }));
    }
    if (req.responseFormat?.type === "json_object") body["format"] = "json";
    if (req.responseFormat?.type === "json_schema") body["format"] = req.responseFormat.schema;
    if (req.reasoningEffort) {
      if (model.capabilities.reasoning !== "supported") report.drop("reasoning_effort");
      else if (req.reasoningEffort === "none") body["think"] = false;
      else if (model.efforts?.includes(req.reasoningEffort)) body["think"] = req.reasoningEffort;
      else { body["think"] = true; report.warn("reasoning_effort_mapped"); }
    }
    const options: Json = {};
    if (model.contextLength) options["num_ctx"] = model.contextLength;
    if (req.maxOutputTokens) options["num_predict"] = req.maxOutputTokens;
    if (req.temperature !== undefined) options["temperature"] = req.temperature;
    if (req.topP !== undefined) options["top_p"] = req.topP;
    if (req.stop) options["stop"] = req.stop;
    if (req.seed !== undefined) options["seed"] = req.seed;
    if (Object.keys(options).length) body["options"] = options;
    if (req.presencePenalty !== undefined) report.drop("presence_penalty");
    if (req.frequencyPenalty !== undefined) report.drop("frequency_penalty");
    if (req.parallelToolCalls === false) report.drop("parallel_tool_calls");
    if (req.logprobs) report.drop("logprobs");
    if (req.topLogprobs !== undefined) report.drop("top_logprobs");
    if (req.logitBias) report.drop("logit_bias");
    if (req.user) report.drop("user");
    mergeOptions(body, req.providerOptions);
    return { path: "/api/chat", headers: {}, body, ...report.lists, usedState };
  },

  async *parseStream(stream): AsyncGenerator<CanonicalEvent> {
    let finish: FinishReason | null = null;
    let native: string | null = null;
    let calls = 0;
    let started = false;
    let thinking = "";
    for await (const line of readLines(stream)) {
      if (!line.trim()) continue;
      const e = parseJson(line, P);
      if (typeof e["error"] === "string") throw new GatewayError("provider_unavailable", `Ollama stopped the response: ${e["error"].slice(0, 500)}`, { provider: P });
      if (!started) { started = true; yield { type: "start", ...(typeof e["model"] === "string" ? { model: e["model"] } : {}) }; }
      const m = isObject(e["message"]) ? e["message"] : {};
      if (typeof m["thinking"] === "string" && m["thinking"]) { thinking += m["thinking"]; yield { type: "reasoning_delta", text: m["thinking"] }; }
      if (typeof m["content"] === "string" && m["content"]) yield { type: "text_delta", text: m["content"] };
      for (const c of (m["tool_calls"] as Json[] | undefined) ?? []) {
        const f = isObject(c["function"]) ? c["function"] : {};
        const index = calls++;
        yield { type: "tool_call_start", index, id: typeof c["id"] === "string" && c["id"] ? c["id"] : `call_${randomUUID().replaceAll("-", "")}`, name: String(f["name"]) };
        yield { type: "tool_call_delta", index, arguments: JSON.stringify(f["arguments"] ?? {}) };
      }
      if (e["done"] === true) {
        native = typeof e["done_reason"] === "string" ? e["done_reason"] : "stop";
        finish = native === "length" ? "length" : calls ? "tool_calls" : "stop";
        const input = num(e["prompt_eval_count"]), output = num(e["eval_count"]);
        if (input !== null || output !== null) yield { type: "usage", usage: { ...emptyUsage(), inputTokens: input, outputTokens: output } };
      }
    }
    requireFinish(finish, P);
    if (thinking && calls) yield { type: "provider_state", data: thinking };
    yield { type: "finish", reason: finish, native };
  },

  mapError(res) {
    if (res.status === 404) {
      return new GatewayError("model_not_found", "This model is not installed on the Ollama server. Install it there with \"ollama pull\", then sync again.", { provider: P, upstreamStatus: 404 });
    }
    return mapUpstreamError(P, res);
  },
};
