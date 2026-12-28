export interface ProviderState {
  provider: string;
  model: string;
  accountId: string;
  /** Only the adapter that produced this may interpret it. */
  data: unknown;
}

export type Part =
  | { type: "text"; text: string }
  | { type: "image"; url?: string; data?: string; mimeType?: string; detail?: string }
  | { type: "audio"; data: string; format: string }
  | { type: "file"; data?: string; mimeType?: string; filename?: string }
  | { type: "tool_call"; id: string; name: string; arguments: string }
  | { type: "tool_result"; toolCallId: string; content: string }
  | { type: "reasoning"; text?: string; state?: ProviderState }
  | { type: "refusal"; text: string };

export type Role = "system" | "developer" | "user" | "assistant" | "tool";
export interface Turn { role: Role; parts: Part[] }

export interface ToolDefinition {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
  strict?: boolean;
}
export type ToolChoice = "auto" | "none" | "required" | { name: string };
export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; name: string; description?: string; schema: Record<string, unknown>; strict?: boolean };

export interface CanonicalRequest {
  turns: Turn[];
  tools: ToolDefinition[];
  toolChoice?: ToolChoice;
  parallelToolCalls?: boolean;
  responseFormat?: ResponseFormat;
  maxOutputTokens?: number;
  reasoningEffort?: string;
  temperature?: number;
  topP?: number;
  stop?: string[];
  seed?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  logprobs?: boolean;
  topLogprobs?: number;
  logitBias?: Record<string, number>;
  user?: string;
  /** Fields the gateway does not know, reported as dropped. */
  unknownParams: string[];
  strict: boolean;
  providerOptions: Record<string, unknown>;
}

export type FinishReason = "stop" | "length" | "tool_calls" | "content_filter";

export interface Usage {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  reasoningTokens: number | null;
}
export const emptyUsage = (): Usage => ({
  inputTokens: null, outputTokens: null, cachedInputTokens: null, cacheWriteTokens: null, reasoningTokens: null,
});

export type CanonicalEvent =
  | { type: "start"; model?: string; id?: string }
  | { type: "text_delta"; text: string }
  | { type: "reasoning_delta"; text: string }
  | { type: "refusal_delta"; text: string }
  | { type: "tool_call_start"; index: number; id: string; name: string }
  | { type: "tool_call_delta"; index: number; arguments: string }
  /** Opaque data needed on the next turn. The gateway adds the provider, model and account. */
  | { type: "provider_state"; data: unknown }
  | { type: "usage"; usage: Usage }
  | { type: "finish"; reason: FinishReason; native: string | null };

export const textOf = (parts: Part[]): string =>
  parts.map((p) => (p.type === "text" ? p.text : "")).join("");
/** Everything the assistant said to the user, including a refusal. */
export const spokenOf = (parts: Part[]): string =>
  parts.map((p) => (p.type === "text" || p.type === "refusal" ? p.text : "")).join("");
export const toolCallsOf = (parts: Part[]) => parts.filter((p) => p.type === "tool_call");
export const stateOf = (parts: Part[]): ProviderState | undefined => {
  for (const p of parts) if (p.type === "reasoning" && p.state) return p.state;
  return undefined;
};
export const reasoningTextOf = (parts: Part[]): string =>
  parts.map((p) => (p.type === "reasoning" ? (p.text ?? "") : "")).join("");
