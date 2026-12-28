import type { PriceComponent, PriceConditions, PriceUnit } from "@routedock/contracts";
import type { Usage } from "./canonical";

/** Fixed-point money: integer units of 1e-10 USD, so prices never pass through a float. */
const SCALE = 10;
const ONE = 10n ** BigInt(SCALE);

export function parseDecimal(input: string | number): bigint {
  let s = String(input).trim();
  const exp = /^(-?)(\d*)\.?(\d*)[eE]([+-]?\d+)$/.exec(s);
  if (exp) {
    const [, sign = "", int = "", frac = "", e = "0"] = exp;
    const digits = int + frac;
    const point = int.length + Number(e);
    s = sign + (point <= 0 ? `0.${"0".repeat(-point)}${digits}` : `${digits.padEnd(point, "0").slice(0, point)}.${digits.slice(point)}`);
  }
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) throw new Error(`Not a decimal number: ${String(input).slice(0, 40)}`);
  const frac = (m[3] ?? "").padEnd(SCALE + 1, "0");
  let v = BigInt(m[2] || "0") * ONE + BigInt(frac.slice(0, SCALE));
  if (frac.charCodeAt(SCALE) >= 53) v += 1n;
  return m[1] ? -v : v;
}

export function formatDecimal(v: bigint): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const frac = (abs % ONE).toString().padStart(SCALE, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${abs / ONE}${frac ? `.${frac}` : ""}`;
}

/** Shifts the decimal point of the original text, so tiny per-token prices keep every digit. */
export function shiftDecimal(input: string | number, places: number): string {
  const raw = String(input).trim();
  const m = /^(-?)(\d*)\.?(\d*)(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!m || (!m[2] && !m[3])) throw new Error(`Not a decimal number: ${raw.slice(0, 40)}`);
  return formatDecimal(parseDecimal(`${m[1]}${m[2] || "0"}.${m[3] || "0"}e${Number(m[4] ?? 0) + places}`));
}
export const perTokenToPerMillion = (perToken: string | number) => shiftDecimal(perToken, 6);
/** xAI quotes integer US cents per 100 million tokens. */
export const centsPer100MToPerMillion = (cents: number) => shiftDecimal(cents, -4);

export interface PriceRow {
  component: PriceComponent;
  /** Null means the provider describes the price as variable. */
  amountUsd: string | null;
  unit: PriceUnit;
  conditions: PriceConditions | null;
}

function matches(c: PriceConditions | null, inputTokens: number, at: Date): boolean {
  if (!c) return true;
  if (c.serviceTier) return false;
  if (c.minInputTokens !== undefined && inputTokens < c.minInputTokens) return false;
  let day = at.getUTCDay();
  if (c.utcStart && c.utcEnd) {
    const now = at.toISOString().slice(11, 16);
    const inside = c.utcStart <= c.utcEnd ? now >= c.utcStart && now < c.utcEnd : now >= c.utcStart || now < c.utcEnd;
    if (!inside) return false;
    // The hours after midnight belong to the window that opened the day before.
    if (c.utcStart > c.utcEnd && now < c.utcEnd) day = (day + 6) % 7;
  }
  return !c.utcDays || c.utcDays.includes(day);
}
const specificity = (c: PriceConditions | null) =>
  c ? (c.minInputTokens ?? 0) + (c.utcStart ? 1 : 0) + (c.utcDays ? 1 : 0) : -1;

export function priceAt(rows: PriceRow[], component: PriceComponent, inputTokens: number, at: Date): PriceRow | null {
  return rows
    .filter((r) => r.component === component && matches(r.conditions, inputTokens, at))
    .sort((a, b) => specificity(b.conditions) - specificity(a.conditions))[0] ?? null;
}

export interface CostEstimate { usd: string | null; missing: PriceComponent[] }

/** Returns null when a price that is needed is unknown. It never substitutes a guess. */
export function estimateCost(rows: PriceRow[], usage: Usage, at = new Date()): CostEstimate {
  if (usage.inputTokens === null || usage.outputTokens === null) return { usd: null, missing: [] };
  const cached = usage.cachedInputTokens ?? 0;
  const written = usage.cacheWriteTokens ?? 0;
  const lines: [PriceComponent, number, PriceComponent?][] = [
    ["input", Math.max(0, usage.inputTokens - cached - written)],
    ["cache_read", cached],
    ["cache_write", written],
    ["output", usage.outputTokens],
    ["request", 1],
  ];
  let total = 0n;
  const missing: PriceComponent[] = [];
  for (const [component, quantity] of lines) {
    if (!quantity) continue;
    const row = priceAt(rows, component, usage.inputTokens, at);
    if (component === "request") {
      if (row?.amountUsd) total += parseDecimal(row.amountUsd);
      else if (row) missing.push(component);
      continue;
    }
    if (!row || row.amountUsd === null) { missing.push(component); continue; }
    total += (parseDecimal(row.amountUsd) * BigInt(quantity) + 500_000n) / 1_000_000n;
  }
  return missing.length ? { usd: null, missing } : { usd: formatDecimal(total), missing };
}

/** Three parts input to one part output, used only for sorting. */
export function blendedPrice(input: string | null, output: string | null): number | null {
  return input === null || output === null ? null : (3 * Number(input) + Number(output)) / 4;
}
