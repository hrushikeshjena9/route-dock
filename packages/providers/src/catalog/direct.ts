import { z } from "zod";
import { centsPer100MToPerMillion, perTokenToPerMillion } from "@routedock/core";
import type { PriceComponent } from "@routedock/contracts";
import { ANTHROPIC_VERSION } from "../inference/anthropic";
import { bearer, clean, collect, fromModalities, fromUnix, get, known, listOf, positive, toDate, yes } from "./helpers";
import type { CatalogAdapter, CatalogContext, CatalogResult, DiscoveredModel, DiscoveredPrice } from "./types";

const merge = (a: CatalogResult, b: CatalogResult): CatalogResult => ({ models: [...a.models, ...b.models], skipped: a.skipped + b.skipped });
const MAX_PAGES = 50;

const openaiModel = z.object({ id: z.string().min(1), created: z.number().nullish(), owned_by: z.string().nullish(), shutdown_date: z.string().nullish() });
export const openaiCatalog: CatalogAdapter = {
  providerId: "openai", auth: "required", tier: "official_api", sourceUrl: "https://api.openai.com/v1/models",
  async listModels(ctx) {
    return collect(listOf(await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)), "data"), openaiModel, (m) => clean<DiscoveredModel>({
      providerModelId: m.id,
      releasedAt: fromUnix(m.created),
      retiresAt: toDate(m.shutdown_date),
      ...(m.shutdown_date ? { lifecycle: "deprecated" as const } : {}),
      private: m.id.startsWith("ft:") || !["openai", "system", "openai-internal"].includes(m.owned_by ?? "openai"),
    }));
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/models?limit=1`, bearer(ctx)); },
};

const supported = z.object({ supported: z.boolean() }).nullish();
const anthropicModel = z.object({
  id: z.string().min(1), display_name: z.string().nullish(), created_at: z.string().nullish(),
  lifecycle: z.enum(["active", "deprecated", "retired"]).nullish(), retires_at: z.string().nullish(),
  max_input_tokens: z.number().nullish(), max_tokens: z.number().nullish(),
  capabilities: z.object({
    effort: z.record(z.string(), z.union([z.boolean(), supported])).nullish(),
    image_input: supported, structured_outputs: supported,
    thinking: z.object({ supported: z.boolean() }).nullish(),
  }).nullish(),
});
export const anthropicCatalog: CatalogAdapter = {
  providerId: "anthropic", auth: "required", tier: "official_api", sourceUrl: "https://api.anthropic.com/v1/models",
  async listModels(ctx) {
    let after = "";
    let all: CatalogResult = { models: [], skipped: 0 };
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await get(ctx, `${ctx.baseUrl}/v1/models?limit=1000${after}`, { ...bearer(ctx), "anthropic-version": ANTHROPIC_VERSION });
      all = merge(all, collect(listOf(body, "data"), anthropicModel, (m) => {
        const effort = m.capabilities?.effort;
        const on = (v: unknown) => typeof v === "object" && v !== null && (v as { supported?: boolean }).supported === true;
        return clean<DiscoveredModel>({
          providerModelId: m.id,
          name: m.display_name ?? undefined,
          releasedAt: toDate(m.created_at),
          lifecycle: m.lifecycle ?? undefined,
          retiresAt: toDate(m.retires_at),
          contextWindow: positive(m.max_input_tokens),
          maxOutputTokens: positive(m.max_tokens),
          capabilities: known({
            vision: yes(m.capabilities?.image_input?.supported),
            structured_output: yes(m.capabilities?.structured_outputs?.supported),
            reasoning: yes(m.capabilities?.thinking?.supported),
          }),
          ...(effort ? { apiFacts: { efforts: ["low", "medium", "high", "xhigh", "max"].filter((l) => on(effort[l])) } } : {}),
        });
      }));
      if (listOf(body, "has_more") !== true) break;
      after = `&after_id=${encodeURIComponent(String(listOf(body, "last_id")))}`;
    }
    return all;
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/v1/models?limit=1`, { ...bearer(ctx), "anthropic-version": ANTHROPIC_VERSION }); },
};

