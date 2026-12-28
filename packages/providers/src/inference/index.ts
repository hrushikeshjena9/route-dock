import type { ProviderId } from "@routedock/contracts";
import { anthropicAdapter } from "./anthropic";
import { deepseekAdapter, groqAdapter } from "./chat-compatible";
import { geminiAdapter } from "./gemini";
import { ollamaAdapter } from "./ollama";
import { openaiAdapter } from "./openai";
import type { InferenceAdapter } from "./types";

export const INFERENCE_ADAPTERS: Partial<Record<ProviderId, InferenceAdapter>> = {
  openai: openaiAdapter, anthropic: anthropicAdapter, gemini: geminiAdapter,
  deepseek: deepseekAdapter, groq: groqAdapter, ollama: ollamaAdapter,
};
export * from "./types";
export { mapUpstreamError, upstreamMessage } from "./shared";
export { ANTHROPIC_VERSION } from "./anthropic";
