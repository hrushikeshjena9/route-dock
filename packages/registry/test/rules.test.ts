import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decideField, massRemoval, priceKey, readReviewed, suspiciousPrice, toIncoming } from "../src";
import type { FieldProvenance } from "../src";

const from = (source: FieldProvenance["source"], pinned = false): FieldProvenance => ({ source, sourceUrl: null, verifiedAt: "2026-12-01T00:00:00Z", pinned });
describe("which value wins", () => {
  it("a more trusted source replaces a less trusted one, never the reverse", () => {
    expect(decideField("name", "a", from("aggregator"), "b", "official_api")).toEqual({ do: "set" });
    expect(decideField("name", "a", from("official_api"), "b", "aggregator")).toEqual({ do: "keep" });
  });
  it("disagreement about limits is queued for review", () => {
    expect(decideField("contextWindow", 100, from("official_api"), 200, "aggregator").do).toBe("review");
    expect(decideField("contextWindow", 200, from("official_api"), 100, "official_api").do).toBe("review");
    expect(decideField("contextWindow", 100, from("official_api"), 200, "official_api").do).toBe("set");
  });
  it("manual overrides stay", () => {
    expect(decideField("name", "a", from("aggregator", true), "b", "official_api").do).toBe("keep");
    expect(decideField("contextWindow", 1, from("aggregator", true), 2, "official_api").do).toBe("review");
  });
  it("the same value only refreshes the date", () => expect(decideField("name", "a", from("official_api"), "a", "official_api").do).toBe("refresh"));
});
describe("suspicious changes", () => {
  it.each([["1", "1.5", false], ["1", "1.6", true], ["1", "0.5", false], ["1", "0.49", true], ["1", "0", true], ["0", "1", true], [null, "1", false]] as const)("%s to %s", (a, b, bad) => expect(suspiciousPrice(a, b) !== null).toBe(bad));
  it("holds a run that removes many models", () => { expect(massRemoval(100, 21)).toBe(true); expect(massRemoval(100, 20)).toBe(false); expect(massRemoval(6, 3)).toBe(false); });
  it("treats conditions as the same whatever their order", () => {
    expect(priceKey({ component: "input", unit: "per_1m_tokens", conditions: { utcStart: "1", utcEnd: "2" } })).toBe(priceKey({ component: "input", unit: "per_1m_tokens", conditions: { utcEnd: "2", utcStart: "1" } }));
  });
});
describe("reviewed files", () => {
  const dir = join(import.meta.dirname, "../../../catalog/providers");
  it("are valid, and every statement has an https source", () => {
    const files = readReviewed(dir);
    expect(files).toHaveLength(readdirSync(dir).length);
    for (const m of files.flatMap(toIncoming)) for (const s of Object.values(m.sources ?? {})) expect(s.url).toMatch(/^https:/);
  });
  it.each([
    ["no source", "provider: openai\nmodels:\n  - id: a\n    fields: { context_window: { value: 5, verified_at: 2026-01-01 } }"],
    ["a future date", "provider: openai\nmodels:\n  - id: a\n    fields: { context_window: { value: 5, source: \"https://a.b\", verified_at: 2999-01-01 } }"],
    ["an unknown field", "provider: openai\nmodels:\n  - id: a\n    price: 3"],
  ])("refuse %s", (_n, yaml) => {
    const d = mkdtempSync(join(tmpdir(), "md-"));
    writeFileSync(join(d, "openai.yaml"), yaml);
    expect(() => readReviewed(d)).toThrow();
  });
});