const geminiModel = z.object({
  name: z.string().startsWith("models/"), displayName: z.string().nullish(), description: z.string().nullish(),
  inputTokenLimit: z.number().nullish(), outputTokenLimit: z.number().nullish(), thinking: z.boolean().nullish(),
});
const geminiHeaders = (ctx: CatalogContext): Record<string, string> => (ctx.credential ? { "x-goog-api-key": ctx.credential } : {});
export const geminiCatalog: CatalogAdapter = {
  providerId: "gemini", auth: "required", tier: "official_api", sourceUrl: "https://generativelanguage.googleapis.com/v1beta/models",
  async listModels(ctx) {
    let token = "";
    let all: CatalogResult = { models: [], skipped: 0 };
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await get(ctx, `${ctx.baseUrl}/models?pageSize=1000${token}`, geminiHeaders(ctx));
      all = merge(all, collect(listOf(body, "models"), geminiModel, (m) => clean<DiscoveredModel>({
        providerModelId: m.name.slice("models/".length),
        name: m.displayName ?? undefined, description: m.description ?? undefined,
        contextWindow: positive(m.inputTokenLimit), maxOutputTokens: positive(m.outputTokenLimit),
        capabilities: known({ reasoning: yes(m.thinking) }),
      })));
      const next = listOf(body, "nextPageToken");
      if (typeof next !== "string" || !next) break;
      token = `&pageToken=${encodeURIComponent(next)}`;
    }
    return all;
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/models?pageSize=1`, geminiHeaders(ctx)); },
};

const deepseekModel = z.object({
  id: z.string().min(1), name: z.string().nullish(), context_window: z.number().nullish(), max_output_tokens: z.number().nullish(),
  input_modalities: z.array(z.string()).nullish(), output_modalities: z.array(z.string()).nullish(),
  effort: z.object({ supported_levels: z.array(z.string()) }).nullish(),
});
export const deepseekCatalog: CatalogAdapter = {
  providerId: "deepseek", auth: "required", tier: "official_api", sourceUrl: "https://api.deepseek.com/models",
  async listModels(ctx) {
    return collect(listOf(await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)), "data"), deepseekModel, (m) => clean<DiscoveredModel>({
      providerModelId: m.id, name: m.name ?? undefined,
      contextWindow: positive(m.context_window), maxOutputTokens: positive(m.max_output_tokens),
      inputModalities: m.input_modalities ?? undefined, outputModalities: m.output_modalities ?? undefined,
      capabilities: known({ ...fromModalities(m.input_modalities, m.output_modalities), ...(m.effort ? { reasoning: "supported" as const } : {}) }),
      ...(m.effort ? { apiFacts: { efforts: m.effort.supported_levels } } : {}),
    }));
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)); },
};

const groqModel = z.object({
  id: z.string().min(1), created: z.number().nullish(), active: z.boolean().nullish(),
  context_window: z.number().nullish(), max_completion_tokens: z.number().nullish(),
});
export const groqCatalog: CatalogAdapter = {
  providerId: "groq", auth: "required", tier: "official_api", sourceUrl: "https://api.groq.com/openai/v1/models",
  async listModels(ctx) {
    return collect(listOf(await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)), "data"), groqModel, (m) => clean<DiscoveredModel>({
      providerModelId: m.id, releasedAt: fromUnix(m.created),
      contextWindow: positive(m.context_window), maxOutputTokens: positive(m.max_completion_tokens),
      ...(m.active === false ? { lifecycle: "retired" as const } : m.active ? { lifecycle: "active" as const } : {}),
    }));
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)); },
};

const mistralModel = z.object({
  id: z.string().min(1), name: z.string().nullish(), description: z.string().nullish(), owned_by: z.string().nullish(),
  type: z.string().nullish(), max_context_length: z.number().nullish(), aliases: z.array(z.string()).nullish(),
  deprecation: z.string().nullish(), released_at: z.string().nullish(),
  capabilities: z.object({
    function_calling: z.boolean().nullish(), reasoning: z.boolean().nullish(), vision: z.boolean().nullish(),
    audio: z.boolean().nullish(), audio_speech: z.boolean().nullish(),
  }).nullish(),
});
export const mistralCatalog: CatalogAdapter = {
  providerId: "mistral", auth: "required", tier: "official_api", sourceUrl: "https://api.mistral.ai/v1/models",
  async listModels(ctx) {
    const r = collect(listOf(await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)), "data"), mistralModel, (m) => clean<DiscoveredModel>({
      providerModelId: m.id, name: m.name && m.name !== m.id ? m.name : undefined, description: m.description ?? undefined,
      // 32768 is the schema's default, so that exact value may be a placeholder.
      contextWindow: m.max_context_length === 32_768 ? undefined : positive(m.max_context_length),
      aliases: m.aliases ?? undefined, retiresAt: toDate(m.deprecation), releasedAt: toDate(m.released_at),
      ...(m.deprecation ? { lifecycle: "deprecated" as const } : {}),
      private: m.type === "fine-tuned" || (m.owned_by ?? "mistralai") !== "mistralai",
      capabilities: known({
        tools: yes(m.capabilities?.function_calling), reasoning: yes(m.capabilities?.reasoning), vision: yes(m.capabilities?.vision),
        audio_input: yes(m.capabilities?.audio), audio_output: yes(m.capabilities?.audio_speech),
      }),
    }));
    // The list repeats a model once per alias. Keep the entry whose id is not an alias of an earlier one.
    const seen = new Set<string>();
    r.models = r.models.filter((m) => {
      if (seen.has(m.providerModelId)) return false;
      for (const a of m.aliases ?? []) seen.add(a);
      return true;
    });
    return r;
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)); },
};

const xaiModel = z.object({
  id: z.string().min(1), created: z.number().nullish(), aliases: z.array(z.string()).nullish(), context_length: z.number().nullish(),
  prompt_text_token_price: z.number().nullish(), cached_prompt_text_token_price: z.number().nullish(), completion_text_token_price: z.number().nullish(),
  long_context_threshold: z.number().nullish(), prompt_text_token_price_long_context: z.number().nullish(),
  cached_prompt_text_token_price_long_context: z.number().nullish(), completion_text_token_price_long_context: z.number().nullish(),
  capabilities: z.object({ reasoning_effort: z.array(z.string()).nullish() }).nullish(),
});
const xaiLanguage = z.object({ id: z.string().min(1), input_modalities: z.array(z.string()).nullish(), output_modalities: z.array(z.string()).nullish() });
export const xaiCatalog: CatalogAdapter = {
  providerId: "xai", auth: "required", tier: "official_api", sourceUrl: "https://api.grok.com/v1/models",
  async listModels(ctx) {
    const [models, language] = await Promise.all([get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)), get(ctx, `${ctx.baseUrl}/language-models`, bearer(ctx))]);
    const extra = new Map<string, z.infer<typeof xaiLanguage>>();
    for (const raw of (listOf(language, "models") as unknown[] | undefined) ?? []) {
      const p = xaiLanguage.safeParse(raw);
      if (p.success) extra.set(p.data.id, p.data);
    }
    return collect(listOf(models, "data"), xaiModel, (m) => {
      const l = extra.get(m.id);
      const efforts = m.capabilities?.reasoning_effort;
      const long = m.long_context_threshold ? { minInputTokens: m.long_context_threshold } : null;
      const rows: [PriceComponent, number | null | undefined, number | null | undefined][] = [
        ["input", m.prompt_text_token_price, m.prompt_text_token_price_long_context],
        ["cache_read", m.cached_prompt_text_token_price, m.cached_prompt_text_token_price_long_context],
        ["output", m.completion_text_token_price, m.completion_text_token_price_long_context],
      ];
      const prices: DiscoveredPrice[] = rows.flatMap(([component, base, longer]) => [
        ...(typeof base === "number" ? [{ component, amountUsd: centsPer100MToPerMillion(base), unit: "per_1m_tokens" as const }] : []),
        ...(typeof longer === "number" && longer > 0 && long ? [{ component, amountUsd: centsPer100MToPerMillion(longer), unit: "per_1m_tokens" as const, conditions: long }] : []),
      ]);
      return clean<DiscoveredModel>({
        providerModelId: m.id, releasedAt: fromUnix(m.created), aliases: m.aliases ?? undefined, contextWindow: positive(m.context_length),
        inputModalities: l?.input_modalities ?? undefined, outputModalities: l?.output_modalities ?? undefined,
        capabilities: known({ ...fromModalities(l?.input_modalities, l?.output_modalities), ...(efforts?.length ? { reasoning: "supported" as const } : {}) }),
        ...(efforts?.length ? { apiFacts: { efforts } } : {}),
        prices,
      });
    });
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)); },
};

const togetherModel = z.object({
  id: z.string().min(1), name: z.string().min(1), displayName: z.string().nullish(), description: z.string().nullish(),
  inputModalities: z.array(z.string()).nullish(), outputModalities: z.array(z.string()).nullish(), features: z.array(z.string()).nullish(),
  contextLength: z.union([z.string(), z.number()]).nullish(), status: z.string().nullish(), createdAt: z.string().nullish(),
  pricing: z.object({ input: z.number().nullish(), output: z.number().nullish(), cachedInput: z.number().nullish() }).nullish(),
});
export const togetherCatalog: CatalogAdapter = {
  providerId: "together", auth: "required", tier: "official_api", sourceUrl: "https://api.together.ai/v2/supported-models",
  async listModels(ctx) {
    const root = ctx.baseUrl.replace(/\/v1$/, "");
    let after = "";
    let all: CatalogResult = { models: [], skipped: 0 };
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await get(ctx, `${root}/v2/supported-models?product=PRODUCT_SERVERLESS&limit=200${after}`, bearer(ctx));
      all = merge(all, collect(listOf(body, "data"), togetherModel, (m) => {
        if (m.status?.endsWith("HIDDEN")) return null;
        const modal = (v?: string[] | null) => v?.map((x) => x.replace(/^MODALITY_/, "").toLowerCase());
        const input = modal(m.inputModalities), output = modal(m.outputModalities);
        const has = (f: string) => (m.features ? yes(m.features.includes(f)) : ("unknown" as const));
        const price = (component: PriceComponent, v?: number | null): DiscoveredPrice[] =>
          typeof v === "number" ? [{ component, amountUsd: String(v), unit: "per_1m_tokens" }] : [];
        return clean<DiscoveredModel>({
          providerModelId: m.name, name: m.displayName ?? undefined, description: m.description ?? undefined,
          contextWindow: positive(Number(m.contextLength ?? 0)), releasedAt: toDate(m.createdAt),
          inputModalities: input, outputModalities: output,
          ...(m.status?.endsWith("DEPRECATED") ? { lifecycle: "deprecated" as const } : m.status ? { lifecycle: "active" as const } : {}),
          capabilities: known({
            ...fromModalities(input, output), tools: has("FEATURE_TOOL_CALLING"),
            structured_output: has("FEATURE_STRUCTURED_OUTPUT"), reasoning: has("FEATURE_REASONING"),
          }),
          prices: [...price("input", m.pricing?.input), ...price("output", m.pricing?.output), ...price("cache_read", m.pricing?.cachedInput)],
        });
      }));
      const next = listOf(body, "next_cursor");
      if (typeof next !== "string" || !next) break;
      after = `&after=${encodeURIComponent(next)}`;
    }
    return all;
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl.replace(/\/v1$/, "")}/v2/supported-models?limit=1`, bearer(ctx)); },
};

