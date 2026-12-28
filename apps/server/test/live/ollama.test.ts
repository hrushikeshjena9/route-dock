import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Person, startWorld, v1 } from "../integration/helpers";
import type { World } from "../integration/helpers";

/**
 * Talks to a real Ollama server, so it costs nothing. Not part of the default test run:
 *   ROUTEDOCK_LIVE_OLLAMA_MODEL=<installed model> npm run test:live
 */
const model = process.env["ROUTEDOCK_LIVE_OLLAMA_MODEL"], base = process.env["ROUTEDOCK_LIVE_OLLAMA_URL"] ?? "http://127.0.0.1:11434";

describe.skipIf(!model)("gateway with a real Ollama server", () => {
  let w: World, secret: string;
  beforeAll(async () => {
    w = await startWorld({ ROUTEDOCK_ALLOWED_PRIVATE_HOSTS: new URL(base).host, ROUTEDOCK_PROVIDER_BASE_URLS: "{}" });
    const ada = await Person.create(w, "ada@example.com", "admin");
    await ada.connect("ollama", { baseUrl: base });
    ({ secret } = await ada.key());
  }, 60_000);
  afterAll(() => w.close());

  it("lists the installed model", async () => {
    const list = await (await v1(w, secret, "/v1/models")).json() as { data: { id: string }[] };
    expect(list.data.map((m) => m.id)).toContain(`ollama/${model}`);
  });
  it("answers in one piece and reports tokens", async () => {
    const r = await (await v1(w, secret, "/v1/chat/completions", { model: `ollama/${model}`, max_tokens: 30, messages: [{ role: "user", content: "Reply with the single word: ready" }] })).json() as any;
    expect(r.choices[0].message.content.toLowerCase()).toContain("ready");
    expect(r.usage.prompt_tokens).toBeGreaterThan(0);
    expect(r.usage.completion_tokens).toBeGreaterThan(0);
  });
  it("streams in several parts and ends correctly", async () => {
    const text = await (await v1(w, secret, "/v1/chat/completions", { model: `ollama/${model}`, stream: true, max_tokens: 40, messages: [{ role: "user", content: "Count from 1 to 5." }] })).text();
    const events = text.split("\n\n").filter((e) => e.startsWith("data: "));
    expect(events.length).toBeGreaterThan(4);
    expect(events.at(-1)).toBe("data: [DONE]");
  });
  it("calls a tool and uses its result", async () => {
    const tools = [{ type: "function", function: { name: "get_weather", description: "Get the current weather of a city", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } }];
    const messages: object[] = [{ role: "user", content: "Use the tool to find the weather in Riga." }];
    const first = await (await v1(w, secret, "/v1/chat/completions", { model: `ollama/${model}`, max_tokens: 200, messages, tools })).json() as any;
    expect(first.choices[0].finish_reason).toBe("tool_calls");
    const call = first.choices[0].message.tool_calls[0];
    expect(call.function.name).toBe("get_weather");
    expect(JSON.parse(call.function.arguments).city).toMatch(/riga/i);
    messages.push(first.choices[0].message, { role: "tool", tool_call_id: call.id, content: "17 degrees and sunny" });
    const second = await (await v1(w, secret, "/v1/chat/completions", { model: `ollama/${model}`, max_tokens: 100, messages, tools })).json() as any;
    expect(second.choices[0].message.content).toContain("17");
  });
});
