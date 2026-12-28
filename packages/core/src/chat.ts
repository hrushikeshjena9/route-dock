import { z } from "zod";
import type {
  CanonicalEvent, CanonicalRequest, FinishReason, Part, ProviderState, ResponseFormat, ToolChoice, Turn, Usage,
} from "./canonical";
import { emptyUsage } from "./canonical";
import { GatewayError, unsupported } from "./errors";

const textPart = z.object({ type: z.literal("text"), text: z.string() });
const contentPart = z.discriminatedUnion("type", [
  textPart,
  z.object({ type: z.literal("image_url"), image_url: z.object({ url: z.string(), detail: z.string().optional() }) }),
  z.object({ type: z.literal("input_audio"), input_audio: z.object({ data: z.string(), format: z.string() }) }),
  z.object({
    type: z.literal("file"),
    file: z.object({ file_data: z.string().optional(), filename: z.string().optional(), file_id: z.string().optional() }),
  }),
  z.object({ type: z.literal("refusal"), refusal: z.string() }),
]);
const content = z.union([z.string(), z.array(contentPart), z.null()]).optional();

const message = z.object({
  role: z.enum(["system", "developer", "user", "assistant", "tool"]),
  content,
  name: z.string().nullish(),
  refusal: z.string().nullish(),
  tool_call_id: z.string().optional(),
  tool_calls: z.array(z.object({
    id: z.string().min(1),
    type: z.literal("function").optional(),
    function: z.object({ name: z.string().min(1), arguments: z.string().default("{}") }),
  })).nullish(),
  reasoning_content: z.string().nullish(),
  reasoning: z.string().nullish().catch(undefined),
  routedock: z.object({ provider_state: z.string().optional() }).optional(),
});

const requestSchema = z.object({
  model: z.string().min(1).max(400),
  messages: z.array(message).min(1),
  stream: z.boolean().nullish(),
  stream_options: z.object({ include_usage: z.boolean().optional() }).nullish(),
  max_completion_tokens: z.number().int().positive().nullish(),
  max_tokens: z.number().int().positive().nullish(),
  tools: z.array(z.object({
    type: z.literal("function"),
    function: z.object({
      name: z.string().min(1).max(256),
      description: z.string().nullish(),
      parameters: z.record(z.string(), z.unknown()).nullish(),
      strict: z.boolean().nullish(),
    }),
  })).nullish(),
  tool_choice: z.union([
    z.enum(["auto", "none", "required"]),
    z.object({ type: z.literal("function"), function: z.object({ name: z.string() }) }),
  ]).nullish(),
  parallel_tool_calls: z.boolean().nullish(),
  response_format: z.discriminatedUnion("type", [
    z.object({ type: z.literal("text") }),
    z.object({ type: z.literal("json_object") }),
    z.object({
      type: z.literal("json_schema"),
      json_schema: z.object({
        name: z.string().default("response"),
        description: z.string().optional(),
        schema: z.record(z.string(), z.unknown()),
        strict: z.boolean().nullish(),
      }),
    }),
  ]).nullish(),
  reasoning_effort: z.string().max(20).nullish(),
  temperature: z.number().nullish(),
  top_p: z.number().nullish(),
  stop: z.union([z.string(), z.array(z.string())]).nullish(),
  seed: z.number().int().nullish(),
  presence_penalty: z.number().nullish(),
  frequency_penalty: z.number().nullish(),
  logprobs: z.boolean().nullish(),
  top_logprobs: z.number().int().nullish(),
  logit_bias: z.record(z.string(), z.number()).nullish(),
  user: z.string().nullish(),
  n: z.number().int().nullish(),
  routedock: z.object({
    strict: z.boolean().optional(),
    provider_options: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  }).nullish(),
});

export interface ParsedChat {
  model: string;
  stream: boolean;
  includeUsage: boolean;
  request: CanonicalRequest;
  providerOptions: Record<string, Record<string, unknown>>;
}

