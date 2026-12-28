/** The server for browser tests: a database of its own, and mock providers instead of real ones. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyModels, syncProviders } from "@routedock/registry";
import type { IncomingModel } from "@routedock/registry";
import { startMockProviders } from "@routedock/mock-providers";
import { loadConfig } from "../apps/server/src/config";
import { buildServer } from "../apps/server/src/server";

const DATABASE_URL = process.env["ROUTEDOCK_E2E_DATABASE_URL"] ?? "postgresql://routedock@127.0.0.1:54329/routedock_e2e";
if (!new URL(DATABASE_URL).pathname.includes("e2e")) throw new Error("The browser tests erase their database, so its name must contain \"e2e\".");
const keep = process.env["E2E_KEEP_DATA"] === "1";
const cwd = join(import.meta.dirname, "../packages/db"), env = { ...process.env, DATABASE_URL };
if (!keep) {
  execFileSync("npx", ["prisma", "db", "execute", "--stdin"], { cwd, env, input: "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;" });
  execFileSync("npx", ["prisma", "migrate", "deploy"], { cwd, env, stdio: "ignore" });
}
const mock = await startMockProviders(4298);
const server = await buildServer(loadConfig({
  DATABASE_URL, ROUTEDOCK_MASTER_KEY: Buffer.alloc(32, 7).toString("base64"), ROUTEDOCK_PUBLIC_URL: "http://localhost:3199", ROUTEDOCK_GATEWAY_URL: "http://localhost:4199", ROUTEDOCK_PORT: "4199", ROUTEDOCK_SYNC_ON_START: "off",
  ROUTEDOCK_ALLOWED_PRIVATE_HOSTS: "127.0.0.1:4298,localhost:4298", ROUTEDOCK_PROVIDER_BASE_URLS: JSON.stringify(mock.bases), ROUTEDOCK_LOG_LEVEL: process.env["E2E_LOG"] ?? "warn",
}));
if (!keep) {
  await syncProviders(server.ctx.db);
  const usd = (input: string, output: string, cached: string) => [{ component: "cache_read" as const, amountUsd: cached, unit: "per_1m_tokens" as const }, { component: "input" as const, amountUsd: input, unit: "per_1m_tokens" as const }, { component: "output" as const, amountUsd: output, unit: "per_1m_tokens" as const }];
  const add = (providerId: "openai" | "anthropic" | "gemini" | "deepseek", models: IncomingModel[], tier: "official_docs" | "aggregator" = "official_docs") => applyModels(server.ctx.db, { source: `e2e:${providerId}`, providerId, tier, sourceUrl: "https://example.com/docs", models, authoritative: false });
  const base = { inputModalities: ["text"], outputModalities: ["text"], contextWindow: 200_000, maxOutputTokens: 8000 };
  await add("openai", [{ ...base, providerModelId: "mock-gpt", name: "Mock GPT", popularityRank: 1, capabilities: { tools: "supported", streaming: "supported", vision: "supported", coding: "supported" }, prices: usd("2", "10", "0.2") }]);
  await add("anthropic", [{ ...base, providerModelId: "claude-mock", name: "Claude Mock", popularityRank: 2, contextWindow: 1_000_000, capabilities: { tools: "supported", streaming: "supported", reasoning: "supported" }, prices: usd("4", "20", "0.4") }]);
  await add("gemini", [{ providerModelId: "gemini-mock", name: "Gemini Mock" }]);
  await add("deepseek", [{ ...base, providerModelId: "deepseek-mock", name: "DeepSeek Mock", capabilities: { tools: "supported", streaming: "supported" }, prices: [...usd("0.3", "1.2", "0.03"), { component: "input", amountUsd: "0.15", unit: "per_1m_tokens", conditions: { utcStart: "16:00", utcEnd: "00:00" } }] }], "aggregator");
}
await server.app.listen({ host: "127.0.0.1", port: 4199 });
await server.setup.announce();
mkdirSync(join(import.meta.dirname, "../test-results"), { recursive: true });
writeFileSync(join(import.meta.dirname, "../test-results/.setup-token"), server.setup.value ?? "");
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { void server.close().then(() => mock.close()).then(() => process.exit(0)); });