const fireworksModel = z.object({
  name: z.string().min(1), displayName: z.string().nullish(), description: z.string().nullish(), createTime: z.string().nullish(),
  contextLength: z.number().nullish(), supportsImageInput: z.boolean().nullish(), supportsTools: z.boolean().nullish(),
  deprecationDate: z.object({ year: z.number(), month: z.number(), day: z.number() }).nullish(),
  huggingFaceUrl: z.string().nullish(),
});
const fireworksUrl = (ctx: CatalogContext, size: number) =>
  `${ctx.baseUrl.replace(/\/inference\/v1$/, "")}/v1/accounts/fireworks/models?filter=${encodeURIComponent("supports_serverless=true")}&pageSize=${size}`;
export const fireworksCatalog: CatalogAdapter = {
  providerId: "fireworks", auth: "required", tier: "official_api", sourceUrl: "https://api.fireworks.ai/v1/accounts/fireworks/models",
  async listModels(ctx) {
    let token = "";
    let all: CatalogResult = { models: [], skipped: 0 };
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await get(ctx, fireworksUrl(ctx, 200) + token, bearer(ctx));
      all = merge(all, collect(listOf(body, "models"), fireworksModel, (m) => {
        const d = m.deprecationDate;
        return clean<DiscoveredModel>({
          providerModelId: m.name, name: m.displayName ?? undefined, description: m.description ?? undefined,
          contextWindow: positive(m.contextLength), releasedAt: toDate(m.createTime),
          ...(d && d.year ? { retiresAt: new Date(Date.UTC(d.year, d.month - 1, d.day)), lifecycle: "deprecated" as const } : {}),
          capabilities: known({ tools: yes(m.supportsTools), vision: yes(m.supportsImageInput) }),
        });
      }));
      const next = listOf(body, "nextPageToken");
      if (typeof next !== "string" || !next) break;
      token = `&pageToken=${encodeURIComponent(next)}`;
    }
    return all;
  },
  async testCredential(ctx) { await get(ctx, fireworksUrl(ctx, 1), bearer(ctx)); },
};

