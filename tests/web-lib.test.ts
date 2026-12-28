import { afterEach, describe, expect, it, vi } from "vitest";
import type { PriceDto } from "@routedock/contracts";
import { bestIndexes, estimateCost } from "../apps/web/src/lib/cost";
import { ago, conditionText, cost, idsIn, money, ms, priceText, sortPrices, tokens } from "../apps/web/src/lib/format";
import { readEvents, runModel } from "../apps/web/src/lib/chat";
import type { RunState } from "../apps/web/src/lib/chat";

const price = (component: PriceDto["component"], amountUsd: string | null, conditions: PriceDto["conditions"] = null, more: Partial<PriceDto> = {}) =>
  ({ component, amountUsd, unit: "per_1m_tokens", conditions, effectiveTo: null, ...more }) as PriceDto;

describe("addresses", () => {
  it("keeps real model IDs once and leaves out anything else", () => {
    const id = "01a2b710-e8fe-762a-a8f3-d98c74189b2f";
    expect(idsIn(`x,${id},,${id},nope`)).toEqual([id]);
    expect(idsIn("")).toEqual([]);
  });
});

describe("cost estimate", () => {
  it("multiplies tokens by the price for a million", () => {
    expect(estimateCost([price("input", "2"), price("output", "10")], 1_000_000, 500_000)).toEqual({ min: 7, max: 7, dependsOnTime: false });
  });
  it("is unknown, not cheaper, when a needed price is missing", () => {
    expect(estimateCost([price("input", "2")], 1000, 1)).toBeNull();
    expect(estimateCost([price("input", null), price("output", "1")], 1000, 1)).toBeNull();
    expect(estimateCost([], 1, 0)).toBeNull();
  });
  it("needs only the prices that are used", () => {
    expect(estimateCost([price("input", "2")], 1_000_000, 0)?.max).toBe(2);
  });
  it("applies the long-prompt price from its threshold on", () => {
    const rows = [price("input", "2"), price("input", "4", { minInputTokens: 200_000 }), price("output", "10")];
    expect(estimateCost(rows, 199_999, 0)?.max).toBeCloseTo(0.399998);
    expect(estimateCost(rows, 200_000, 0)?.max).toBeCloseTo(0.8);
  });
  it("gives a range when the price depends on the hour", () => {
    expect(estimateCost([price("input", "0.3"), price("input", "0.15", { utcStart: "16:00", utcEnd: "00:00" })], 1_000_000, 0)).toEqual({ min: 0.15, max: 0.3, dependsOnTime: true });
  });
  it("ignores past prices and other service tiers", () => {
    expect(estimateCost([price("input", "9", null, { effectiveTo: "2026-01-01T00:00:00Z" }), price("input", "1", { serviceTier: "batch" }), price("input", "2")], 1_000_000, 0)?.max).toBe(2);
  });
});

describe("best value", () => {
  it("marks the lowest or highest, with ties", () => {
    expect(bestIndexes([3, 1, null, 1], "low")).toEqual([1, 3]);
    expect(bestIndexes([3, 1, null], "high")).toEqual([0]);
  });
  it("marks nothing when that would claim too much", () => {
    expect(bestIndexes([null, 1], "low")).toEqual([]);
    expect(bestIndexes([2, 2], "low")).toEqual([]);
    expect(bestIndexes([1, 2], "low", [false, true])).toEqual([]);
  });
});

describe("numbers in words", () => {
  it("keeps small prices exact", () => {
    expect([0, "2", "2.5", "0.0375", "0.00000042", "1234.5"].map(money)).toEqual(["$0", "$2", "$2.50", "$0.0375", "$0.00000042", "$1,234.50"]);
  });
  it("does not round a small cost to nothing", () => {
    expect([0, 0.004, 1.239].map(cost)).toEqual(["$0.00", "< $0.01", "$1.24"]);
  });
  it("never shows an unknown price as free", () => {
    expect(priceText({ local: false, priceVariable: false }, null)).toBe("Unknown");
    expect(priceText({ local: false, priceVariable: true }, null)).toBe("Varies");
    expect(priceText({ local: true, priceVariable: false }, null)).toBe("Local");
    expect(priceText({ local: false, priceVariable: false }, "0")).toBe("$0");
  });
  it("shortens token counts, times and dates", () => {
    expect([null, 512, 8192, 128_000, 1_048_576].map(tokens)).toEqual([null, "512", "8.2K", "128K", "1.05M"]);
    expect([null, 12, 1500, 12_345].map(ms)).toEqual(["Unknown", "12 ms", "1.50 s", "12.3 s"]);
    const now = Date.parse("2026-12-27T12:00:00Z");
    expect([null, "2026-12-27T11:59:50Z", "2026-12-27T11:00:00Z", "2026-12-25T12:00:00Z"].map((d) => ago(d, now))).toEqual(["Never", "just now", "1 hour ago", "2 days ago"]);
  });
  it("puts input and output first and explains conditions", () => {
    expect(sortPrices([price("cache_read", "1"), price("output", "1"), price("input", "1")]).map((p) => p.component)).toEqual(["input", "output", "cache_read"]);
    expect(conditionText({ minInputTokens: 200_000 })).toBe("prompts from 200K tokens");
    expect(conditionText({ utcStart: "16:00", utcEnd: "00:00" })).toBe("16:00 to 00:00 UTC");
    expect(conditionText(null)).toBeNull();
  });
});

describe("playground stream", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const stream = (text: string, size = 7) => {
    const bytes = new TextEncoder().encode(text);
    return new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size)); c.close(); } });
  };
  const run = async (text: string, status = 200) => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(status === 200 ? stream(text) : text, { status, headers: { "content-type": status === 200 ? "text/event-stream" : "application/json" } })));
    let last: RunState | undefined;
    await runModel({}, new AbortController().signal, (r) => { last = r; });
    return last;
  };
  const delta = (d: object) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`;

  it("reads events split at any byte, including inside a character", async () => {
    const got = [];
    for await (const e of readEvents(stream('event: start\ndata: {"a":"é🌍"}\n\n: ping\n\ndata: [DONE]\n\n', 1))) got.push(e);
    expect(got).toEqual([{ event: "start", data: '{"a":"é🌍"}' }, { event: "message", data: "[DONE]" }]);
  });
  it("collects text and reasoning apart, and keeps the state for the next turn", async () => {
    const r = await run(delta({ reasoning_content: "Hmm" }) + delta({ content: "Hé" }) + delta({ content: "llo" }) + delta({ routedock: { provider_state: "sealed" } }) + "data: [DONE]\n\n");
    expect(r).toMatchObject({ phase: "done", text: "Héllo", reasoning: "Hmm", providerState: "sealed" });
  });
  it("calls an answer that just stops incomplete, not done", async () => {
    expect(await run(delta({ content: "Half an ans" }))).toMatchObject({ phase: "error", text: "Half an ans", error: "The answer stopped before it was complete." });
  });
  it("reports an error in the middle and keeps the text so far", async () => {
    expect(await run(delta({ content: "Hi" }) + 'data: {"error":{"message":"Overloaded"}}\n\n')).toMatchObject({ phase: "error", text: "Hi", error: "Overloaded" });
  });
});
