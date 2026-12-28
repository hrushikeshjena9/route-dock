import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProviderId } from "@routedock/contracts";
import { ChatChunkEncoder, encodeState, GatewayError, MessageCollector, parseChatRequest, toChatCompletion } from "@routedock/core";
import { GOOD_KEY, startMockProviders } from "@routedock/mock-providers";
import type { MockServer } from "@routedock/mock-providers";
import { INFERENCE_ADAPTERS } from "../src";
import type { ModelFacts } from "../src";

let mock: MockServer;
beforeAll(async () => { mock = await startMockProviders(); });
afterAll(() => mock.close());

const facts: ModelFacts = { id: "m", capabilities: { reasoning: "supported", tools: "supported" }, maxOutputTokens: 1000 };
const TOOLS = ["get_weather", "get_time"].map((name) => ({ type: "function", function: { name, parameters: { type: "object", properties: { city: { type: "string" } } } } }));

async function call(id: ProviderId, body: Record<string, unknown>, model = facts) {
  const adapter = INFERENCE_ADAPTERS[id]!;
  const chat = parseChatRequest({ model: "m", ...body });
  const built = adapter.buildRequest(chat.request, model);
  const res = await fetch(mock.bases[id as "openai"] + built.path, {
    method: "POST", headers: { "content-type": "application/json", ...adapter.authHeaders(GOOD_KEY), ...built.headers }, body: JSON.stringify(built.body),
  });
  if (!res.ok) throw adapter.mapError({ status: res.status, headers: res.headers, body: await res.text() });
  const collector = new MessageCollector({ provider: id, model: "m", accountId: "a" });
  const encoder = new ChatChunkEncoder({ id: "x", model: "m", created: 1 });
  const chunks: any[] = [];
  for await (const e of adapter.parseStream(res.body as unknown as AsyncIterable<Uint8Array>)) {
    collector.add(e);
    const c = encoder.encode(e);
    if (c) chunks.push(c);
  }
  return { built, collected: collector.result, chunks, message: toChatCompletion(collector.result, { id: "x", model: "m", created: 1 }).choices[0]!.message as Record<string, any>, finish: collector.result.finish };
}
const lastBody = () => mock.requests.at(-1)!.body;

describe.each(["openai", "anthropic", "gemini", "deepseek", "groq", "ollama"] as const)("%s adapter", (id) => {
  it("streams text, including characters split across chunks", async () => {
    const r = await call(id, { messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "Hi" }] });
    expect(r.collected.text).toBe("Héllo 🌍 from the mock.");
    expect(r.chunks.map((c) => c.choices[0].delta.content ?? "").join("")).toBe(r.collected.text);
    expect(r.finish).toBe("stop");
    expect(r.collected.usage).toMatchObject({ inputTokens: 100, outputTokens: 20 });
  });

  it("completes a multi-step tool loop when the client returns the state", async () => {
    const messages: any[] = [{ role: "user", content: "[[tool]] weather?" }];
    for (const name of ["get_weather", "get_time"]) {
      const r = await call(id, { messages, tools: TOOLS });
      expect(r.finish).toBe("tool_calls");
      expect(r.message.tool_calls).toHaveLength(1);
      expect(r.message.tool_calls[0].function.name).toBe(name);
      expect(JSON.parse(r.message.tool_calls[0].function.arguments)).toEqual({ city: "Zürich" });
      messages.push(r.message, { role: "tool", tool_call_id: r.message.tool_calls[0].id, content: "{\"ok\":true}" });
    }
    const end = await call(id, { messages, tools: TOOLS });
    expect(end.collected.text).toBe("Finished after 2 tool results.");
    expect(end.built.warnings).toEqual([]);
  });

  it("handles parallel tool calls", async () => {
    const messages: any[] = [{ role: "user", content: "[[parallel]] go" }];
    const r = await call(id, { messages, tools: TOOLS });
    expect(r.message.tool_calls.map((c: any) => c.function.name)).toEqual(["get_weather", "get_time"]);
    messages.push(r.message, ...r.message.tool_calls.map((c: any) => ({ role: "tool", tool_call_id: c.id, content: "sunny" })));
    expect((await call(id, { messages, tools: TOOLS })).finish).toBe("stop");
  });

  it("never mistakes a cut-off answer for a complete one", async () => {
    await expect(call(id, { messages: [{ role: "user", content: "[[cut]]" }] })).rejects.toMatchObject({ code: "invalid_provider_response" });
  });

  it("reports an error sent in the middle of a stream", async () => {
    await expect(call(id, { messages: [{ role: "user", content: "[[midfail]]" }] })).rejects.toMatchObject({ code: "provider_unavailable" });
  });

  it.each([[429, "provider_rate_limited"], [500, "provider_unavailable"], [402, "provider_billing"]] as const)("maps HTTP %i", async (status, code) => {
    await expect(call(id, { messages: [{ role: "user", content: `[[status:${status}]]` }] })).rejects.toMatchObject({ code });
  });

  it("reports parameters it leaves out, and refuses them in strict mode", async () => {
    const body = { messages: [{ role: "user", content: "Hi" }], logit_bias: { "1": 1 }, made_up: true };
    const r = await call(id, body);
    expect(r.built.dropped).toContain("logit_bias");
    expect(r.built.dropped).toContain("made_up");
    await expect(call(id, { ...body, routedock: { strict: true } })).rejects.toMatchObject({ code: "unsupported_parameter" });
  });

  it("builds identical bytes for identical input", () => {
    const parsed = () => parseChatRequest({ model: "m", messages: [{ role: "user", content: "Hi" }], tools: TOOLS });
    const a = INFERENCE_ADAPTERS[id]!;
    expect(JSON.stringify(a.buildRequest(parsed().request, facts).body)).toBe(JSON.stringify(a.buildRequest(parsed().request, facts).body));
  });
});

