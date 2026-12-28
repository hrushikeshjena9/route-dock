import { randomUUID } from "node:crypto";
import type { CanonicalEvent, CanonicalRequest, FinishReason, LayoutItem, Part } from "@routedock/core";
import { applyLayout, emptyUsage, GatewayError, LayoutBuilder, readSse, stateOf, unsupported } from "@routedock/core";
import { num } from "./openai";
import { isObject, mapEffort, mapUpstreamError, mergeOptions, parseArguments, parseJson, Report, requireFinish, streamError } from "./shared";
import type { BuiltRequest, InferenceAdapter, ModelFacts } from "./types";

type GPart = Record<string, unknown>;
const P = "gemini";
const OWN_ID = "mdcall_";
/** Documented by Google for history that has no signature of its own. */
const PLACEHOLDER = "skip_thought_signature_validator";

const callPart = (id: string, name: string, args: string, sig?: unknown): GPart => ({
  functionCall: { ...(id.startsWith(OWN_ID) ? {} : { id }), name, args: parseArguments(args) },
  ...(sig ? { thoughtSignature: sig } : {}),
});

function inputParts(parts: Part[], names: Map<string, string>): GPart[] {
  return parts.flatMap((p): GPart[] => {
    switch (p.type) {
      case "text": case "refusal": return p.text ? [{ text: p.text }] : [];
      case "image":
        if (!p.data) throw unsupported("messages", "Send images to Gemini as base64 data. The gateway does not download image URLs.", P);
        return [{ inlineData: { mimeType: p.mimeType, data: p.data } }];
      case "file": return [{ inlineData: { mimeType: p.mimeType, data: p.data } }];
      case "audio": return [{ inlineData: { mimeType: `audio/${p.format}`, data: p.data } }];
      case "tool_result": {
        const name = names.get(p.toolCallId);
        if (!name) throw new GatewayError("invalid_request", `There is no tool call with the ID "${p.toolCallId}".`, { param: "messages" });
        let response: unknown;
        try { response = JSON.parse(p.content); } catch { response = undefined; }
        return [{ functionResponse: { ...(p.toolCallId.startsWith(OWN_ID) ? {} : { id: p.toolCallId }), name, response: isObject(response) ? response : { result: p.content } } }];
      }
      default: return [];
    }
  });
}

