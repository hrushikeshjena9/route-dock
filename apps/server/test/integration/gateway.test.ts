import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Vault } from "@routedock/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addModels, facts, GOOD_KEY, Person, startWorld, until, v1 } from "./helpers";
import { TEST_DB } from "./global-setup";
import type { World } from "./helpers";

let w: World, ana: Person, key: { id: string; secret: string };
const MODELS = { openai: "openai/mock-gpt", anthropic: "anthropic/claude-mock", gemini: "gemini/gemini-mock", deepseek: "deepseek/deepseek-mock", groq: "groq/vendor/groq-mock", ollama: "ollama/local-mock" } as const;
const TOOLS = ["get_weather", "get_time"].map((name) => ({ type: "function", function: { name, parameters: { type: "object", properties: {} } } }));
const chat = (model: string, content = "Hi", more: object = {}) => ({ model, messages: [{ role: "user", content }], ...more });
const post = (body: unknown, k = key.secret, signal?: AbortSignal) => v1(w, k, "/v1/chat/completions", body, {}, signal);
const logs = () => w.server.ctx.db.requestLog.findMany({ orderBy: { createdAt: "desc" } });
const logOf = (res: Response) => until(() => w.server.ctx.db.requestLog.findUnique({ where: { id: res.headers.get("x-request-id")! } }));

beforeAll(async () => {
  w = await startWorld();
  ana = await Person.create(w, "ana@example.com");
  for (const p of Object.keys(MODELS)) { const a = await ana.connect(p); expect(a, p).toMatchObject({ status: "connected", isDefault: true }); }
  await addModels(w, "openai", [facts("mock-gpt")]);
  await addModels(w, "anthropic", [facts("claude-mock")]);
  key = await ana.key();
});
afterAll(() => w.close());

describe.each(Object.entries(MODELS))("%s through the gateway", (provider, model) => {
  it("answers without streaming", async () => {
    const res = await post(chat(model));
    const body: any = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.choices[0].message.content).toBe("Héllo 🌍 from the mock.");
    expect(body.usage.prompt_tokens).toBe(100);
    expect(res.headers.get("x-routedock-provider")).toBe(provider);
  });
  it("streams and ends with [DONE]", async () => {
    const res = await post(chat(model, "Hi", { stream: true, stream_options: { include_usage: true } }));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = (await res.text()).split("\n\n").filter((e) => e.startsWith("data: ")).map((e) => e.slice(6));
    expect(events.pop()).toBe("[DONE]");
    const chunks = events.map((e) => JSON.parse(e));
    expect(chunks.map((c) => c.choices[0]?.delta.content ?? "").join("")).toBe("Héllo 🌍 from the mock.");
    expect(chunks.at(-1).usage.completion_tokens).toBe(20);
  });
  it("finishes a tool loop when the client drops all reasoning data", async () => {
    const messages: any[] = [{ role: "user", content: "[[tool]] weather?" }];
    for (let i = 0; i < 2; i++) {
      const res = await post({ model, messages, tools: TOOLS });
      const body: any = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(res.headers.get("x-routedock-warnings") ?? "").not.toContain("reasoning_state_missing");
      const m = body.choices[0].message;
      messages.push({ role: "assistant", content: m.content, tool_calls: m.tool_calls }, { role: "tool", tool_call_id: m.tool_calls[0].id, content: "ok" });
    }
    const end: any = await (await post({ model, messages, tools: TOOLS })).json();
    expect(end.choices[0].message.content).toBe("Finished after 2 tool results.");
  });
});

describe("requests are recorded without their content", () => {
  it("stores tokens and an exact estimate", async () => {
    const res = await post(chat(MODELS.openai, "my private words"));
    await res.text();
    const log = await logOf(res);
    // 60 plain × 2 + 40 cached × 0.2 + 20 out × 10, per million
    expect(Number(log.estimatedCostUsd)).toBeCloseTo(0.000328, 12);
    expect(log).toMatchObject({ status: 200, inputTokens: 100, cachedTokens: 40, outputTokens: 20, apiKeyId: key.id, route: "/v1/chat/completions" });
    expect(JSON.stringify([await logs(), await w.server.ctx.db.usageRecord.findMany()], (_k, v) => (typeof v === "bigint" ? Number(v) : v))).not.toContain("private words");
    expect(w.log.join("")).not.toContain("private words");
  });
  it("reports an unknown cost when a price is missing", async () => {
    const res = await post(chat(MODELS.gemini));
    await res.text();
    expect((await logOf(res)).estimatedCostUsd).toBeNull();
  });
});

