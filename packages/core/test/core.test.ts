import { describe, expect, it } from "vitest";
import {
  applyLayout, blendedPrice, centsPer100MToPerMillion, emptyUsage, estimateCost, formatDecimal, GatewayError, LayoutBuilder, parseChatRequest, parseDecimal, perTokenToPerMillion, priceAt, readSse,
} from "../src";
import type { PriceRow } from "../src";

const row = (component: PriceRow["component"], amountUsd: string | null, conditions: PriceRow["conditions"] = null): PriceRow => ({ component, amountUsd, unit: component === "request" ? "per_request" : "per_1m_tokens", conditions });

describe("prices", () => {
  it.each([["0.000003", "3"], ["3e-7", "0.3"], ["0.00000015", "0.15"], ["0", "0"], ["0.0000000375", "0.0375"], [2.5e-6, "2.5"]])("per token %s is %s per million", (a, b) => expect(perTokenToPerMillion(a)).toBe(b));
  it("converts xAI's cents per 100 million tokens", () => {
    expect(centsPer100MToPerMillion(20_000)).toBe("2");
    expect(centsPer100MToPerMillion(2500)).toBe("0.25");
  });
  it("keeps decimals exact where floats would not", () => {
    expect(formatDecimal(parseDecimal("0.1") + parseDecimal("0.2"))).toBe("0.3");
    expect(formatDecimal(parseDecimal("-1.50"))).toBe("-1.5");
    expect(() => parseDecimal("free")).toThrow();
  });
  it("charges cached, written and plain input separately", () => {
    const rows = [row("input", "3"), row("output", "15"), row("cache_read", "0.3"), row("cache_write", "3.75")];
    // 500 plain × 3 + 400 read × 0.3 + 100 written × 3.75 + 200 out × 15, per million
    expect(estimateCost(rows, { ...emptyUsage(), inputTokens: 1000, outputTokens: 200, cachedInputTokens: 400, cacheWriteTokens: 100 }).usd).toBe("0.004995");
  });
  it("is unavailable when a needed price is missing, variable or usage is unknown", () => {
    const usage = { ...emptyUsage(), inputTokens: 10, outputTokens: 10 };
    expect(estimateCost([row("input", "3")], usage)).toEqual({ usd: null, missing: ["output"] });
    expect(estimateCost([row("input", null), row("output", "1")], usage).usd).toBeNull();
    expect(estimateCost([row("input", "3"), row("output", "3")], { ...usage, cachedInputTokens: 5 }).missing).toEqual(["cache_read"]);
    expect(estimateCost([row("input", "3"), row("output", "3")], emptyUsage()).usd).toBeNull();
  });
  it("uses long-context prices only above the threshold", () => {
    const rows = [row("input", "2"), row("input", "4", { minInputTokens: 200_000 })];
    expect(priceAt(rows, "input", 199_999, new Date())?.amountUsd).toBe("2");
    expect(priceAt(rows, "input", 200_000, new Date())?.amountUsd).toBe("4");
  });
  it("uses time-of-day prices, including windows across midnight and weekdays", () => {
    const peak = [row("input", "1"), row("input", "2", { utcDays: [1, 2, 3, 4, 5], utcStart: "01:00", utcEnd: "04:00" })];
    expect(priceAt(peak, "input", 1, new Date("2026-12-28T01:00:00Z"))?.amountUsd).toBe("2"); // Monday
    expect(priceAt(peak, "input", 1, new Date("2026-12-28T04:00:00Z"))?.amountUsd).toBe("1");
    expect(priceAt(peak, "input", 1, new Date("2026-12-27T02:00:00Z"))?.amountUsd).toBe("1"); // Sunday
    const night = [row("input", "1"), row("input", "0.5", { utcStart: "22:00", utcEnd: "02:00" })];
    expect(priceAt(night, "input", 1, new Date("2026-12-28T23:30:00Z"))?.amountUsd).toBe("0.5");
    expect(priceAt(night, "input", 1, new Date("2026-12-28T03:00:00Z"))?.amountUsd).toBe("1");
  });
  it("has no sorting price when either price is unknown", () => {
    expect(blendedPrice("1", null)).toBeNull();
    expect(blendedPrice("1", "5")).toBe(2);
  });
});

describe("server-sent events", () => {
  async function* bytes(s: string, size: number) { const b = Buffer.from(s); for (let i = 0; i < b.length; i += size) yield b.subarray(i, i + size); }
  it.each([1, 2, 3, 7, 1000])("reads any chunk size (%i)", async (size) => {
    const out = [];
    for await (const e of readSse(bytes(": hi\r\nevent: a\r\ndata: é🌍\r\n\r\ndata: 1\ndata: 2\n\ndata: tail", size))) out.push(e);
    expect(out).toEqual([{ event: "a", data: "é🌍" }, { event: null, data: "1\n2" }, { event: null, data: "tail" }]);
  });
});

describe("layouts", () => {
  const build = () => { const b = new LayoutBuilder<string>(); b.opaque("r1"); b.text(3); b.text(2); b.tool("c1", "sig"); return b; };
  const parts = [{ type: "text" as const, text: "Hello" }, { type: "tool_call" as const, id: "c1", name: "f", arguments: "{}" }];
  it("rebuilds the turn from the client's own content", () => {
    const b = build();
    expect(b.useful).toBe(true);
    expect(applyLayout(b.items, parts)).toEqual([{ t: "opaque", v: "r1" }, { t: "text", text: "Hello" }, { t: "tool", id: "c1", name: "f", arguments: "{}", v: "sig" }]);
  });
  it("refuses when the client changed something", () => {
    expect(applyLayout(build().items, [{ type: "text", text: "Hell" }, parts[1]!])).toBeNull();
    expect(applyLayout(build().items, [{ type: "text", text: "Hello!" }, parts[1]!])).toBeNull();
    expect(applyLayout(build().items, [parts[0]!])).toBeNull();
    expect(applyLayout(build().items, [...parts, { ...parts[1]!, id: "c2" } as never])).toBeNull();
  });
});

describe("chat requests", () => {
  const user = [{ role: "user", content: "Hi" }];
  it("refuses more than one answer and unreadable bodies", () => {
    expect(() => parseChatRequest({ model: "m", messages: user, n: 2 })).toThrow(GatewayError);
    expect(() => parseChatRequest("nope")).toThrow(GatewayError);
    expect(() => parseChatRequest({ model: "m", messages: [] })).toThrow(/messages/);
    expect(() => parseChatRequest({ model: "m", messages: [{ role: "tool", content: "x" }] })).toThrow(/tool_call_id/);
  });
  it("accepts text parts in system and tool messages, and old and new token limits", () => {
    const r = parseChatRequest({ model: "m", messages: [{ role: "system", content: [{ type: "text", text: "A" }] }, ...user], max_tokens: 5, max_completion_tokens: 9 });
    expect(r.request.turns[0]?.parts).toEqual([{ type: "text", text: "A" }]);
    expect(r.request.maxOutputTokens).toBe(9);
  });
  it("refuses image addresses that are not http or data", () => {
    expect(() => parseChatRequest({ model: "m", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "file:///etc/passwd" } }] }] })).toThrow(/http/);
  });
});
