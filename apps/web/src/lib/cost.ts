import type { PriceDto } from "@routedock/contracts";

export interface CostRange { min: number; max: number; dependsOnTime: boolean }

/**
 * Cost of one request in US dollars. Prices that depend on the prompt's length are applied; prices that depend on
 * the hour give a range. Null when a needed price is unknown, because a partial sum would look cheaper than it is.
 */
export function estimateCost(prices: PriceDto[], inputTokens: number, outputTokens: number): CostRange | null {
  const pick = (component: "input" | "output"): { min: number; max: number } | null => {
    const rows = prices.filter((p) => p.component === component && p.unit === "per_1m_tokens" && !p.effectiveTo && !p.conditions?.serviceTier && (p.conditions?.minInputTokens ?? 0) <= inputTokens);
    const tier = Math.max(-1, ...rows.map((p) => p.conditions?.minInputTokens ?? 0));
    const values = rows.filter((p) => (p.conditions?.minInputTokens ?? 0) === tier).map((p) => p.amountUsd);
    if (!values.length || values.includes(null)) return null;
    const n = values.map(Number);
    return { min: Math.min(...n), max: Math.max(...n) };
  };
  const input = inputTokens ? pick("input") : { min: 0, max: 0 }, output = outputTokens ? pick("output") : { min: 0, max: 0 };
  if (!input || !output) return null;
  const sum = (k: "min" | "max") => (input[k] * inputTokens + output[k] * outputTokens) / 1_000_000;
  return { min: sum("min"), max: sum("max"), dependsOnTime: sum("min") !== sum("max") };
}
/** Marks the best of the known values, and nothing when fewer than two are known or a condition could change the order. */
export function bestIndexes(values: (number | null)[], better: "low" | "high", conditional: boolean[] = []): number[] {
  const known = values.filter((v) => v !== null);
  if (known.length < 2 || conditional.some(Boolean)) return [];
  const best = better === "low" ? Math.min(...known) : Math.max(...known);
  if (known.every((v) => v === best)) return [];
  return values.flatMap((v, i) => (v === best ? [i] : []));
}
