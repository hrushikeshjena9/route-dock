import type { ModelSummaryDto, PriceConditions, PriceDto, PriceUnit, SourceTier } from "@routedock/contracts";

/** Keeps small prices exact: 0.0375 must not become 0.04. */
export function money(value: string | number): string {
  const n = Number(value);
  if (n === 0) return "$0";
  if (Math.abs(n) >= 1) return `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 4 })}`;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumSignificantDigits: 4, maximumFractionDigits: 10, roundingPriority: "morePrecision" })}`;
}
/** For totals, where a fraction of a cent is noise. */
export const cost = (value: string | number) => { const n = Number(value); return n > 0 && n < 0.01 ? "< $0.01" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; };
export function tokens(n: number | null): string | null {
  if (n === null) return null;
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(2))}M`;
  if (n >= 1000) return `${Number((n / 1000).toFixed(n < 10_000 ? 1 : 0))}K`;
  return String(n);
}
export const count = (n: number) => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const ms = (n: number | null) => (n === null ? "Unknown" : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(n < 10_000 ? 2 : 1)} s`);

export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "Never";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 45) return "just now";
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [[60, "minute"], [3600, "hour"], [86_400, "day"], [2_592_000, "month"], [31_536_000, "year"]];
  const [size, unit] = steps.findLast(([n]) => s >= n * 0.95) ?? [60, "minute"];
  return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-Math.max(1, Math.round(s / size)), unit);
}
export const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null);
export const time = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const SOURCE_LABELS: Record<SourceTier, string> = { official_api: "The provider's own API", official_docs: "The provider's documentation, checked by a person", local_runtime: "Your Ollama server", aggregator: "Community catalog, not confirmed by the provider" };
export const isVerified = (t: SourceTier) => t !== "aggregator";

export const COMPONENT_LABELS: Record<PriceDto["component"], string> = { input: "Input", output: "Output", cache_read: "Cached input", cache_write: "Cache write", reasoning: "Reasoning", image: "Image", audio_input: "Audio input", audio_output: "Audio output", request: "Request" };
const ORDER = Object.keys(COMPONENT_LABELS);
export const sortPrices = (rows: PriceDto[]) => rows.toSorted((a, b) => ORDER.indexOf(a.component) - ORDER.indexOf(b.component));
export const UNIT_LABELS: Record<PriceUnit, string> = { per_1m_tokens: "per 1M tokens", per_image: "per image", per_request: "per request" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function conditionText(c: PriceConditions | null): string | null {
  if (!c) return null;
  const parts = [
    c.minInputTokens ? `prompts from ${tokens(c.minInputTokens)} tokens` : null, c.serviceTier ? `${c.serviceTier} tier` : null,
    c.utcDays ? c.utcDays.map((d) => DAYS[d % 7]).join(", ") : null, c.utcStart && c.utcEnd ? `${c.utcStart} to ${c.utcEnd} UTC` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}
/** Words for a price that has no number. Unknown is never shown as free. */
export const priceText = (m: Pick<ModelSummaryDto, "local" | "priceVariable">, value: string | null) => (value !== null ? money(value) : m.local ? "Local" : m.priceVariable ? "Varies" : "Unknown");
/** Model IDs from an address. Anything else in there is left out. */
export const idsIn = (list: string) => [...new Set(list.split(","))].filter((x) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x));
