import type { ApiFormat, ProviderId } from "@routedock/contracts";

export interface ProviderDefinition {
  id: ProviderId;
  name: string;
  baseUrl: string;
  docsUrl: string;
  keysUrl: string | null;
  statusUrl: string | null;
  /** How the public status page can be read by a program. */
  statusApi: { kind: "statuspage" | "json_api"; url: string } | null;
  gateway: boolean;
  local: boolean;
  /** Formats the provider's own API speaks, for direct configuration. */
  directFormats: { format: ApiFormat; baseUrl: string }[];
  envVar: string | null;
}

export const PROVIDERS: Record<ProviderId, ProviderDefinition> = {
  openai: {
    id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1",
    docsUrl: "https://developers.openai.com/api/docs/models", keysUrl: "https://platform.openai.com/api-keys",
    statusUrl: "https://status.openai.com", statusApi: { kind: "statuspage", url: "https://status.openai.com/api/v2/summary.json" },
    gateway: true, local: false, envVar: "OPENAI_API_KEY",
    directFormats: [
      { format: "responses", baseUrl: "https://api.openai.com/v1" },
      { format: "chat_completions", baseUrl: "https://api.openai.com/v1" },
    ],
  },
  anthropic: {
    id: "anthropic", name: "Anthropic", baseUrl: "https://api.anthropic.com",
    docsUrl: "https://platform.claude.com/docs/en/about-claude/models/overview", keysUrl: "https://platform.claude.com/settings/keys",
    statusUrl: "https://status.claude.com", statusApi: { kind: "statuspage", url: "https://status.claude.com/api/v2/summary.json" },
    gateway: true, local: false, envVar: "ANTHROPIC_AUTH_TOKEN",
    directFormats: [{ format: "messages", baseUrl: "https://api.anthropic.com" }],
  },
  gemini: {
    id: "gemini", name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    docsUrl: "https://ai.google.dev/gemini-api/docs/models", keysUrl: "https://aistudio.google.com/apikey",
    statusUrl: "https://aistudio.google.com/status", statusApi: null,
    gateway: true, local: false, envVar: "GEMINI_API_KEY",
    directFormats: [{ format: "chat_completions", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" }],
  },
  deepseek: {
    id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com",
    docsUrl: "https://api-docs.deepseek.com/quick_start/pricing", keysUrl: "https://platform.deepseek.com/api_keys",
    statusUrl: "https://status.deepseek.com", statusApi: null,
    gateway: true, local: false, envVar: "DEEPSEEK_API_KEY",
    directFormats: [{ format: "chat_completions", baseUrl: "https://api.deepseek.com" }],
  },
  groq: {
    id: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1",
    docsUrl: "https://console.groq.com/docs/models", keysUrl: "https://console.groq.com/keys",
    statusUrl: "https://groqstatus.com", statusApi: { kind: "statuspage", url: "https://groqstatus.com/api/v2/summary.json" },
    gateway: true, local: false, envVar: "GROQ_API_KEY",
    directFormats: [{ format: "chat_completions", baseUrl: "https://api.groq.com/openai/v1" }],
  },
  ollama: {
    id: "ollama", name: "Ollama", baseUrl: "http://localhost:11434",
    docsUrl: "https://docs.ollama.com", keysUrl: null, statusUrl: null, statusApi: null,
    gateway: true, local: true, envVar: null,
    directFormats: [{ format: "chat_completions", baseUrl: "http://localhost:11434/v1" }],
  },
  openrouter: {
    id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1",
    docsUrl: "https://openrouter.ai/models", keysUrl: "https://openrouter.ai/settings/keys",
    statusUrl: "https://status.openrouter.ai", statusApi: null,
    gateway: false, local: false, envVar: "OPENROUTER_API_KEY",
    directFormats: [
      { format: "chat_completions", baseUrl: "https://openrouter.ai/api/v1" },
      { format: "responses", baseUrl: "https://openrouter.ai/api/v1" },
    ],
  },
  mistral: {
    id: "mistral", name: "Mistral", baseUrl: "https://api.mistral.ai/v1",
    docsUrl: "https://docs.mistral.ai/models", keysUrl: "https://console.mistral.ai/api-keys",
    statusUrl: "https://status.mistral.ai", statusApi: { kind: "statuspage", url: "https://status.mistral.ai/api/v2/summary.json" },
    gateway: false, local: false, envVar: "MISTRAL_API_KEY",
    directFormats: [{ format: "chat_completions", baseUrl: "https://api.mistral.ai/v1" }],
  },
  xai: {
    id: "xai", name: "xAI", baseUrl: "https://api.grok.com/v1",
    docsUrl: "https://docs.grok.com/developers/models", keysUrl: "https://console.x.ai",
    statusUrl: "https://status.x.ai", statusApi: null,
    gateway: false, local: false, envVar: "XAI_API_KEY",
    directFormats: [
      { format: "responses", baseUrl: "https://api.grok.com/v1" },
      { format: "chat_completions", baseUrl: "https://api.grok.com/v1" },
    ],
  },
  together: {
    id: "together", name: "Together AI", baseUrl: "https://api.together.ai/v1",
    docsUrl: "https://docs.together.ai/docs/serverless/models", keysUrl: "https://api.together.ai/settings/api-keys",
    statusUrl: "https://status.together.ai", statusApi: { kind: "json_api", url: "https://status.together.ai/index.json" },
    gateway: false, local: false, envVar: "TOGETHER_API_KEY",
    directFormats: [
      { format: "chat_completions", baseUrl: "https://api.together.ai/v1" },
      { format: "responses", baseUrl: "https://api.together.ai/v1" },
    ],
  },
  fireworks: {
    id: "fireworks", name: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1",
    docsUrl: "https://fireworks.ai/models", keysUrl: "https://app.fireworks.ai/settings/users/api-keys",
    statusUrl: "https://status.fireworks.ai", statusApi: { kind: "statuspage", url: "https://status.fireworks.ai/api/v2/summary.json" },
    gateway: false, local: false, envVar: "FIREWORKS_API_KEY",
    directFormats: [
      { format: "chat_completions", baseUrl: "https://api.fireworks.ai/inference/v1" },
      { format: "responses", baseUrl: "https://api.fireworks.ai/inference/v1" },
    ],
  },
  cerebras: {
    id: "cerebras", name: "Cerebras", baseUrl: "https://api.cerebras.ai/v1",
    docsUrl: "https://inference-docs.cerebras.ai/models/overview", keysUrl: "https://cloud.cerebras.ai",
    statusUrl: "https://status.cerebras.ai", statusApi: { kind: "statuspage", url: "https://status.cerebras.ai/api/v2/summary.json" },
    gateway: false, local: false, envVar: "CEREBRAS_API_KEY",
    directFormats: [{ format: "chat_completions", baseUrl: "https://api.cerebras.ai/v1" }],
  },
};
export const providerName = (id: string) => PROVIDERS[id as ProviderId]?.name ?? id;
