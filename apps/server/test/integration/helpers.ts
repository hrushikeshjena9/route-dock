import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { GOOD_KEY, startMockProviders } from "@routedock/mock-providers";
import type { MockServer } from "@routedock/mock-providers";
import { applyModels } from "@routedock/registry";
import type { IncomingModel } from "@routedock/registry";
import { createUser } from "../../src/auth";
import { loadConfig } from "../../src/config";
import { buildServer } from "../../src/server";
import type { Server } from "../../src/server";
import { TEST_DB } from "./global-setup";

export { GOOD_KEY };
export const ORIGIN = "http://localhost:3100";
export const PASSWORD = "correct horse battery";

export interface World {
  server: Server; mock: MockServer; url: string; log: string[];
  close(): Promise<void>;
}
export async function startWorld(env: Record<string, string> = {}): Promise<World> {
  const mock = await startMockProviders();
  const log: string[] = [];
  const server = await buildServer(loadConfig({
    DATABASE_URL: TEST_DB, ROUTEDOCK_MASTER_KEY: randomBytes(32).toString("base64"), ROUTEDOCK_PUBLIC_URL: ORIGIN, ROUTEDOCK_GATEWAY_URL: "http://localhost:4100", ROUTEDOCK_LOG_LEVEL: "debug",
    ROUTEDOCK_ALLOWED_PRIVATE_HOSTS: new URL(mock.url).host, ROUTEDOCK_PROVIDER_BASE_URLS: JSON.stringify(mock.bases), ...env,
  }), { writeLog: (l) => log.push(l) });
  await server.ctx.db.$executeRawUnsafe(`TRUNCATE "User", "Model", "ModelFamily", "RequestLog", "UsageRecord", "HealthCheck", "SyncRun", "ModelReview", "Setting", "Invite", "AuditLog" CASCADE`);
  await server.app.listen({ host: "127.0.0.1", port: 0 });
  const url = `http://127.0.0.1:${(server.app.server.address() as AddressInfo).port}`;
  return { server, mock, url, log, close: async () => { await server.close(); await mock.close(); } };
}

export class Person {
  constructor(readonly w: World, readonly id: string, private readonly cookie: string) {}
  static async create(w: World, email: string, role: "user" | "admin" = "user"): Promise<Person> {
    const id = await createUser(w.server.auth, { name: email.split("@")[0] ?? "x", email, password: PASSWORD, role });
    const res = await fetch(`${w.url}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email, password: PASSWORD }) });
    if (!res.ok) throw new Error(await res.text());
    return new Person(w, id, res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "));
  }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${this.w.url}${path}`, { method, headers: { cookie: this.cookie, origin: ORIGIN, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* streams and empty answers */ }
    return { status: res.status, headers: res.headers, text, json };
  }
  async connect(provider: string, extra: Record<string, unknown> = {}) {
    const r = await this.call("POST", "/api/provider-accounts", { provider, label: `My ${provider}`, ...(provider === "ollama" ? { baseUrl: this.w.mock.bases.ollama } : { credential: GOOD_KEY }), ...extra });
    if (r.status !== 200) throw new Error(r.text);
    return r.json;
  }
  async key(extra: Record<string, unknown> = {}): Promise<{ id: string; secret: string }> {
    const r = await this.call("POST", "/api/keys", { name: "Test key", ...extra });
    if (r.status !== 200) throw new Error(r.text);
    return { id: r.json.key.id, secret: r.json.secret };
  }
}

export async function addModels(w: World, providerId: "openai" | "anthropic" | "gemini" | "deepseek" | "groq" | "openrouter", models: IncomingModel[], extra: Partial<Parameters<typeof applyModels>[1]> = {}) {
  return applyModels(w.server.ctx.db, { source: `test:${providerId}`, providerId, tier: "official_docs", sourceUrl: "https://example.com/models", models, authoritative: false, ...extra });
}
export const facts = (id: string, more: Partial<IncomingModel> = {}): IncomingModel => ({
  providerModelId: id, name: id, contextWindow: 200_000, maxOutputTokens: 8000, inputModalities: ["text"], outputModalities: ["text"], capabilities: { tools: "supported", streaming: "supported", reasoning: "supported" },
  prices: [{ component: "input", amountUsd: "2", unit: "per_1m_tokens" }, { component: "output", amountUsd: "10", unit: "per_1m_tokens" }, { component: "cache_read", amountUsd: "0.2", unit: "per_1m_tokens" }], ...more,
});

export async function v1(w: World, secret: string, path: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) {
  return fetch(`${w.url}${path}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${secret}`, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(signal ? { signal } : {}) });
}
export const until = async <T>(read: () => Promise<T | null | undefined | false>, ms = 5000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) { const v = await read(); if (v) return v; }
  throw new Error("Timed out waiting");
};
