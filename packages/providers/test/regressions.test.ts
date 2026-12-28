import { describe, expect, it } from "vitest";
import type { ProviderId } from "@routedock/contracts";
import { ChatChunkEncoder, estimateCost, GatewayError, parseChatRequest } from "@routedock/core";
import type { CanonicalEvent, PriceRow } from "@routedock/core";
import { CATALOG_ADAPTERS, INFERENCE_ADAPTERS } from "../src";
import type { ModelFacts } from "../src";

const facts: ModelFacts = { id: "m", capabilities: { reasoning: "supported", tools: "supported" }, maxOutputTokens: 1000 };
const ALL = ["openai", "anthropic", "gemini", "deepseek", "groq", "ollama"] as const;
const build = (id: ProviderId, body: Record<string, unknown>) => INFERENCE_ADAPTERS[id]!.buildRequest(parseChatRequest({ model: "m", messages: [{ role: "user", content: "Hi" }], ...body }).request, facts);
const codeOf = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof GatewayError ? e.code : String(e); } return "no error"; };
async function* bytes(text: string) { yield new TextEncoder().encode(text); }
async function streamCode(id: ProviderId, text: string) {
  try { for await (const _ of INFERENCE_ADAPTERS[id]!.parseStream(bytes(text))) { /* read to the end */ } } catch (e) { return (e as GatewayError).code; }
  return "no error";
}