export const encodeState = (s: ProviderState) => Buffer.from(JSON.stringify(s)).toString("base64url");
const stateSchema = z.object({ provider: z.string(), model: z.string(), accountId: z.string(), data: z.unknown() });
export function decodeState(s: string): ProviderState | undefined {
  try {
    return stateSchema.parse(JSON.parse(Buffer.from(s, "base64url").toString("utf8"))) as ProviderState;
  } catch {
    return undefined;
  }
}

const DATA_URI = /^data:([\w.+-]+\/[\w.+-]+)?(?:;[^,;]+)*;base64,(.*)$/s;

function toParts(c: z.infer<typeof content>): Part[] {
  if (c === null || c === undefined) return [];
  if (typeof c === "string") return c ? [{ type: "text", text: c }] : [];
  return c.map((p): Part => {
    switch (p.type) {
      case "text": return p;
      case "refusal": return { type: "refusal", text: p.refusal };
      case "input_audio": return { type: "audio", data: p.input_audio.data, format: p.input_audio.format };
      case "image_url": {
        const m = DATA_URI.exec(p.image_url.url);
        const detail = p.image_url.detail ? { detail: p.image_url.detail } : {};
        if (m) return { type: "image", data: m[2] ?? "", mimeType: m[1] ?? "image/png", ...detail };
        if (!/^https?:\/\//.test(p.image_url.url)) {
          throw new GatewayError("invalid_request", "Images must be an http(s) URL or a base64 data URI.", { param: "messages" });
        }
        return { type: "image", url: p.image_url.url, ...detail };
      }
      case "file": {
        if (!p.file.file_data) throw unsupported("messages", "Files must be sent inline as file_data. Provider file IDs cannot be used through the gateway.");
        const m = DATA_URI.exec(p.file.file_data);
        return {
          type: "file", data: m ? (m[2] ?? "") : p.file.file_data, mimeType: m?.[1] ?? "application/pdf",
          ...(p.file.filename ? { filename: p.file.filename } : {}),
        };
      }
    }
  });
}