export const geminiAdapter: InferenceAdapter = {
  providerId: P,
  stateScope: "model",
  authHeaders: (key): Record<string, string> => (key ? { "x-goog-api-key": key } : {}),

  buildRequest(req: CanonicalRequest, model: ModelFacts): BuiltRequest {
    const report = new Report(req, P);
    const system: string[] = [];
    const contents: { role: "user" | "model"; parts: GPart[] }[] = [];
    const names = new Map<string, string>();
    let usedState = false;
    const push = (role: "user" | "model", parts: GPart[]) => {
      if (!parts.length) return;
      const last = contents.at(-1);
      if (last?.role === role) last.parts.push(...parts);
      else contents.push({ role, parts });
    };
    for (const t of req.turns) {
      if (t.role === "system" || t.role === "developer") {
        const text = t.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
        if (text) system.push(text);
        continue;
      }
      if (t.role !== "assistant") { push("user", inputParts(t.parts, names)); continue; }
      for (const p of t.parts) if (p.type === "tool_call") names.set(p.id, p.name);
      const layout = stateOf(t.parts)?.data as LayoutItem<GPart>[] | undefined;
      const rebuilt = Array.isArray(layout) ? applyLayout(layout, t.parts) : null;
      if (rebuilt) {
        usedState = true;
        push("model", rebuilt.flatMap((r): GPart[] =>
          r.t === "opaque" ? [r.v] : r.t === "text" ? [{ text: r.text, ...(r.v ?? {}) }]
            : [callPart(r.id, r.name, r.arguments, r.v?.["thoughtSignature"])]));
        continue;
      }
      let firstCall = true;
      push("model", t.parts.flatMap((p): GPart[] => {
        if (p.type === "text" || p.type === "refusal") return p.text ? [{ text: p.text }] : [];
        if (p.type !== "tool_call") return [];
        const needs = firstCall && model.capabilities.reasoning !== "unsupported";
        firstCall = false;
        if (needs) report.warn("reasoning_state_missing");
        return [callPart(p.id, p.name, p.arguments, needs ? PLACEHOLDER : undefined)];
      }));
    }

    const body: Record<string, unknown> = { contents };
    if (system.length) body["systemInstruction"] = { parts: system.map((text) => ({ text })) };
    if (req.tools.length) {
      body["tools"] = [{
        functionDeclarations: req.tools.map((t) => ({
          name: t.name, description: t.description ?? "",
          ...(t.parameters ? { parametersJsonSchema: t.parameters } : {}),
        })),
      }];
      const c = req.toolChoice;
      if (c) {
        body["toolConfig"] = {
          functionCallingConfig: typeof c === "string"
            ? { mode: { auto: "AUTO", none: "NONE", required: "ANY" }[c] }
            : { mode: "ANY", allowedFunctionNames: [c.name] },
        };
      }
      if (req.parallelToolCalls === false) report.drop("parallel_tool_calls");
    }
    const g: Record<string, unknown> = {};
    if (req.maxOutputTokens) g["maxOutputTokens"] = req.maxOutputTokens;
    if (req.temperature !== undefined) g["temperature"] = req.temperature;
    if (req.topP !== undefined) g["topP"] = req.topP;
    if (req.stop) g["stopSequences"] = req.stop;
    if (req.seed !== undefined) g["seed"] = req.seed;
    if (req.presencePenalty !== undefined) g["presencePenalty"] = req.presencePenalty;
    if (req.frequencyPenalty !== undefined) g["frequencyPenalty"] = req.frequencyPenalty;
    if (req.responseFormat && req.responseFormat.type !== "text") {
      g["responseMimeType"] = "application/json";
      if (req.responseFormat.type === "json_schema") g["responseJsonSchema"] = req.responseFormat.schema;
    }
    if (model.capabilities.reasoning === "supported") {
      const thinking: Record<string, unknown> = { includeThoughts: true };
      if (req.reasoningEffort) {
        if (model.efforts?.length) {
          const level = mapEffort(req.reasoningEffort, model.efforts, report);
          thinking["thinkingLevel"] = level.toUpperCase();
        } else if (model.thinkingBudget) {
          const { min = 0, max = 24_576 } = model.thinkingBudget;
          const share = { none: 0, minimal: 0.02, low: 0.1, medium: 0.35, high: 0.75, xhigh: 1, max: 1 }[req.reasoningEffort] ?? 0.35;
          thinking["thinkingBudget"] = Math.round(min + (max - min) * share);
        } else report.drop("reasoning_effort", "cannot be set because the levels this model accepts are unknown");
      }
      g["thinkingConfig"] = thinking;
    } else if (req.reasoningEffort) report.drop("reasoning_effort");
    if (Object.keys(g).length) body["generationConfig"] = g;
    if (req.logprobs) report.drop("logprobs");
    if (req.topLogprobs !== undefined) report.drop("top_logprobs");
    if (req.logitBias) report.drop("logit_bias");
    if (req.user) report.drop("user");
    mergeOptions(body, req.providerOptions);
    return { path: `/models/${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse`, headers: {}, body, ...report.lists, usedState };
  },

  async *parseStream(stream): AsyncGenerator<CanonicalEvent> {
    const layout = new LayoutBuilder<GPart>();
    let finish: FinishReason | null = null;
    let native: string | null = null;
    let calls = 0;
    let started = false;
    let usage: Record<string, unknown> | null = null;
    for await (const { data } of readSse(stream)) {
      const e = parseJson(data, P);
      if (isObject(e["error"])) throw streamError(P, e["error"]);
      if (!started) { started = true; yield { type: "start", ...(typeof e["modelVersion"] === "string" ? { model: e["modelVersion"] } : {}) }; }
      if (isObject(e["usageMetadata"])) usage = e["usageMetadata"];
      const block = isObject(e["promptFeedback"]) ? e["promptFeedback"]["blockReason"] : null;
      if (block) { finish = "content_filter"; native = String(block); }
      const candidate = (e["candidates"] as GPart[] | undefined)?.[0];
      if (!candidate) continue;
      const parts = (candidate["content"] as { parts?: GPart[] } | undefined)?.parts ?? [];
      for (const p of parts) {
        const sig = p["thoughtSignature"] ? { thoughtSignature: p["thoughtSignature"] } : undefined;
        if (p["thought"] === true) {
          if (p["text"]) yield { type: "reasoning_delta", text: String(p["text"]) };
        } else if (isObject(p["functionCall"])) {
          const f = p["functionCall"];
          const id = typeof f["id"] === "string" && f["id"] ? f["id"] : OWN_ID + randomUUID().replaceAll("-", "");
          const index = calls++;
          layout.tool(id, sig);
          yield { type: "tool_call_start", index, id, name: String(f["name"]) };
          yield { type: "tool_call_delta", index, arguments: JSON.stringify(f["args"] ?? {}) };
        } else if (typeof p["text"] === "string") {
          if (p["text"]) { layout.text(p["text"].length, sig); yield { type: "text_delta", text: p["text"] }; }
          else if (sig) layout.opaque({ text: "", ...sig });
        }
      }
      const reason = candidate["finishReason"];
      if (typeof reason === "string") {
        native = reason;
        if (reason === "STOP") finish = calls ? "tool_calls" : "stop";
        else if (reason === "MAX_TOKENS") finish = "length";
        else if (/MALFORMED|UNEXPECTED_TOOL|MISSING_THOUGHT/.test(reason)) {
          throw new GatewayError("invalid_provider_response", `Gemini produced an answer that cannot be used (${reason}). Sending the request again can succeed.`, { provider: P });
        } else finish = "content_filter";
      }
    }
    requireFinish(finish, P);
    if (usage) {
      const thoughts = num(usage["thoughtsTokenCount"]);
      const out = num(usage["candidatesTokenCount"]);
      yield {
        type: "usage",
        usage: {
          ...emptyUsage(), inputTokens: num(usage["promptTokenCount"]),
          outputTokens: out === null && thoughts === null ? null : (out ?? 0) + (thoughts ?? 0),
          cachedInputTokens: num(usage["cachedContentTokenCount"]), reasoningTokens: thoughts,
        },
      };
    }
    if (layout.useful) yield { type: "provider_state", data: layout.items };
    yield { type: "finish", reason: finish, native };
  },

  mapError(res) {
    // Gemini words both limits alike. Only the quota's ID says whether waiting a moment helps.
    const ids = [...res.body.matchAll(/"quotaId"\s*:\s*"([^"]+)"/g)].map((m) => m[1] ?? "");
    const delay = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(res.body)?.[1];
    const headers = delay && !res.headers.get("retry-after") ? new Headers({ "retry-after": delay }) : res.headers;
    const e = mapUpstreamError(P, { ...res, headers }, (_c, r) => (ids.length ? ids.some((id) => /PerDay/i.test(id)) : /PerDay|quota.*(day|billing)/i.test(r.body)));
    if (res.status === 400 && /API key not valid|API_KEY_INVALID/i.test(res.body)) return mapUpstreamError(P, { ...res, status: 401 });
    return e;
  },
};