describe("failures", () => {
  it("retries a provider error twice, then reports it", async () => {
    const before = w.mock.requests.length;
    const res = await post(chat(MODELS.openai, "[[status:503]]"));
    expect(res.status).toBe(503);
    expect(((await res.json()) as any).error).toMatchObject({ code: "provider_unavailable", routedock: { provider: "openai", upstream_status: 503 } });
    expect(w.mock.requests.length - before).toBe(3);
  });
  it("does not retry a refused request or a long rate limit, and passes on the waiting time", async () => {
    const before = w.mock.requests.length;
    expect((await post(chat(MODELS.groq, "[[status:400]]"))).status).toBe(400);
    const res = await post(chat(MODELS.groq, "[[status:429]]"));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("7");
    expect(w.mock.requests.length - before).toBe(2);
  });
  it("a provider's 401 becomes 502, so the tool does not ask for a new RouteDock key", async () => {
    const res = await post(chat(MODELS.deepseek, "[[status:401]]"));
    expect(res.status).toBe(502);
    expect(((await res.json()) as any).error.code).toBe("provider_auth");
  });
  it.each(["[[cut]]", "[[midfail]]"])("a stream that breaks (%s) carries an error and no [DONE]", async (text) => {
    const res = await post(chat(MODELS.openai, text, { stream: true }));
    const body = await res.text();
    expect(body).toContain("\"error\"");
    expect(body).not.toContain("[DONE]");
    expect((await logOf(res)).status).toBeGreaterThanOrEqual(500);
  });
  it("cancels the provider's request when the client leaves", async () => {
    const before = w.mock.aborted;
    const c = new AbortController();
    const res = await post(chat(MODELS.anthropic, "[[slow]]", { stream: true }), key.secret, c.signal);
    await res.body!.getReader().read();
    c.abort();
    await until(async () => w.mock.aborted > before);
    expect(await until(async () => (await logs()).find((l) => l.errorCode === "client_closed"))).toMatchObject({ status: 499 });
  });
  it("explains unknown models, providers without gateway support and missing accounts", async () => {
    const say = async (model: string) => { const r = await post(chat(model)); return [r.status, ((await r.json()) as any).error.message]; };
    expect(await say("mistral/some-model")).toEqual([404, expect.stringContaining("does not support Mistral yet")]);
    expect(await say("nonsense-model")).toEqual([404, expect.stringContaining("<provider>/<model>")]);
    const ben = await Person.create(w, "ben@example.com");
    const r = await post(chat(MODELS.openai), (await ben.key()).secret);
    expect(r.status).toBe(409);
  });
  it("accepts a bare name that only one connected provider offers", async () => {
    expect((await post(chat("claude-mock"))).status).toBe(200);
  });
  it("a bare name goes to the provider that still offers it", async () => {
    await addModels(w, "openai", [facts("shared-name")]);
    await addModels(w, "groq", [facts("shared-name")]);
    expect((await post(chat("shared-name"))).status).toBe(400);
    await w.server.ctx.db.model.updateMany({ where: { providerId: "groq", providerModelId: "shared-name" }, data: { lifecycle: "delisted" } });
    const res = await post(chat("shared-name"));
    expect([res.status, res.headers.get("x-routedock-provider")]).toEqual([200, "openai"]);
    await w.server.ctx.db.model.deleteMany({ where: { providerModelId: "shared-name" } });
  });
  it("an odd model ID is unknown, not a crash", async () => {
    expect((await v1(w, key.secret, "/v1/models/%25")).status).toBe(404);
    expect((await v1(w, key.secret, "/v1/models/groq/vendor/groq-mock")).status).toBe(200);
  });
  it("a fault inside RouteDock is not blamed on the provider", async () => {
    const original = w.server.ctx.db;
    (w.server.ctx as { db: unknown }).db = new Proxy(original, { get: (t, k) => (k === "reasoningState" ? { findMany: () => Promise.reject(new Error("database is gone")) } : Reflect.get(t, k)) });
    const messages = [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }];
    const res = await post({ model: MODELS.openai, messages }).finally(() => { (w.server.ctx as { db: unknown }).db = original; });
    expect([res.status, ((await res.json()) as any).error.code]).toEqual([500, "internal_error"]);
    expect(w.log.join("")).toContain("database is gone");
  });
  it("tries a model that is missing from the catalog, and says so", async () => {
    const r = await post(chat("openai/brand-new"));
    expect(r.status).toBe(200);
    expect(r.headers.get("x-routedock-warnings")).toContain("model_not_in_catalog");
  });
  it("lowers a token limit that is above the model's maximum, or refuses in strict mode", async () => {
    const r = await post(chat(MODELS.openai, "Hi", { max_tokens: 999_999 }));
    expect(r.headers.get("x-routedock-warnings")).toContain("max_tokens_clamped");
    expect(w.mock.requests.at(-1)!.body["max_output_tokens"]).toBe(8000);
    expect((await post(chat(MODELS.openai, "Hi", { max_tokens: 999_999, routedock: { strict: true } }))).status).toBe(400);
  });
});