const cerebrasModel = z.object({
  id: z.string().min(1), name: z.string().nullish(), description: z.string().nullish(), created: z.number().nullish(),
  hugging_face_id: z.string().nullish(), deprecated: z.boolean().nullish(), preview: z.boolean().nullish(),
  pricing: z.object({ prompt: z.string().nullish(), completion: z.string().nullish() }).nullish(),
  capabilities: z.record(z.string(), z.boolean().nullish()).nullish(),
  limits: z.object({ max_context_length: z.number().nullish(), max_completion_tokens: z.number().nullish() }).nullish(),
});
export const cerebrasCatalog: CatalogAdapter = {
  providerId: "cerebras", auth: "none", tier: "official_api", sourceUrl: "https://api.cerebras.ai/public/v1/models",
  async listModels(ctx) {
    // The unit depends on the format parameter, so the default (USD per token) is requested explicitly by omission.
    return collect(listOf(await get(ctx, `${ctx.baseUrl.replace(/\/v1$/, "")}/public/v1/models`), "data"), cerebrasModel, (m) => {
      const c = m.capabilities ?? {};
      const price = (component: PriceComponent, v?: string | null): DiscoveredPrice[] =>
        v ? [{ component, amountUsd: perTokenToPerMillion(v), unit: "per_1m_tokens" }] : [];
      return clean<DiscoveredModel>({
        providerModelId: m.id, name: m.name ?? undefined, description: m.description ?? undefined, releasedAt: fromUnix(m.created),
        contextWindow: positive(m.limits?.max_context_length), maxOutputTokens: positive(m.limits?.max_completion_tokens),
        lifecycle: m.deprecated ? "deprecated" : m.preview ? "preview" : "active",
        capabilities: known({
          tools: yes(c["tools"]), streaming: yes(c["streaming"]), structured_output: yes(c["structured_outputs"]),
          reasoning: yes(c["reasoning"]), vision: yes(c["vision"]),
        }),
        prices: [...price("input", m.pricing?.prompt), ...price("output", m.pricing?.completion)],
      });
    });
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/models`, bearer(ctx)); },
};

const orPrice = z.string().nullish();
const orOverride = z.object({
  min_prompt_tokens: z.number().optional(), utc_start: z.number().optional(), utc_end: z.number().optional(),
  prompt: orPrice, completion: orPrice, input_cache_read: orPrice, input_cache_write: orPrice,
}).catchall(z.unknown());
const openrouterModel = z.object({
  id: z.string().min(1), name: z.string().nullish(), description: z.string().nullish(), created: z.number().nullish(),
  is_open_weight: z.boolean().nullish(), context_length: z.number().nullish(), expiration_date: z.string().nullish(),
  architecture: z.object({ input_modalities: z.array(z.string()).nullish(), output_modalities: z.array(z.string()).nullish() }).nullish(),
  top_provider: z.object({ max_completion_tokens: z.number().nullish() }).nullish(),
  supported_parameters: z.array(z.string()).nullish(),
  reasoning: z.object({ supported_efforts: z.array(z.string()).nullish() }).nullish(),
  pricing: z.object({
    prompt: orPrice, completion: orPrice, input_cache_read: orPrice, input_cache_write: orPrice, request: orPrice, image: orPrice,
    overrides: z.array(orOverride).nullish(),
  }).nullish(),
});
const OVERRIDE_KEYS = new Set([
  "min_prompt_tokens", "utc_start", "utc_end", "prompt", "completion", "input_cache_read", "input_cache_write", "input_cache_write_1h",
  "audio", "audio_output", "input_audio_cache", "internal_reasoning", "image", "image_token", "image_output", "web_search", "request",
]);
const hhmm = (n: number) => { const s = String(n).padStart(4, "0"); return `${s.slice(0, 2)}:${s.slice(2)}`; };
const TOKEN_FIELDS = [["prompt", "input"], ["completion", "output"], ["input_cache_read", "cache_read"], ["input_cache_write", "cache_write"]] as const;

function openrouterPrices(p: NonNullable<z.infer<typeof openrouterModel>["pricing"]>, free: boolean): DiscoveredPrice[] {
  const amount = (v: string): string | null => (v.startsWith("-") ? null : perTokenToPerMillion(v));
  const rows: DiscoveredPrice[] = [];
  // Models billed by image, second or request also report 0 per token. Only a free listing or a text model is really free.
  const billedOtherwise = Number(p.prompt) === 0 && Number(p.completion) === 0 && !free;
  for (const [field, component] of TOKEN_FIELDS) {
    const v = p[field];
    if (v && !billedOtherwise) rows.push({ component, amountUsd: amount(v), unit: "per_1m_tokens" });
  }
  if (p.request && Number(p.request) > 0) rows.push({ component: "request", amountUsd: p.request, unit: "per_request" });
  if (p.image && Number(p.image) > 0) rows.push({ component: "image", amountUsd: p.image, unit: "per_image" });
  for (const o of p.overrides ?? []) {
    // A condition this version does not understand must not be shown as an ordinary price.
    if (Object.keys(o).some((k) => !OVERRIDE_KEYS.has(k))) continue;
    const conditions = clean({
      minInputTokens: o.min_prompt_tokens,
      utcStart: o.utc_start === undefined ? undefined : hhmm(o.utc_start),
      utcEnd: o.utc_end === undefined ? undefined : hhmm(o.utc_end),
    });
    if (!Object.keys(conditions).length) continue;
    for (const [field, component] of TOKEN_FIELDS) {
      const v = o[field];
      if (v) rows.push({ component, amountUsd: amount(v), unit: "per_1m_tokens", conditions });
    }
  }
  return rows;
}
export const openrouterCatalog: CatalogAdapter = {
  providerId: "openrouter", auth: "optional", tier: "official_api", sourceUrl: "https://openrouter.ai/api/v1/models",
  async listModels(ctx) {
    const body = await get(ctx, `${ctx.baseUrl}/models?output_modalities=all&sort=most-popular`);
    let rank = 0;
    return collect(listOf(body, "data"), openrouterModel, (m) => {
      rank++;
      const params = m.supported_parameters;
      const input = m.architecture?.input_modalities, output = m.architecture?.output_modalities;
      const efforts = m.reasoning?.supported_efforts;
      return clean<DiscoveredModel>({
        providerModelId: m.id, name: m.name ?? undefined, description: m.description ?? undefined, releasedAt: fromUnix(m.created),
        contextWindow: positive(m.context_length), maxOutputTokens: positive(m.top_provider?.max_completion_tokens),
        inputModalities: input ?? undefined, outputModalities: output ?? undefined,
        retiresAt: toDate(m.expiration_date), lifecycle: m.expiration_date ? "deprecated" : "active",
        popularityRank: rank,
        capabilities: known({
          ...fromModalities(input, output),
          tools: params ? yes(params.includes("tools")) : "unknown",
          structured_output: params ? yes(params.includes("structured_outputs")) : "unknown",
          reasoning: params ? yes(params.includes("reasoning")) : "unknown",
          open_weights: yes(m.is_open_weight),
        }),
        ...(efforts?.length ? { apiFacts: { efforts } } : {}),
        prices: m.pricing ? openrouterPrices(m.pricing, m.id.endsWith(":free") || (output?.length === 1 && output[0] === "text" && !Number(m.pricing.request ?? 0))) : [],
      });
    });
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/key`, bearer(ctx)); },
};

