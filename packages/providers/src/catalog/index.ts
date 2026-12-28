import type { ProviderId } from "@routedock/contracts";
import * as d from "./direct";
import type { CatalogAdapter } from "./types";

export const CATALOG_ADAPTERS: Record<ProviderId, CatalogAdapter> = {
  openai: d.openaiCatalog, anthropic: d.anthropicCatalog, gemini: d.geminiCatalog, deepseek: d.deepseekCatalog,
  groq: d.groqCatalog, ollama: d.ollamaCatalog, openrouter: d.openrouterCatalog, mistral: d.mistralCatalog,
  xai: d.xaiCatalog, together: d.togetherCatalog, fireworks: d.fireworksCatalog, cerebras: d.cerebrasCatalog,
};
export * from "./types";
export * from "./models-dev";
export * from "./status";