describe("lost reasoning state", () => {
  const strip = (m: any) => ({ role: "assistant", content: m.content, tool_calls: m.tool_calls });
  async function lossy(id: ProviderId) {
    const user = { role: "user", content: "[[tool]] weather?" };
    const first = await call(id, { messages: [user], tools: TOOLS });
    return call(id, { messages: [user, strip(first.message), { role: "tool", tool_call_id: first.message.tool_calls[0].id, content: "ok" }], tools: TOOLS });
  }
  it("Gemini uses the documented placeholder", async () => {
    const r = await lossy("gemini");
    expect(r.built.warnings).toContain("reasoning_state_missing");
    expect(JSON.stringify(lastBody())).toContain("skip_thought_signature_validator");
  });
  it("DeepSeek turns thinking off", async () => {
    const r = await lossy("deepseek");
    expect(r.built.warnings).toContain("reasoning_state_missing");
    expect(lastBody()["thinking"]).toEqual({ type: "disabled" });
  });
  it("Anthropic leaves out every thinking block", async () => {
    const r = await lossy("anthropic");
    expect(r.built.warnings).toContain("reasoning_state_missing");
    expect(JSON.stringify(lastBody())).not.toContain("\"thinking\"");
  });
  it("state is ignored when the client changed the visible text", async () => {
    const user = { role: "user", content: "[[tool]] weather?" };
    const first = await call("anthropic", { messages: [user], tools: TOOLS });
    const edited = { ...first.message, content: "Something else entirely" };
    const r = await call("anthropic", { messages: [user, edited, { role: "tool", tool_call_id: first.message.tool_calls[0].id, content: "ok" }], tools: TOOLS });
    expect(r.built.usedState).toBe(false);
  });
});

describe("provider rules", () => {
  const user = [{ role: "user", content: "Hi" }];
  it("OpenAI requests are never stored and always state strictness", async () => {
    await call("openai", { messages: user, tools: TOOLS });
    expect(lastBody()).toMatchObject({ store: false, tools: [{ strict: false }, { strict: false }] });
  });
  it("OpenAI keeps temperature unless the model is known to reject it", async () => {
    expect((await call("openai", { messages: user, temperature: 0.5 })).built.body["temperature"]).toBe(0.5);
    const r = await call("openai", { messages: user, temperature: 0.5 }, { ...facts, temperature: false });
    expect(r.built.dropped).toEqual(["temperature"]);
  });
  it("Anthropic refuses a forced tool and plain JSON mode with an explanation", async () => {
    await expect(call("anthropic", { messages: user, tools: TOOLS, tool_choice: "required" })).rejects.toBeInstanceOf(GatewayError);
    await expect(call("anthropic", { messages: user, response_format: { type: "json_object" } })).rejects.toMatchObject({ code: "unsupported_parameter" });
  });
  it("Anthropic keeps later system messages in place", async () => {
    const r = await call("anthropic", { messages: [{ role: "system", content: "A" }, ...user, { role: "assistant", content: "Yo" }, { role: "system", content: "B" }, { role: "user", content: "Go" }] });
    expect((r.built.body["messages"] as any[]).map((m) => m.role)).toEqual(["user", "assistant", "system", "user"]);
  });
  it("Gemini never puts the key in the address", async () => {
    await call("gemini", { messages: user });
    expect(mock.requests.at(-1)!.path).not.toContain("key=");
  });
  it("reasoning levels are mapped to the nearest accepted one", async () => {
    const r = await call("deepseek", { messages: user, reasoning_effort: "xhigh" }, { ...facts, efforts: ["low", "high", "max"] });
    expect(r.built.body["reasoning_effort"]).toBe("high");
    expect(r.built.warnings).toContain("reasoning_effort_mapped");
  });
  it("Ollama requests the configured context size", async () => {
    const r = await call("ollama", { messages: user }, { ...facts, contextLength: 65_536 });
    expect(r.built.body["options"]).toMatchObject({ num_ctx: 65_536 });
  });
  it("provider_options cannot replace the model or turn storage on", () => {
    const { request } = parseChatRequest({ model: "m", messages: user });
    request.providerOptions = { store: true };
    expect(() => INFERENCE_ADAPTERS.openai!.buildRequest(request, facts)).toThrow(/cannot be set/);
  });
  it("damaged state from a client is ignored", () => {
    const state = encodeState({ provider: "openai", model: "m", accountId: "a", data: [{ t: "text", n: 9999 }] });
    const { request } = parseChatRequest({ model: "m", messages: [...user, { role: "assistant", content: "x", routedock: { provider_state: state } }, ...user] });
    expect(INFERENCE_ADAPTERS.openai!.buildRequest(request, facts).usedState).toBe(false);
    expect(() => parseChatRequest({ model: "m", messages: [{ role: "assistant", content: "x", routedock: { provider_state: "%%%" } }] })).not.toThrow();
  });
});