export function parseChatRequest(body: unknown): ParsedChat {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const param = issue?.path.join(".") || null;
    throw new GatewayError("invalid_request", `Invalid request${param ? ` at "${param}"` : ""}: ${issue?.message ?? "unreadable body"}`, { param });
  }
  const r = parsed.data;
  if (r.n && r.n !== 1) throw unsupported("n", "Only n = 1 is supported. Send separate requests for several answers.");

  const turns: Turn[] = r.messages.map((m, i) => {
    if (m.role === "tool") {
      if (!m.tool_call_id) throw new GatewayError("invalid_request", "A tool message needs tool_call_id.", { param: `messages.${i}.tool_call_id` });
      const text = toParts(m.content).map((p) => {
        if (p.type !== "text") throw unsupported(`messages.${i}.content`, `A tool result can only contain text. This one contains "${p.type}" content. Send it in a user message instead.`);
        return p.text;
      }).join("");
      return { role: "tool", parts: [{ type: "tool_result", toolCallId: m.tool_call_id, content: text }] };
    }
    const parts = toParts(m.content);
    if (m.role === "assistant") {
      const state = m.routedock?.provider_state ? decodeState(m.routedock.provider_state) : undefined;
      const text = m.reasoning_content ?? m.reasoning ?? undefined;
      if (state || text) parts.unshift({ type: "reasoning", ...(text ? { text } : {}), ...(state ? { state } : {}) });
      if (m.refusal) parts.push({ type: "refusal", text: m.refusal });
      for (const c of m.tool_calls ?? []) {
        parts.push({ type: "tool_call", id: c.id, name: c.function.name, arguments: c.function.arguments || "{}" });
      }
    }
    return { role: m.role, parts };
  });

  let toolChoice: ToolChoice | undefined;
  if (r.tool_choice) toolChoice = typeof r.tool_choice === "string" ? r.tool_choice : { name: r.tool_choice.function.name };
  let responseFormat: ResponseFormat | undefined;
  if (r.response_format?.type === "json_schema") {
    const j = r.response_format.json_schema;
    responseFormat = {
      type: "json_schema", name: j.name, schema: j.schema,
      ...(j.description ? { description: j.description } : {}), ...(typeof j.strict === "boolean" ? { strict: j.strict } : {}),
    };
  } else if (r.response_format) responseFormat = r.response_format;

  const known = new Set(Object.keys(requestSchema.shape));
  const unknownParams = Object.keys(body as object).filter((k) => !known.has(k) && (body as Record<string, unknown>)[k] != null);
  if (r.messages.some((m) => m.role !== "tool" && m.name)) unknownParams.push("messages.name");
  const maxOutputTokens = r.max_completion_tokens ?? r.max_tokens;
  const opt = <K extends string, V>(k: K, v: V | null | undefined) => (v === null || v === undefined ? {} : ({ [k]: v } as Record<K, V>));

  return {
    model: r.model,
    stream: r.stream ?? false,
    includeUsage: r.stream_options?.include_usage ?? false,
    providerOptions: r.routedock?.provider_options ?? {},
    request: {
      turns,
      tools: (r.tools ?? []).map((t) => ({
        name: t.function.name,
        ...opt("description", t.function.description),
        ...opt("parameters", t.function.parameters),
        ...opt("strict", t.function.strict),
      })),
      unknownParams,
      strict: r.routedock?.strict ?? false,
      providerOptions: {},
      ...opt("toolChoice", toolChoice),
      ...opt("parallelToolCalls", r.parallel_tool_calls),
      ...opt("responseFormat", responseFormat),
      ...opt("maxOutputTokens", maxOutputTokens),
      ...opt("reasoningEffort", r.reasoning_effort),
      ...opt("temperature", r.temperature),
      ...opt("topP", r.top_p),
      ...opt("stop", r.stop == null ? null : Array.isArray(r.stop) ? r.stop : [r.stop]),
      ...opt("seed", r.seed),
      ...opt("presencePenalty", r.presence_penalty),
      ...opt("frequencyPenalty", r.frequency_penalty),
      ...opt("logprobs", r.logprobs || null),
      ...opt("topLogprobs", r.top_logprobs),
      ...opt("logitBias", r.logit_bias),
      ...opt("user", r.user),
    },
  };
}

export function usageToChat(u: Usage) {
  return {
    prompt_tokens: u.inputTokens ?? 0,
    completion_tokens: u.outputTokens ?? 0,
    total_tokens: (u.inputTokens ?? 0) + (u.outputTokens ?? 0),
    prompt_tokens_details: { cached_tokens: u.cachedInputTokens ?? 0 },
    completion_tokens_details: { reasoning_tokens: u.reasoningTokens ?? 0 },
  };
}

export interface CollectedMessage {
  text: string;
  reasoning: string;
  refusal: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  state: ProviderState | null;
  usage: Usage;
  hasUsage: boolean;
  finish: FinishReason | null;
  nativeFinish: string | null;
  upstreamModel: string | null;
}

/** Folds events into one message. Used for logging, caching and non-streaming replies. */
export class MessageCollector {
  readonly result: CollectedMessage = {
    text: "", reasoning: "", refusal: "", toolCalls: [], state: null, usage: emptyUsage(), hasUsage: false,
    finish: null, nativeFinish: null, upstreamModel: null,
  };
  private byIndex = new Map<number, number>();
  constructor(private readonly origin: { provider: string; model: string; accountId: string }) {}

