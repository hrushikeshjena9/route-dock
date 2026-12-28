export const PROVIDER_IDS = [
  "openai", "anthropic", "gemini", "deepseek", "groq", "ollama",
  "openrouter", "mistral", "xai", "together", "fireworks", "cerebras",
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const CAPABILITIES = [
  "tools", "structured_output", "streaming", "reasoning", "vision",
  "audio_input", "audio_output", "image_generation", "open_weights", "coding",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  tools: "Tool calling",
  structured_output: "Structured output",
  streaming: "Streaming",
  reasoning: "Reasoning",
  vision: "Vision",
  audio_input: "Audio input",
  audio_output: "Audio output",
  image_generation: "Image generation",
  open_weights: "Open weights",
  coding: "Recommended for coding",
};

export const SUPPORT = ["supported", "unsupported", "unknown"] as const;
export type Support = (typeof SUPPORT)[number];

/** Ordered from most to least trusted. */
export const SOURCE_TIERS = ["official_api", "official_docs", "local_runtime", "aggregator"] as const;
export type SourceTier = (typeof SOURCE_TIERS)[number];

export const PRICE_COMPONENTS = [
  "input", "output", "cache_read", "cache_write", "reasoning",
  "image", "audio_input", "audio_output", "request",
] as const;
export type PriceComponent = (typeof PRICE_COMPONENTS)[number];

export const PRICE_UNITS = ["per_1m_tokens", "per_image", "per_request"] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const LIFECYCLES = ["active", "preview", "deprecated", "retired", "delisted"] as const;
export type Lifecycle = (typeof LIFECYCLES)[number];

export const AVAILABILITY = ["operational", "degraded", "unavailable", "unknown"] as const;
export type Availability = (typeof AVAILABILITY)[number];

export const API_FORMATS = ["chat_completions", "responses", "messages"] as const;
export type ApiFormat = (typeof API_FORMATS)[number];
