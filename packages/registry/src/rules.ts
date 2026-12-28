import type { SourceTier } from "@routedock/contracts";
import { SOURCE_TIERS } from "@routedock/contracts";
import type { DiscoveredPrice } from "@routedock/providers";

export interface FieldProvenance { source: SourceTier; sourceUrl: string | null; verifiedAt: string; pinned?: boolean }

/** Lower is more trusted. */
export const trust = (t: SourceTier) => SOURCE_TIERS.indexOf(t);

export type Decision = { do: "set" } | { do: "refresh" } | { do: "keep" } | { do: "review"; reason: string };

const COMPARED = new Set(["contextWindow", "maxOutputTokens"]);

/** Decides what happens when a source states a value for one field. */
export function decideField(field: string, current: unknown, provenance: FieldProvenance | undefined, incoming: unknown, tier: SourceTier): Decision {
  const same = JSON.stringify(current) === JSON.stringify(incoming);
  if (!provenance || current === null || current === undefined) return { do: "set" };
  if (provenance.pinned) return same ? { do: "keep" } : COMPARED.has(field) ? { do: "review", reason: "The source now disagrees with a manual override" } : { do: "keep" };
  if (trust(tier) > trust(provenance.source)) {
    return !same && COMPARED.has(field) ? { do: "review", reason: "Two sources disagree" } : { do: "keep" };
  }
  if (same) return { do: "refresh" };
  if (field === "contextWindow" && trust(tier) === trust(provenance.source) && Number(incoming) < Number(current)) {
    return { do: "review", reason: "The context window became smaller" };
  }
  return { do: "set" };
}

/** A change that deserves a second look before users see it. */
export function suspiciousPrice(before: string | null, after: string | null): string | null {
  if (before === null || after === null) return null;
  const a = Number(before), b = Number(after);
  if (a === b) return null;
  if (a === 0 || b === 0) return "The price moved to or from zero";
  return Math.abs(b - a) / a > 0.5 ? "The price changed by more than 50%" : null;
}

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sortKeys(x)])) : v;
export const priceKey = (p: Pick<DiscoveredPrice, "component" | "unit"> & { conditions?: unknown }) =>
  `${p.component}|${p.unit}|${p.conditions ? JSON.stringify(sortKeys(p.conditions)) : ""}`;

/** Too many models disappearing at once usually means the source is broken. */
export function massRemoval(active: number, missing: number): boolean {
  return missing > 5 && missing / Math.max(1, active) > 0.2;
}