  add(e: CanonicalEvent) {
    const r = this.result;
    switch (e.type) {
      case "start": r.upstreamModel = e.model ?? null; break;
      case "text_delta": r.text += e.text; break;
      case "reasoning_delta": r.reasoning += e.text; break;
      case "refusal_delta": r.refusal += e.text; break;
      case "tool_call_start":
        this.byIndex.set(e.index, r.toolCalls.length);
        r.toolCalls.push({ id: e.id, name: e.name, arguments: "" });
        break;
      case "tool_call_delta": {
        const call = r.toolCalls[this.byIndex.get(e.index) ?? -1];
        if (!call) throw new GatewayError("invalid_provider_response", "The provider sent tool arguments before the tool call.");
        call.arguments += e.arguments;
        break;
      }
      case "provider_state": r.state = { ...this.origin, data: e.data }; break;
      case "usage": r.usage = e.usage; r.hasUsage = true; break;
      case "finish": r.finish = e.reason; r.nativeFinish = e.native; break;
    }
  }
}

export function toChatCompletion(m: CollectedMessage, meta: { id: string; model: string; created: number }) {
  return {
    id: meta.id,
    object: "chat.completion" as const,
    created: meta.created,
    model: meta.model,
    choices: [{
      index: 0,
      message: {
        role: "assistant" as const,
        content: m.text || (m.toolCalls.length || m.refusal ? null : ""),
        refusal: m.refusal || null,
        ...(m.reasoning ? { reasoning_content: m.reasoning } : {}),
        ...(m.toolCalls.length
          ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments || "{}" } })) }
          : {}),
        ...(m.state ? { routedock: { provider_state: encodeState(m.state) } } : {}),
      },
      logprobs: null,
      finish_reason: m.finish,
    }],
    ...(m.hasUsage ? { usage: usageToChat(m.usage) } : {}),
    routedock: { native_finish_reason: m.nativeFinish, upstream_model: m.upstreamModel },
  };
}

/** Turns canonical events into Chat Completions chunks. */
export class ChatChunkEncoder {
  private indexes = new Map<number, number>();
  /** Tool calls that have no argument text yet. */
  private bare = new Set<number>();
  private first = true;
  constructor(private readonly meta: { id: string; model: string; created: number }) {}

  private chunk(delta: Record<string, unknown>, finish: FinishReason | null = null, extra: Record<string, unknown> = {}) {
    if (this.first) { delta = { role: "assistant", ...delta }; this.first = false; }
    return {
      id: this.meta.id, object: "chat.completion.chunk", created: this.meta.created, model: this.meta.model,
      choices: [{ index: 0, delta, logprobs: null, finish_reason: finish }],
      ...extra,
    };
  }

  encode(e: CanonicalEvent): object | null {
    switch (e.type) {
      case "text_delta": return this.chunk({ content: e.text });
      case "reasoning_delta": return this.chunk({ reasoning_content: e.text });
      case "refusal_delta": return this.chunk({ refusal: e.text });
      case "tool_call_start": {
        const index = this.indexes.size;
        this.indexes.set(e.index, index);
        this.bare.add(index);
        return this.chunk({ tool_calls: [{ index, id: e.id, type: "function", function: { name: e.name, arguments: "" } }] });
      }
      case "tool_call_delta": {
        const index = this.indexes.get(e.index) ?? 0;
        if (e.arguments) this.bare.delete(index);
        return this.chunk({ tool_calls: [{ index, function: { arguments: e.arguments } }] });
      }
      case "finish":
        // Clients parse the joined arguments as JSON, and an empty string is not JSON.
        return this.bare.size ? this.chunk({ tool_calls: [...this.bare].map((index) => ({ index, function: { arguments: "{}" } })) }) : null;
      default: return null;
    }
  }
  finish(m: CollectedMessage): object {
    return this.chunk(
      m.state ? { routedock: { provider_state: encodeState(m.state) } } : {},
      m.finish,
      { routedock: { native_finish_reason: m.nativeFinish, upstream_model: m.upstreamModel } },
    );
  }
  usage(m: CollectedMessage): object {
    return {
      id: this.meta.id, object: "chat.completion.chunk", created: this.meta.created, model: this.meta.model,
      choices: [], usage: usageToChat(m.usage),
    };
  }
}
