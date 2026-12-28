import type { ProviderId } from "@routedock/contracts";
import type { CanonicalEvent, CanonicalRequest, FinishReason, Part } from "@routedock/core";
import { emptyUsage, GatewayError, readSse, reasoningTextOf, spokenOf, stateOf, textOf, toolCallsOf, unsupported } from "@routedock/core";
import { providerName } from "../definitions";
import { num } from "./openai";
import { isObject, mapEffort, mapUpstreamError, mergeOptions, parseJson, Report, requireFinish, streamError } from "./shared";
import type { BuiltRequest, InferenceAdapter, ModelFacts } from "./types";

type Json = Record<string, unknown>;

/** How one provider differs from plain Chat Completions, expressed as data. */
export interface ChatQuirks {
  providerId: ProviderId;
  path?: string;
  maxTokensField: "max_tokens" | "max_completion_tokens";
  /** Canonical fields this provider rejects. */
  rejects: ("logprobs" | "topLogprobs" | "logitBias" | "seed" | "presencePenalty" | "frequencyPenalty")[];
  /** Response field that carries readable reasoning. */
  reasoningField: "reasoning_content" | "reasoning";
  /** When reasoning must be sent back. */
  replayReasoning: "with_tools" | "never";
  finalize?(body: Json, ctx: { req: CanonicalRequest; model: ModelFacts; report: Report; missingReasoning: boolean }): void;
}

function content(parts: Part[], provider: ProviderId): string | Json[] {
  if (parts.every((p) => p.type === "text")) return textOf(parts);
  return parts.map((p): Json => {
    switch (p.type) {
      case "text": return { type: "text", text: p.text };
      case "image": return { type: "image_url", image_url: { url: p.url ?? `data:${p.mimeType};base64,${p.data}`, ...(p.detail ? { detail: p.detail } : {}) } };
      default: throw unsupported("messages", `${providerName(provider)} does not accept "${p.type}" content here.`, provider);
    }
  });
}