describe("API keys", () => {
  const status = async (secret: string, model: string = MODELS.openai) => { const r = await post(chat(model), secret); return [r.status, ((await r.json()) as any).error?.code]; };
  it("refuses missing, foreign, unknown, revoked and expired keys", async () => {
    expect((await fetch(`${w.url}/v1/models`)).status).toBe(401);
    expect(await status("sk-something")).toEqual([401, "invalid_api_key"]);
    const k = await ana.key();
    expect((await status(k.secret))[0]).toBe(200);
    await ana.call("PATCH", `/api/keys/${k.id}`, { revoked: true });
    expect(await status(k.secret)).toEqual([401, "invalid_api_key"]);
    const e = await ana.key({ expiresAt: new Date(Date.now() + 60_000).toISOString() });
    await w.server.ctx.db.aPIKey.update({ where: { id: e.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect(await status(e.secret)).toEqual([401, "invalid_api_key"]);
  });
  it("enforces allowed models, rate and budget", async () => {
    const only = await ana.key({ allowedModels: [MODELS.groq] });
    expect(await status(only.secret)).toEqual([403, "model_not_allowed"]);
    expect((await status(only.secret, MODELS.groq))[0]).toBe(200);
    expect(((await (await v1(w, only.secret, "/v1/models")).json()) as any).data.map((m: any) => m.id)).toEqual([MODELS.groq]);
    const slow = await ana.key({ requestsPerMinute: 1 });
    expect((await status(slow.secret))[0]).toBe(200);
    expect(await status(slow.secret)).toEqual([429, "rate_limited"]);
    const cheap = await ana.key({ monthlyBudgetUsd: 0.0003 });
    expect((await status(cheap.secret))[0]).toBe(200);
    await until(async () => (await w.server.ctx.db.usageRecord.count({ where: { keyRef: cheap.id } })) > 0);
    expect(await status(cheap.secret)).toEqual([429, "budget_exceeded"]);
  });
  it("accepts x-api-key and never a session cookie", async () => {
    const r = await fetch(`${w.url}/v1/models`, { headers: { "x-api-key": key.secret } });
    expect(r.status).toBe(200);
    expect((await ana.call("GET", "/v1/models")).status).toBe(401);
  });
  it("one key cannot read reasoning data saved for another", async () => {
    const a = await ana.key(), b = await ana.key();
    const first: any = await (await post({ model: MODELS.deepseek, messages: [{ role: "user", content: "[[tool]] x" }], tools: TOOLS }, a.secret)).json();
    const m = first.choices[0].message;
    const next = { model: MODELS.deepseek, tools: TOOLS, messages: [{ role: "user", content: "[[tool]] x" }, { role: "assistant", content: m.content, tool_calls: m.tool_calls }, { role: "tool", tool_call_id: m.tool_calls[0].id, content: "ok" }] };
    expect((await post(next, b.secret)).headers.get("x-routedock-warnings")).toContain("reasoning_state_missing");
    expect((await post(next, a.secret)).headers.get("x-routedock-warnings") ?? "").not.toContain("reasoning_state_missing");
  });
});

describe("pass-through routes", () => {
  it("forwards a Messages request, unknown fields and headers included", async () => {
    const body = { model: "claude-mock", max_tokens: 100, stream: true, future_field: { a: 1 }, messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }] };
    const res = await v1(w, key.secret, "/v1/messages?beta=true", body, { "anthropic-version": "2023-06-01", "anthropic-beta": "x-1", cookie: "secret=1", "x-custom": "yes" });
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain("event: ping");
    expect(text).toContain("some_future_event");
    const seen = w.mock.requests.at(-1)!;
    expect(seen.path).toBe("/anthropic/v1/messages?beta=true");
    expect(seen.body).toEqual(body);
    expect(seen.headers).toMatchObject({ authorization: `Bearer ${GOOD_KEY}`, "anthropic-beta": "x-1", "anthropic-version": "2023-06-01", "x-custom": "yes" });
    expect(seen.headers["cookie"]).toBeUndefined();
    expect(await logOf(res)).toMatchObject({ inputTokens: 100, cachedTokens: 40, outputTokens: 20, status: 200, route: "/v1/messages" });
  });
  it("removes only its own prefix and reads non-streamed usage", async () => {
    const res = await v1(w, key.secret, "/v1/messages", { model: "anthropic/claude-mock", max_tokens: 9, stream: false, messages: [] });
    expect(((await res.json()) as any).model).toBe("claude-mock");
    expect((await logOf(res)).inputTokens).toBe(100);
  });
  it("counts tokens without logging a request", async () => {
    const before = await w.server.ctx.db.requestLog.count();
    expect(await (await v1(w, key.secret, "/v1/messages/count_tokens", { model: "claude-mock", messages: [] })).json()).toEqual({ input_tokens: 42 });
    expect(await w.server.ctx.db.requestLog.count()).toBe(before);
  });
  it("forwards a Responses request", async () => {
    const res = await v1(w, key.secret, "/v1/responses", { model: "mock-gpt", store: false, stream: true, input: [{ role: "user", content: "Hi" }] });
    expect(await res.text()).toContain("response.completed");
    expect((await logOf(res)).outputTokens).toBe(20);
  });
  it("keeps the provider's own errors, except 401", async () => {
    const send = (text: string) => v1(w, key.secret, "/v1/messages", { model: "claude-mock", max_tokens: 1, stream: true, messages: [{ role: "user", content: [{ type: "text", text }] }] });
    const a = await send("[[status:400]]");
    expect(a.status).toBe(400);
    expect(((await a.json()) as any).type).toBe("error");
    const b = await send("[[status:401]]");
    expect(b.status).toBe(502);
    expect((await v1(w, key.secret, "/v1/responses", { model: "anthropic/claude-mock" })).status).toBe(400);
  });
  it("marks a stream without its end marker as failed", async () => {
    const res = await v1(w, key.secret, "/v1/messages", { model: "claude-mock", max_tokens: 1, stream: true, messages: [{ role: "user", content: [{ type: "text", text: "[[cut]]" }] }] });
    await res.text().catch(() => undefined);
    expect(await logOf(res)).toMatchObject({ status: 502, errorCode: "invalid_provider_response" });
  });
});

describe("master key rotation", () => {
  it("re-encrypts what it can and names what it cannot read", async () => {
    const db = w.server.ctx.db, [oldKey, newKey, lostKey] = [0, 1, 2].map(() => randomBytes(32).toString("base64")) as [string, string, string];
    const old = new Vault(oldKey), lost = new Vault(lostKey), next = new Vault(newKey);
    const ben = await Person.create(w, "rotate@example.com");
    const add = async (vault: Vault, provider: string) => {
      const a = await db.providerAccount.create({ data: { userId: ben.id, providerId: provider, label: "x" } });
      return db.providerAccount.update({ where: { id: a.id }, data: vault.seal("credential", `secret-${provider}`, `${a.id}:${provider}`) });
    };
    const broken = await add(lost, "groq"), fine = await add(old, "openai");
    const others = await db.providerAccount.findMany({ where: { id: { notIn: [broken.id, fine.id] } } });
    const run = await new Promise<{ code: number; text: string }>((done) => execFile("npx", ["tsx", join(import.meta.dirname, "../../src/cli.ts"), "keys", "rotate"], {
      env: { ...process.env, DATABASE_URL: TEST_DB, ROUTEDOCK_MASTER_KEY: newKey, ROUTEDOCK_MASTER_KEY_PREVIOUS: oldKey, ROUTEDOCK_PUBLIC_URL: "http://localhost:3100", ROUTEDOCK_GATEWAY_URL: "http://localhost:4100" },
    }, (e, out, err) => done({ code: typeof e?.code === "number" ? e.code : 0, text: out + err })));
    expect(run.code, run.text).toBe(1);
    expect(run.text).toContain(broken.id);
    expect(run.text).not.toContain("secret-");
    const after = await db.providerAccount.findUniqueOrThrow({ where: { id: fine.id } });
    expect(next.open("credential", { ciphertext: after.ciphertext!, nonce: after.nonce!, authTag: after.authTag!, keyVersion: after.keyVersion! }, `${fine.id}:openai`)).toBe("secret-openai");
    expect(await db.providerAccount.findMany({ where: { id: { in: others.map((o) => o.id) } }, orderBy: { id: "asc" } })).toEqual(others.sort((a, b) => (a.id < b.id ? -1 : 1)));
  });
});

describe("secrets", () => {
  it("no key appears in any answer, log line or table", async () => {
    // The mock repeats the credential in its error messages, as some providers do.
    for (const m of Object.values(MODELS)) { const t = await (await post(chat(m, "[[status:400]]"))).text(); expect(t).not.toContain(GOOD_KEY); }
    const pages = await Promise.all(["/api/provider-accounts", "/api/keys", "/api/dashboard", "/api/requests", "/api/providers"].map((p) => ana.call("GET", p)));
    const db = w.server.ctx.db;
    const tables = JSON.stringify(await Promise.all([db.providerAccount.findMany(), db.aPIKey.findMany(), db.requestLog.findMany(), db.auditLog.findMany(), db.healthCheck.findMany()]), (_k, v) => (typeof v === "bigint" ? Number(v) : v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : v));
    for (const text of [w.log.join(""), tables, ...pages.map((p) => p.text)]) { expect(text).not.toContain(GOOD_KEY); expect(text).not.toContain(key.secret); }
  });
});
