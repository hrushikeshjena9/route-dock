import { z } from "zod";
import type { PriceComponent, PriceConditions, ProviderId } from "@routedock/contracts";
import { clean, fromModalities, known, positive, toDate, yes } from "./helpers";
import type { DiscoveredModel, DiscoveredPrice } from "./types";

export const MODELS_DEV_URL = "https://models.dev/api.json";
/** Names used by models.dev. Ollama is local, so a public dataset cannot describe it. */
export const MODELS_DEV_IDS: Partial<Record<ProviderId, string>> = {
  openai: "openai", anthropic: "anthropic", gemini: "google", deepseek: "deepseek", groq: "groq", mistral: "mistral",
  xai: "xai", together: "togetherai", fireworks: "fireworks-ai", cerebras: "cerebras", openrouter: "openrouter",
};

const rates = z.object({
  input: z.number().nullish(), output: z.number().nullish(), cache_read: z.number().nullish(), cache_write: z.number().nullish(),
  input_audio: z.number().nullish(), output_audio: z.number().nullish(),
});
const cost = rates.extend({ tiers: z.array(rates.extend({ tier: z.object({ type: z.string(), size: z.number() }) })).nullish() });
const model = z.object({
  id: z.string().min(1), name: z.string().nullish(), description: z.string().nullish(), type: z.string().nullish(),
  reasoning: z.boolean().nullish(), tool_call: z.boolean().nullish(), structured_output: z.boolean().nullish(),
  temperature: z.boolean().nullish(), open_weights: z.boolean().nullish(), status: z.string().nullish(), release_date: z.string().nullish(),
  reasoning_options: z.array(z.object({
    type: z.string(), values: z.array(z.string()).nullish(), min: z.number().nullish(), max: z.number().nullish(),
  })).nullish(),
  modalities: z.object({ input: z.array(z.string()), output: z.array(z.string()) }).nullish(),
  limit: z.object({ context: z.number().nullish(), output: z.number().nullish() }).nullish(),
  cost: cost.nullish(), canonical_model_id: z.string().nullish(),
});
const FIELDS: [keyof z.infer<typeof rates>, PriceComponent][] = [
  ["input", "input"], ["output", "output"], ["cache_read", "cache_read"], ["cache_write", "cache_write"],
  ["input_audio", "audio_input"], ["output_audio", "audio_output"],
];
function rows(r: z.infer<typeof rates>, conditions?: PriceConditions): DiscoveredPrice[] {
  return FIELDS.flatMap(([field, component]) => {
    const v = r[field];
    return typeof v === "number" && v >= 0 ? [{ component, amountUsd: String(v), unit: "per_1m_tokens" as const, ...(conditions ? { conditions } : {}) }] : [];
  });
}

export function parseModelsDev(body: unknown, provider: ProviderId): { models: DiscoveredModel[]; skipped: number } {
  const key = MODELS_DEV_IDS[provider];
  const entry = key ? (body as Record<string, { models?: Record<string, unknown> }>)[key] : undefined;
  if (!entry?.models) throw new Error(`models.dev has no section for ${provider}`);
  const models: DiscoveredModel[] = [];
  let skipped = 0;
  for (const raw of Object.values(entry.models)) {
    const parsed = model.safeParse(raw);
    if (!parsed.success) { skipped++; continue; }
    const m = parsed.data;
    const effort = m.reasoning_options?.find((o) => o.type === "effort")?.values;
    const budget = m.reasoning_options?.find((o) => o.type === "budget_tokens");
    
    models.push(clean<DiscoveredModel>({
      providerModelId: m.id, name: m.name ?? undefined, description: m.description ?? undefined,
      releasedAt: toDate(m.release_date),
      lifecycle: m.status === "deprecated" ? "deprecated" : m.status === "alpha" || m.status === "beta" ? "preview" : "active",
      contextWindow: positive(m.limit?.context), maxOutputTokens: positive(m.limit?.output),
      inputModalities: m.modalities?.input, outputModalities: m.type === "embedding" ? ["embeddings"] : m.type === "reranking" ? ["rerank"] : m.modalities?.output, familyKey: m.canonical_model_id ?? undefined,
      capabilities: known({
        ...fromModalities(m.modalities?.input, m.modalities?.output),
        tools: yes(m.tool_call), structured_output: yes(m.structured_output), reasoning: yes(m.reasoning), open_weights: yes(m.open_weights),
      }),
      apiFacts: clean({
        efforts: effort ?? undefined, temperature: m.temperature ?? undefined,
        thinkingBudget: budget ? clean({ min: budget.min ?? undefined, max: budget.max ?? undefined }) : undefined,
      }),
      prices: m.cost ? [
        ...rows(m.cost),
        ...(m.cost.tiers ?? []).flatMap((t) => (t.tier.type === "context" ? rows(t, { minInputTokens: t.tier.size }) : [])),
      ] : [],
    }));
  }
  return { models, skipped };
}