export function createChatAdapter(q: ChatQuirks): InferenceAdapter {
  const P = q.providerId;
  return {
    providerId: P,
    stateScope: "provider",
    authHeaders: (key): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {}),

    buildRequest(req: CanonicalRequest, model: ModelFacts): BuiltRequest {
      const report = new Report(req, P);
      const replay = q.replayReasoning === "with_tools" && req.tools.length > 0;
      let missingReasoning = false;
      let usedState = false;
      const messages = req.turns.flatMap((t): Json[] => {
        if (t.role === "tool") return t.parts.flatMap((p) => (p.type === "tool_result" ? [{ role: "tool", tool_call_id: p.toolCallId, content: p.content }] : []));
        if (t.role !== "assistant") return [{ role: t.role === "developer" ? "system" : t.role, content: content(t.parts, P) }];
        const m: Json = { role: "assistant", content: spokenOf(t.parts) || null };
        const calls = toolCallsOf(t.parts);
        if (calls.length) m["tool_calls"] = calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } }));
        else if (m["content"] === null) m["content"] = "";
        if (replay) {
          const data = stateOf(t.parts)?.data;
          const text = typeof data === "string" ? data : reasoningTextOf(t.parts);
          if (text) { m[q.reasoningField] = text; usedState = true; } else missingReasoning = true;
        }
        return [m];
      });
      const body: Json = { model: model.id, messages, stream: true, stream_options: { include_usage: true } };
      if (req.tools.length) {
        body["tools"] = req.tools.map((t) => ({
          type: "function",
          function: {
            name: t.name, ...(t.description ? { description: t.description } : {}),
            ...(t.parameters ? { parameters: t.parameters } : {}), ...(t.strict === undefined ? {} : { strict: t.strict }),
          },
        }));
        if (req.toolChoice) body["tool_choice"] = typeof req.toolChoice === "string" ? req.toolChoice : { type: "function", function: { name: req.toolChoice.name } };
        if (req.parallelToolCalls !== undefined) body["parallel_tool_calls"] = req.parallelToolCalls;
      }
      if (req.responseFormat && req.responseFormat.type !== "text") {
        const f = req.responseFormat;
        body["response_format"] = f.type === "json_object" ? { type: "json_object" }
          : { type: "json_schema", json_schema: { name: f.name, schema: f.schema, ...(f.description ? { description: f.description } : {}), ...(f.strict === undefined ? {} : { strict: f.strict }) } };
      }
      if (req.maxOutputTokens) body[q.maxTokensField] = req.maxOutputTokens;
      if (req.reasoningEffort) {
        if (model.capabilities.reasoning === "unsupported") report.drop("reasoning_effort");
        else body["reasoning_effort"] = mapEffort(req.reasoningEffort, model.efforts, report);
      }
      if (req.temperature !== undefined) { if (model.temperature === false) report.drop("temperature"); else body["temperature"] = req.temperature; }
      if (req.topP !== undefined) body["top_p"] = req.topP;
      if (req.stop) body["stop"] = req.stop;
      const optional = [
        ["seed", "seed", req.seed], ["presencePenalty", "presence_penalty", req.presencePenalty],
        ["frequencyPenalty", "frequency_penalty", req.frequencyPenalty], ["logprobs", "logprobs", req.logprobs],
        ["topLogprobs", "top_logprobs", req.topLogprobs], ["logitBias", "logit_bias", req.logitBias],
      ] as const;
      for (const [field, name, value] of optional) {
        if (value === undefined) continue;
        if (q.rejects.includes(field)) report.drop(name); else body[name] = value;
      }
      if (req.user) report.drop("user");
      q.finalize?.(body, { req, model, report, missingReasoning });
      mergeOptions(body, req.providerOptions);
      return { path: q.path ?? "/chat/completions", headers: {}, body, ...report.lists, usedState };
    },

    async *parseStream(stream): AsyncGenerator<CanonicalEvent> {
      let finish: FinishReason | null = null;
      let native: string | null = null;
      let started = false;
      let reasoning = "";
      const open = new Set<number>();
      for await (const { data } of readSse(stream)) {
        if (data === "[DONE]") break;
        const e = parseJson(data, P);
        if (isObject(e["error"])) {
          throw streamError(P, e["error"]);
        }
        if (!started) { started = true; yield { type: "start", ...(typeof e["model"] === "string" ? { model: e["model"] } : {}) }; }
        const u = isObject(e["usage"]) ? e["usage"] : isObject(e["x_groq"]) && isObject(e["x_groq"]["usage"]) ? e["x_groq"]["usage"] : null;
        if (u) {
          const inD = isObject(u["prompt_tokens_details"]) ? u["prompt_tokens_details"] : {};
          const outD = isObject(u["completion_tokens_details"]) ? u["completion_tokens_details"] : {};
          yield {
            type: "usage",
            usage: {
              ...emptyUsage(), inputTokens: num(u["prompt_tokens"]), outputTokens: num(u["completion_tokens"]),
              cachedInputTokens: num(inD["cached_tokens"]) ?? num(u["prompt_cache_hit_tokens"]),
              reasoningTokens: num(outD["reasoning_tokens"]),
            },
          };
        }
        const choice = (e["choices"] as Json[] | undefined)?.[0];
        if (!choice) continue;
        const d = isObject(choice["delta"]) ? choice["delta"] : {};
        const thought = d["reasoning_content"] ?? d["reasoning"];
        if (typeof thought === "string" && thought) { reasoning += thought; yield { type: "reasoning_delta", text: thought }; }
        if (typeof d["content"] === "string" && d["content"]) yield { type: "text_delta", text: d["content"] };
        for (const c of (d["tool_calls"] as Json[] | undefined) ?? []) {
          const index = num(c["index"]) ?? 0;
          const f = isObject(c["function"]) ? c["function"] : {};
          if (!open.has(index)) { open.add(index); yield { type: "tool_call_start", index, id: String(c["id"]), name: String(f["name"]) }; }
          if (typeof f["arguments"] === "string" && f["arguments"]) yield { type: "tool_call_delta", index, arguments: f["arguments"] };
        }
        if (typeof choice["finish_reason"] === "string") {
          native = choice["finish_reason"];
          if (native === "insufficient_system_resource") throw new GatewayError("provider_unavailable", `${providerName(P)} ran out of capacity during the answer.`, { provider: P });
          finish = native === "length" ? "length" : native === "content_filter" ? "content_filter" : open.size ? "tool_calls" : "stop";
        }
      }
      requireFinish(finish, P);
      if (reasoning && q.replayReasoning !== "never") yield { type: "provider_state", data: reasoning };
      yield { type: "finish", reason: finish, native };
    },

    mapError: (res) => mapUpstreamError(P, res),
  };
}

export const deepseekAdapter = createChatAdapter({
  providerId: "deepseek",
  maxTokensField: "max_tokens",
  rejects: ["seed", "logitBias", "logprobs", "topLogprobs"],
  reasoningField: "reasoning_content",
  replayReasoning: "with_tools",
  finalize(body, { req, report, missingReasoning }) {
    if (req.reasoningEffort === "none") {
      delete body["reasoning_effort"];
      body["thinking"] = { type: "disabled" };
      return;
    }
    if (missingReasoning) {
      // DeepSeek returns 400 when tools are present and earlier reasoning is not.
      delete body["reasoning_effort"];
      body["thinking"] = { type: "disabled" };
      report.warn("reasoning_state_missing");
      return;
    }
    if (req.temperature !== undefined) report.drop("temperature", "has no effect in thinking mode");
    if (req.presencePenalty !== undefined) report.drop("presence_penalty", "has no effect in thinking mode");
    if (req.frequencyPenalty !== undefined) report.drop("frequency_penalty", "has no effect in thinking mode");
    delete body["temperature"]; delete body["presence_penalty"]; delete body["frequency_penalty"];
  },
});

export const groqAdapter = createChatAdapter({
  providerId: "groq",
  maxTokensField: "max_completion_tokens",
  rejects: ["logprobs", "topLogprobs", "logitBias"],
  reasoningField: "reasoning",
  replayReasoning: "never",
  finalize(body, { model }) {
    if (model.capabilities.reasoning === "supported") body["reasoning_format"] = "parsed";
  },
});
