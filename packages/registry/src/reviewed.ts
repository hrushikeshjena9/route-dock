import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { CAPABILITIES, PRICE_COMPONENTS, PRICE_UNITS, PROVIDER_IDS, SUPPORT } from "@routedock/contracts";
import type { IncomingModel } from "./sync";

const day = z.preprocess((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v), z.iso.date()).refine((d) => new Date(d) <= new Date(), "verified_at is in the future");
const source = z.url({ protocol: /^https$/ });
const stated = <T extends z.ZodType>(value: T) => z.strictObject({ value, source, verified_at: day });
const amount = z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d+)?$/)]).transform(String);

export const reviewedFileSchema = z.strictObject({
  provider: z.enum(PROVIDER_IDS),
  /** Facts the provider documents for its whole text API. */
  text_models: z.strictObject({ capabilities: z.partialRecord(z.enum(CAPABILITIES), stated(z.enum(SUPPORT))) }).optional(),
  models: z.array(z.strictObject({
    id: z.string().min(1),
    fields: z.strictObject({
      name: stated(z.string()).optional(), context_window: stated(z.number().int().positive()).optional(),
      max_output_tokens: stated(z.number().int().positive()).optional(),
    }).optional(),
    capabilities: z.partialRecord(z.enum(CAPABILITIES), stated(z.enum(SUPPORT))).optional(),
    aliases: z.array(z.string()).optional(),
    pricing: z.strictObject({
      source, verified_at: day,
      rows: z.array(z.strictObject({
        component: z.enum(PRICE_COMPONENTS), usd: amount, unit: z.enum(PRICE_UNITS).default("per_1m_tokens"),
        when: z.strictObject({
          min_input_tokens: z.number().int().positive().optional(), utc_days: z.array(z.number().int().min(0).max(6)).optional(),
          utc_start: z.string().regex(/^\d\d:\d\d$/).optional(), utc_end: z.string().regex(/^\d\d:\d\d$/).optional(),
        }).optional(),
      })).min(1),
    }).optional(),
  })).default([]),
});
export type ReviewedFile = z.infer<typeof reviewedFileSchema>;

export function readReviewed(dir: string): ReviewedFile[] {
  return readdirSync(dir).filter((f) => f.endsWith(".yaml")).sort().map((f) => {
    const parsed = reviewedFileSchema.safeParse(parse(readFileSync(join(dir, f), "utf8")));
    if (!parsed.success) throw new Error(`${f}: ${z.prettifyError(parsed.error)}`);
    if (`${parsed.data.provider}.yaml` !== f) throw new Error(`${f}: the file name must match the provider`);
    return parsed.data;
  });
}

export function toIncoming(file: ReviewedFile): IncomingModel[] {
  return file.models.map((m) => {
    const sources: NonNullable<IncomingModel["sources"]> = {};
    const note = (field: string, s: { source: string; verified_at: string }) => { sources[field] = { url: s.source, verifiedAt: new Date(s.verified_at) }; };
    const out: IncomingModel = { providerModelId: m.id, sources };
    if (m.fields?.name) { out.name = m.fields.name.value; note("name", m.fields.name); }
    if (m.fields?.context_window) { out.contextWindow = m.fields.context_window.value; note("contextWindow", m.fields.context_window); }
    if (m.fields?.max_output_tokens) { out.maxOutputTokens = m.fields.max_output_tokens.value; note("maxOutputTokens", m.fields.max_output_tokens); }
    if (m.aliases) out.aliases = m.aliases;
    if (m.capabilities) {
      out.capabilities = {};
      for (const [k, v] of Object.entries(m.capabilities)) { out.capabilities[k as "tools"] = v.value; note(`capabilities.${k}`, v); }
    }
    if (m.pricing) {
      note("price", m.pricing);
      out.prices = m.pricing.rows.map((r) => ({
        component: r.component, amountUsd: r.usd, unit: r.unit,
        ...(r.when ? { conditions: {
          ...(r.when.min_input_tokens ? { minInputTokens: r.when.min_input_tokens } : {}), ...(r.when.utc_days ? { utcDays: r.when.utc_days } : {}),
          ...(r.when.utc_start ? { utcStart: r.when.utc_start } : {}), ...(r.when.utc_end ? { utcEnd: r.when.utc_end } : {}),
        } } : {}),
      }));
    }
    return out;
  });
}