describe("nothing is lost silently", () => {
  it("an image in a tool result is refused, not emptied", () => {
    const messages = [
      { role: "user", content: "Look" }, { role: "assistant", content: null, tool_calls: [{ id: "c1", function: { name: "shot", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
    ];
    expect(codeOf(() => parseChatRequest({ model: "m", messages }))).toBe("unsupported_parameter");
  });
  it.each(ALL)("%s keeps an earlier refusal in the conversation", (id) => {
    const { body } = build(id, { messages: [{ role: "user", content: "One" }, { role: "assistant", content: null, refusal: "I cannot do that" }, { role: "user", content: "Two" }] });
    expect(JSON.stringify(body)).toContain("I cannot do that");
  });
  it("reports a removed speaker name, and refuses it in strict mode", () => {
    const messages = [{ role: "user", name: "bob", content: "Hi" }];
    expect(build("groq", { messages }).dropped).toContain("messages.name");
    expect(codeOf(() => build("groq", { messages, routedock: { strict: true } }))).toBe("unsupported_parameter");
  });
  it("reports logprobs, which DeepSeek answers cannot carry through", () => {
    const r = build("deepseek", { logprobs: true, top_logprobs: 3 });
    expect(r.dropped).toEqual(expect.arrayContaining(["logprobs", "top_logprobs"]));
    expect(r.body).not.toHaveProperty("logprobs");
  });
});

describe("streamed tool calls", () => {
  const run = (events: CanonicalEvent[]) => {
    const encoder = new ChatChunkEncoder({ id: "x", model: "m", created: 1 }), joined: string[] = [];
    for (const e of events) for (const c of (encoder.encode(e) as { choices: { delta: { tool_calls?: { index: number; function: { arguments: string } }[] } }[] } | null)?.choices[0]?.delta.tool_calls ?? []) joined[c.index] = (joined[c.index] ?? "") + c.function.arguments;
    return joined;
  };
  it("a call without arguments ends up as {} like in a plain answer", () => {
    expect(run([
      { type: "tool_call_start", index: 3, id: "a", name: "now" }, { type: "tool_call_delta", index: 3, arguments: "" },
      { type: "tool_call_start", index: 5, id: "b", name: "at" }, { type: "tool_call_delta", index: 5, arguments: "{\"h\":1}" },
      { type: "finish", reason: "tool_calls", native: null },
    ])).toEqual(["{}", "{\"h\":1}"]);
  });
});

describe("limits are told apart", () => {
  const gemini = (quotaId: string) => INFERENCE_ADAPTERS.gemini!.mapError({
    status: 429, headers: new Headers(),
    body: JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota, please check your plan and billing details.", details: [{ violations: [{ quotaId }] }, { retryDelay: "3s" }] } }),
  });
  it("Gemini: a limit per minute is worth a retry, a limit per day is not", () => {
    expect(gemini("GenerateRequestsPerMinutePerProjectPerModel")).toMatchObject({ code: "provider_rate_limited", details: { retryAfter: "3" } });
    expect(gemini("GenerateRequestsPerDayPerProjectPerModel").code).toBe("provider_quota");
  });
  it("inside a stream too", async () => {
    const sse = (o: object) => `data: ${JSON.stringify(o)}\n\n`;
    expect(await streamCode("openai", sse({ type: "response.failed", response: { error: { code: "rate_limit_exceeded", message: "slow down" } } }))).toBe("provider_rate_limited");
    expect(await streamCode("openai", sse({ type: "error", code: "insufficient_quota", message: "no credit" }))).toBe("provider_quota");
    expect(await streamCode("gemini", sse({ error: { code: 429, message: "slow down" } }))).toBe("provider_rate_limited");
    expect(await streamCode("deepseek", sse({ error: { code: 429, message: "slow down" } }))).toBe("provider_rate_limited");
    expect(await streamCode("groq", sse({ error: { message: "broken" } }))).toBe("provider_unavailable");
  });
});

describe("OpenRouter prices", () => {
  const list = async (...data: object[]) => (await CATALOG_ADAPTERS.openrouter.listModels({ baseUrl: "https://x", credential: null, fetch: (async () => ({ status: 200, json: { data }, headers: new Headers() })) as never })).models;
  const model = (id: string, output: string[], pricing: object) => ({ id, architecture: { input_modalities: ["text"], output_modalities: output }, pricing: { prompt: "0", completion: "0", ...pricing } });
  it("a video or image model with 0 per token is not free", async () => {
    const [video, image, song, search] = await list(model("a/video", ["video"], {}), model("a/image", ["image"], { image: "0.02" }), model("a/song", ["text", "audio"], { request: "0.1" }), model("a/rerank", ["rerank"], { request: "0.001" }));
    expect(video!.prices).toEqual([]);
    expect(image!.prices).toEqual([{ component: "image", amountUsd: "0.02", unit: "per_image" }]);
    expect(song!.prices).toEqual([{ component: "request", amountUsd: "0.1", unit: "per_request" }]);
    expect(search!.prices!.map((p) => p.component)).toEqual(["request"]);
  });
  it("free text models and free listings stay free", async () => {
    for (const m of await list(model("openrouter/free", ["text"], {}), model("a/speech:free", ["speech"], {}))) expect(m.prices!.map((p) => [p.component, Number(p.amountUsd)])).toEqual([["input", 0], ["output", 0]]);
  });
});

describe("price conditions", () => {
  const usage = { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 };
  const row = (amountUsd: string | null, conditions: PriceRow["conditions"] = null, component: PriceRow["component"] = "input"): PriceRow => ({ component, amountUsd, unit: component === "request" ? "per_request" : "per_1m_tokens", conditions });
  it("the hours after midnight belong to the evening before", () => {
    const rows = [row("2"), row("1", { utcDays: [5], utcStart: "22:00", utcEnd: "02:00" })];
    const at = (iso: string) => Number(estimateCost(rows, usage, new Date(iso)).usd);
    expect(at("2026-12-25T23:00:00Z")).toBe(1); // Friday evening
    expect(at("2026-12-26T01:00:00Z")).toBe(1); // the night that follows
    expect(at("2026-12-25T01:00:00Z")).toBe(2); // the night before
  });
  it("an unknown price per request makes the total unknown", () => {
    expect(estimateCost([row("2"), row(null, null, "request")], usage)).toEqual({ usd: null, missing: ["request"] });
  });
});