const ollamaTag = z.object({ model: z.string().min(1), modified_at: z.string().nullish() });
const ollamaShow = z.object({
  capabilities: z.array(z.string()).nullish(), serving_context_length: z.number().nullish(), parameters: z.string().nullish(),
  model_info: z.record(z.string(), z.unknown()).nullish(),
  thinking: z.object({ values: z.array(z.union([z.string(), z.boolean()])).nullish() }).nullish(),
});
export const ollamaCatalog: CatalogAdapter = {
  providerId: "ollama", auth: "optional", tier: "local_runtime", sourceUrl: "http://localhost:11434/api/show",
  async listModels(ctx) {
    const tags = collect(listOf(await get(ctx, `${ctx.baseUrl}/api/tags`, bearer(ctx)), "models"), ollamaTag, (m) => ({ providerModelId: m.model }));
    const models: DiscoveredModel[] = [];
    let skipped = tags.skipped;
    for (const { providerModelId } of tags.models) {
      const res = await ctx.fetch(`${ctx.baseUrl}/api/show`, {
        method: "POST", headers: { "content-type": "application/json", ...bearer(ctx) }, body: JSON.stringify({ model: providerModelId }),
      });
      const parsed = ollamaShow.safeParse(res.json);
      if (res.status !== 200 || !parsed.success) { skipped++; models.push({ providerModelId }); continue; }
      const s = parsed.data;
      const arch = s.model_info?.["general.architecture"];
      const trained = typeof arch === "string" ? s.model_info?.[`${arch}.context_length`] : undefined;
      const caps = s.capabilities;
      const levels = s.thinking?.values?.filter((v) => typeof v === "string");
      models.push(clean<DiscoveredModel>({
        providerModelId, name: providerModelId.replace(/:latest$/, ""), lifecycle: "active",
        contextWindow: typeof trained === "number" ? positive(trained) : undefined,
        servingContextLength: positive(s.serving_context_length),
        inputModalities: caps ? ["text", ...(caps.includes("vision") ? ["image"] : [])] : undefined,
        outputModalities: caps ? (caps.includes("embedding") ? ["embeddings"] : ["text"]) : undefined,
        capabilities: caps ? {
          tools: yes(caps.includes("tools")), reasoning: yes(caps.includes("thinking")), vision: yes(caps.includes("vision")),
          structured_output: yes(caps.includes("completion")), streaming: yes(caps.includes("completion")), open_weights: "supported",
        } : undefined,
        ...(levels?.length ? { apiFacts: { efforts: levels } } : {}),
      }));
    }
    return { models, skipped };
  },
  async testCredential(ctx) { await get(ctx, `${ctx.baseUrl}/api/tags`, bearer(ctx)); },
};
