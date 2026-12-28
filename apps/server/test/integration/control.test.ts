import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyModels, syncReviewed } from "@routedock/registry";
import { combineStatus } from "../../src/services/health";
import { providerStatuses } from "../../src/services/health";
import { cleanUp, Worker } from "../../src/worker";
import { addModels, facts, GOOD_KEY, ORIGIN, PASSWORD, Person, startWorld, until, v1 } from "./helpers";
import type { World } from "./helpers";

let w: World, root: Person, ana: Person, ben: Person;
const db = () => w.server.ctx.db;
const modelId = async (name: string) => (await db().model.findFirstOrThrow({ where: { providerModelId: name } })).id;
const list = async (query: string, who = ana) => (await who.call("GET", `/api/models?${query}`)).json;
const names = async (query: string) => (await list(query)).items.map((m: any) => m.modelId);

beforeAll(async () => {
  w = await startWorld();
  const token = await (async () => { const original = process.stdout.write.bind(process.stdout); let text = ""; process.stdout.write = ((s: string) => { text += s; return true; }) as never; try { await w.server.setup.announce(); } finally { process.stdout.write = original; } return /token=(\S+)/.exec(text)![1]!; })();
  const anyone = new Person(w, "", "");
  expect((await anyone.call("GET", "/api/session")).json).toEqual({ user: null, setupRequired: true });
  const admin = { name: "Root", email: "root@example.com", password: PASSWORD };
  expect((await anyone.call("POST", "/api/setup", { ...admin, token: "wrong" })).status).toBe(403);
  expect((await anyone.call("POST", "/api/setup", { ...admin, token, password: "short" })).json.error.fields.password).toMatch(/12/);
  expect((await anyone.call("POST", "/api/setup", { ...admin, token })).status).toBe(204);
  expect((await anyone.call("POST", "/api/setup", { ...admin, token })).status).toBe(409);
  root = await Person.create(w, "root2@example.com", "admin");
  ana = await Person.create(w, "ana@example.com");
  ben = await Person.create(w, "ben@example.com");
  await addModels(w, "openai", [
    facts("alpha", { familyKey: "x/alpha", capabilities: { tools: "supported", vision: "supported", streaming: "supported", coding: "supported" }, contextWindow: 1_000_000, prices: [{ component: "input", amountUsd: "5", unit: "per_1m_tokens" }, { component: "output", amountUsd: "20", unit: "per_1m_tokens" }] }),
    facts("beta", { capabilities: { tools: "unsupported" }, contextWindow: 32_000, prices: [{ component: "input", amountUsd: "0.5", unit: "per_1m_tokens" }, { component: "output", amountUsd: "1", unit: "per_1m_tokens" }] }),
    { providerModelId: "gamma", name: "Gamma" },
  ]);
  await addModels(w, "openrouter", [
    facts("vendor/alpha", { familyKey: "x/alpha", popularityRank: 1 }),
    facts("vendor/free", { familyKey: "x/free", popularityRank: 2, capabilities: { tools: "supported" }, prices: [{ component: "input", amountUsd: "0", unit: "per_1m_tokens" }, { component: "output", amountUsd: "0", unit: "per_1m_tokens" }] }),
    { providerModelId: "vendor/router", name: "Router", prices: [{ component: "input", amountUsd: null, unit: "per_1m_tokens" }] },
  ]);
});
afterAll(() => w.close());

describe("discovery", () => {
  it("never shows a model without a price as free or cheapest", async () => {
    expect(await names("price=free")).toEqual(["vendor/free"]);
    const cheapest = await names("sort=price");
    expect(cheapest[0]).toBe("vendor/free");
    expect(cheapest.slice(-2).sort()).toEqual(["gamma", "vendor/router"]);
    const router = (await list("q=vendor/router")).items[0];
    expect(router).toMatchObject({ inputPrice: null, priceVariable: true, contextWindow: null });
  });
  it("says how many models a filter hid because a value is unknown, and can include them", async () => {
    const strict = await list("capability=tools");
    expect(strict.items.map((m: any) => m.modelId).sort()).toEqual(["alpha", "vendor/alpha", "vendor/free"]);
    expect(strict.hiddenUnknown).toBe(2);
    expect((await names("capability=tools&includeUnknown=true")).sort()).toEqual(["alpha", "gamma", "vendor/alpha", "vendor/free", "vendor/router"]);
  });
  it("a picker can include models whose output type is unknown", async () => {
    expect((await names("outputModality=text&provider=openai")).sort()).toEqual(["alpha", "beta"]);
    expect((await names("outputModality=text&provider=openai&includeUnknown=true")).sort()).toEqual(["alpha", "beta", "gamma"]);
  });
  it("filters by prices, context and provider", async () => {
    expect(await names("maxInputPrice=1&maxOutputPrice=1&provider=openai")).toEqual(["beta"]);
    expect(await names("minContext=500000")).toEqual(["alpha"]);
    expect((await names("maxInputPrice=2&provider=openai&includeUnknown=1")).sort()).toEqual(["beta", "gamma"]);
    expect((await list("price=paid")).total).toBe(3);
  });
  it("searches name, identifier, provider, family and capability together", async () => {
    expect((await names("q=openrouter free"))).toEqual(["vendor/free"]);
    expect((await names("q=x/alpha")).sort()).toEqual(["alpha", "vendor/alpha"]);
    expect(await names("q=vision")).toEqual(["alpha"]);
    expect(await names("q=100%25_nothing")).toEqual([]);
  });
  it("sorts by popularity, context and best match", async () => {
    expect((await names("sort=popular")).slice(0, 3).sort()).toEqual(["alpha", "vendor/alpha", "vendor/free"]);
    expect((await names("sort=context"))[0]).toBe("alpha");
    const match = await list("sort=match&capability=tools,vision,coding");
    expect(match.items[0]).toMatchObject({ modelId: "alpha", matchCount: 3 });
    expect(match.total).toBe(6);
  });
  it("pages without repeating, counts facets and tolerates odd input", async () => {
    const one = await list("limit=4&sort=name"), two = await list("limit=4&sort=name&cursor=4");
    expect(new Set([...one.items, ...two.items].map((m: any) => m.id)).size).toBe(6);
    expect([one.nextCursor, two.nextCursor]).toEqual([4, null]);
    expect(one.facets.provider).toMatchObject({ openai: 3, openrouter: 3 });
    expect((await ana.call("GET", "/api/models?sort=evil&limit=-5&price=x")).status).toBe(200);
    expect((await ana.call("GET", "/api/models?provider=evil")).status).toBe(400);
  });
  it("gives every value a source and links the same model elsewhere", async () => {
    const m = (await ana.call("GET", `/api/models/${await modelId("alpha")}`)).json;
    expect(m.provenance.contextWindow).toMatchObject({ source: "official_docs", sourceUrl: "https://example.com/models" });
    expect(m.prices[0].provenance.verifiedAt).toBeTruthy();
    expect(m.siblings.map((s: any) => s.modelId)).toEqual(["vendor/alpha"]);
    expect(m.formats).toEqual(["chat_completions", "responses"]);
    expect(m.availability).toBe("unknown");
  });
  it("compares up to four models in the order given", async () => {
    const ids = [await modelId("beta"), await modelId("alpha")];
    expect((await ana.call("GET", `/api/compare?ids=${ids.join(",")}`)).json.map((m: any) => m.modelId)).toEqual(["beta", "alpha"]);
    expect((await ana.call("GET", `/api/compare?ids=${Array.from({ length: 5 }, () => crypto.randomUUID()).join(",")}`)).status).toBe(400);
  });
  it("keeps favourites and recent models per user", async () => {
    await ana.call("PUT", `/api/favorites/${await modelId("beta")}`);
    expect(await names("favorites=true")).toEqual(["beta"]);
    expect((await list("favorites=true", ben)).total).toBe(0);
    expect((await ana.call("GET", "/api/dashboard")).json.recent[0].modelId).toBe("alpha");
    await ana.call("DELETE", `/api/favorites/${await modelId("beta")}`);
    expect((await list("favorites=true")).total).toBe(0);
  });
});

describe("catalog updates", () => {
  const price = (input: string) => [{ component: "input" as const, amountUsd: input, unit: "per_1m_tokens" as const }, { component: "output" as const, amountUsd: "10", unit: "per_1m_tokens" as const }];
  const m = (id: string, input: string, ctx = 100_000) => facts(id, { prices: price(input), contextWindow: ctx });
  const run = (models: ReturnType<typeof m>[], more = {}) => addModels(w, "groq", models, { tier: "official_api", ...more });
  it("applies normal price changes and keeps the history", async () => {
    await run([m("p1", "1")]);
    await run([m("p1", "1.2")]);
    const id = await modelId("p1");
    expect((await list("q=p1")).items[0].inputPrice).toBe("1.2");
    const history = (await ana.call("GET", `/api/models/${id}/price-history`)).json.filter((p: any) => p.component === "input");
    expect(history.map((p: any) => [p.amountUsd, p.effectiveTo === null])).toEqual([["1.2", true], ["1", false]]);
  });
  it("holds a suspicious change until an administrator decides, once", async () => {
    expect((await run([m("p1", "9")])).queued).toBe(1);
    expect((await run([m("p1", "9")])).queued).toBe(0);
    expect((await list("q=p1")).items[0].inputPrice).toBe("1.2");
    expect((await ana.call("GET", "/api/admin/reviews")).status).toBe(403);
    const [review] = (await root.call("GET", "/api/admin/reviews")).json.filter((r: any) => r.field === "price.input");
    expect(review).toMatchObject({ currentValue: "1.2", proposedValue: "9", reason: expect.stringContaining("50%") });
    expect((await root.call("POST", `/api/admin/reviews/${review.id}/resolve`, { action: "accept" })).status).toBe(204);
    expect((await list("q=p1")).items[0].inputPrice).toBe("9");
    expect((await run([m("p1", "9")])).queued).toBe(0);
  });
  it("a price the source no longer states becomes unknown, and other sources' prices stay", async () => {
    const row = async () => (await list("q=was-zero")).items[0];
    const zero = [{ component: "input", amountUsd: "0", unit: "per_1m_tokens" }, { component: "output", amountUsd: "0", unit: "per_1m_tokens" }] as const;
    await addModels(w, "openrouter", [facts("vendor/was-zero", { prices: [...zero] })]);
    await addModels(w, "openrouter", [facts("vendor/was-zero", { prices: [] })], { tier: "aggregator" });
    expect(await row()).toMatchObject({ inputPrice: "0", outputPrice: "0" });
    await addModels(w, "openrouter", [facts("vendor/was-zero", { prices: [] })]);
    expect(await row()).toMatchObject({ inputPrice: null, outputPrice: null, priceVariable: false });
    expect(await names("price=free")).not.toContain("vendor/was-zero");
    await db().model.deleteMany({ where: { providerModelId: "vendor/was-zero" } });
  });
  it("queues a smaller context window, and an override survives the next update", async () => {
    await run([m("p1", "9", 50_000)]);
    const [review] = (await root.call("GET", "/api/admin/reviews")).json.filter((r: any) => r.field === "contextWindow");
    expect((await root.call("POST", `/api/admin/reviews/${review.id}/resolve`, { action: "override", value: 80_000, sourceUrl: "http://insecure.example" })).status).toBe(400);
    await root.call("POST", `/api/admin/reviews/${review.id}/resolve`, { action: "override", value: 80_000, sourceUrl: "https://example.com/limits" });
    await run([m("p1", "9", 100_000)]);
    expect((await list("q=p1")).items[0].contextWindow).toBe(80_000);
  });
  it("a less trusted source fills gaps and never replaces", async () => {
    await addModels(w, "openai", [facts("gamma", { contextWindow: 5000, name: "Other name" })], { tier: "aggregator", sourceUrl: "https://models.dev" });
    expect((await list("q=gamma")).items[0]).toMatchObject({ name: "Gamma", contextWindow: 5000, provenance: { contextWindow: { source: "aggregator" } } });
  });
  it("removes a model only after it is missing twice, and holds mass removals", async () => {
    const all = Array.from({ length: 30 }, (_, i) => m(`bulk-${i}`, "1"));
    const complete = { authoritative: true, tier: "official_api" as const };
    await addModels(w, "deepseek", all, complete);
    await addModels(w, "deepseek", all.slice(1), complete);
    expect((await names("q=bulk-0"))).toEqual(["bulk-0"]);
    await addModels(w, "deepseek", all.slice(1), complete);
    expect((await names("q=bulk-0"))).toEqual([]);
    expect((await addModels(w, "deepseek", all.slice(20), complete)).status).toBe("held");
    expect((await list("q=bulk-&provider=deepseek")).total).toBe(29);
    await addModels(w, "deepseek", all, complete);
    expect((await names("q=bulk-0"))).toEqual(["bulk-0"]);
  });
  describe("models that a provider removed", () => {
    const state = async (id: string) => (await db().model.findFirstOrThrow({ where: { providerModelId: id } })).lifecycle;
    const api = { tier: "official_api", authoritative: true } as const, other = { tier: "aggregator", authoritative: true, source: "test:other" } as const;
    const many = Array.from({ length: 12 }, (_, i) => facts(`stay-${i}`));
    afterAll(() => db().model.deleteMany({ where: { OR: [{ providerModelId: { startsWith: "stay-" } }, { providerModelId: { startsWith: "leave" } }] } }));

    it("leave when the provider's public list drops them, even if another source still names them", async () => {
      const both = [...many, facts("leave-public")];
      await addModels(w, "openrouter", both, api);
      for (let i = 0; i < 2; i++) { await addModels(w, "openrouter", many, api); await addModels(w, "openrouter", both, other); }
      expect(await state("leave-public")).toBe("delisted");
      await addModels(w, "openrouter", both, api);
      expect(await state("leave-public")).toBe("active");
    });
    it("leave when no account and no other source lists them, and can come back", async () => {
      await addModels(w, "gemini", [...many, facts("leave-keyed"), facts("leave-not")], { tier: "official_api" });
      const account = await db().providerAccount.create({ data: { userId: ana.id, providerId: "gemini", label: "x" } });
      await db().accountModel.create({ data: { accountId: account.id, modelId: await modelId("leave-not"), lastSeenAt: new Date() } });
      await addModels(w, "gemini", many, other);
      expect(await state("leave-keyed")).toBe("active");
      await addModels(w, "gemini", many, other);
      expect(await state("leave-keyed")).toBe("delisted");
      expect(await state("leave-not")).toBe("active"); // an account still sees it
      await addModels(w, "gemini", [...many, facts("leave-keyed")], other);
      expect(await state("leave-keyed")).toBe("active");
      await db().providerAccount.delete({ where: { id: account.id } });
    });
    it("leave at once when an administrator accepts a mass removal, but never more than was accepted", async () => {
      const source = "models.dev:anthropic", input = { tier: "aggregator", authoritative: true, source } as const;
      const all = Array.from({ length: 20 }, (_, i) => facts(`leave-mass-${i}`));
      await addModels(w, "anthropic", all, input);
      expect((await addModels(w, "anthropic", all.slice(10), input)).status).toBe("held");
      const review = (await root.call("GET", "/api/admin/reviews")).json.find((r: any) => r.field === "catalog" && r.provider === "anthropic");
      expect((await root.call("POST", `/api/admin/reviews/${review.id}/resolve`, { action: "accept" })).status).toBeLessThan(300);
      expect((await addModels(w, "anthropic", [], input)).status).toBe("held");
      expect((await addModels(w, "anthropic", all.slice(10), input)).status).toBe("ok");
      expect(await state("leave-mass-0")).toBe("delisted");
      expect(await state("leave-mass-15")).toBe("active");
      expect((await addModels(w, "anthropic", all.slice(10), input)).status).toBe("ok");
    });
  });
  it("two updates that add the same model at once both succeed", async () => {
    const same = Array.from({ length: 30 }, (_, i) => facts(`race-${i}`));
    const results = await Promise.all([0, 1, 2].map((i) => addModels(w, "groq", same, { source: `race:${i}` })));
    expect(results.map((r) => r.status)).toEqual(["ok", "ok", "ok"]);
    expect(await db().model.deleteMany({ where: { providerModelId: { startsWith: "race-" } } })).toEqual({ count: 30 });
  });
  it("an alias follows the model it now names", async () => {
    await addModels(w, "groq", [facts("alias-old", { aliases: ["newest"] }), facts("alias-new")]);
    await addModels(w, "groq", [facts("alias-old"), facts("alias-new", { aliases: ["newest"] })]);
    expect((await db().modelAlias.findMany({ where: { alias: "newest" }, include: { model: true } })).map((a) => a.model.providerModelId)).toEqual(["alias-new"]);
    await db().model.deleteMany({ where: { providerModelId: { startsWith: "alias-" } } });
  });
  it("updates on schedule even when the update at start is off", async () => {
    const last = async () => Number((await db().setting.findUnique({ where: { key: "last:catalog" } }))?.value ?? 0);
    const quiet = new Worker({ ...w.server.ctx, http: { trusted: () => Promise.reject(new Error("offline")) } as never }, false);
    await db().setting.deleteMany({ where: { key: "last:catalog" } });
    await quiet.run();
    expect(await last()).toBe(0);
    const later = Date.now() + 8 * 86_400_000;
    await quiet.run(later);
    expect(await last()).toBe(later);
    await db().setting.deleteMany({ where: { key: { startsWith: "last:" } } });
    await db().healthCheck.deleteMany();
  });
  it("loads the reviewed files", async () => {
    expect((await syncReviewed(db(), join(import.meta.dirname, "../../../../catalog/providers")))?.status).toBe("ok");
    const flash = (await list("q=deepseek-flash&provider=deepseek")).items[0];
    expect(flash).toMatchObject({ inputPrice: "0.15", hasConditionalPrice: true, priceProvenance: { source: "official_docs" } });
  });
});

describe("input", () => {
  it("explains mistakes in plain words", async () => {
    const message = async (query: string) => { const r = await ana.call("GET", `/api/models?${query}`); return [r.status, r.json.error?.message]; };
    expect(await message("minContext=abc")).toEqual([400, "Check these values. min context: Must be a number."]);
    expect((await ana.call("POST", "/api/keys", { name: "", rpmLimit: -1 })).json.error.fields.name).toBe("Enter a value");
    expect((await ana.call("POST", "/api/provider-accounts", { provider: "ollama", label: "x", baseUrl: "nonsense" })).json.error.fields.baseUrl).toMatch(/full web address/);
  });
  it("refuses a character the database cannot store", async () => {
    expect((await ana.call("GET", "/api/models?q=%00")).status).toBe(400);
    expect((await ana.call("POST", "/api/keys", { name: "a\u0000b" })).status).toBe(400);
  });
});

describe("accounts", () => {
  it("explains what is wrong and never returns the credential", async () => {
    const bad = await ana.connect("groq", { credential: "wrong-credential-value-9876" });
    expect(bad).toMatchObject({ status: "needs_attention", lastFour: "9876", statusMessage: expect.stringContaining("did not accept this key") });
    expect(JSON.stringify(bad)).not.toContain("wrong-credential");
    const fixed = await ana.call("PATCH", `/api/provider-accounts/${bad.id}`, { credential: GOOD_KEY });
    expect(fixed.json).toMatchObject({ status: "connected", lastFour: "7890" });
    // The wrong key was the user's problem, so the provider is not reported as down.
    expect((await ana.call("GET", "/api/providers")).json.find((p: any) => p.id === "groq").status.status).toBe("operational");
  });
  it("one user's Ollama says nothing about another's", async () => {
    const mine = await ben.connect("ollama");
    await db().healthCheck.createMany({ data: [0, 1].map(() => ({ providerId: "ollama", providerAccountId: mine.id, kind: "account", result: "unavailable" })) });
    expect((await providerStatuses(w.server.ctx, ben.id)).get("ollama")!.status).toBe("unavailable");
    expect((await providerStatuses(w.server.ctx, ana.id)).get("ollama")!.status).toBe("unknown");
    await ben.call("DELETE", `/api/provider-accounts/${mine.id}`);
  });
  it("a credential that cannot be decrypted is not counted as a working provider", async () => {
    const a = await ben.connect("groq");
    await db().healthCheck.deleteMany({ where: { providerAccountId: a.id } });
    await db().providerAccount.update({ where: { id: a.id }, data: { keyVersion: "00000000" } });
    expect((await ben.call("POST", `/api/provider-accounts/${a.id}/test`)).json).toMatchObject({ status: "needs_attention", statusMessage: expect.stringContaining("different master key") });
    expect(await db().healthCheck.count({ where: { providerAccountId: a.id } })).toBe(0);
    await ben.call("DELETE", `/api/provider-accounts/${a.id}`);
  });
  it("two first connections at once both work, and one becomes the default", async () => {
    const both = await Promise.all([ben.connect("deepseek", { label: "One" }), ben.connect("deepseek", { label: "Two" })]);
    expect(both.map((a) => a.isDefault).sort()).toEqual([false, true]);
    for (const a of both) await ben.call("DELETE", `/api/provider-accounts/${a.id}`);
  });
  it("stores credentials encrypted", async () => {
    const row = await db().providerAccount.findFirstOrThrow({ where: { providerId: "groq" } });
    expect(Buffer.from(row.ciphertext!).toString("latin1")).not.toContain("test-key");
  });
  it("keeps exactly one default per provider", async () => {
    const second = await ana.connect("groq", { label: "Second" });
    expect(second.isDefault).toBe(false);
    await ana.call("PUT", `/api/provider-accounts/${second.id}/default`);
    const mine = async () => (await ana.call("GET", "/api/provider-accounts")).json.filter((a: any) => a.provider.id === "groq");
    expect((await mine()).filter((a: any) => a.isDefault).map((a: any) => a.id)).toEqual([second.id]);
    await ana.call("DELETE", `/api/provider-accounts/${second.id}`);
    expect((await mine()).filter((a: any) => a.isDefault)).toHaveLength(1);
  });
  it("an assigned account wins over the default, and one pinned to a key wins over both", async () => {
    const first = await ana.connect("openai", { label: "First" }), second = await ana.connect("openai", { label: "Second" }), third = await ana.connect("openai", { label: "Third" });
    const used = async (secret: string) => { const r = await v1(w, secret, "/v1/chat/completions", { model: "openai/mock-gpt", messages: [{ role: "user", content: "Hi" }] }); await r.text(); return r.headers.get("x-routedock-account"); };
    const plain = await ana.key(), pinned = await ana.key({ providerAccountId: third.id });
    const id = await modelId("mock-gpt");
    expect(await used(plain.secret)).toBe("First");
    expect((await ana.call("PUT", `/api/models/${id}/account`, { accountId: second.id })).status).toBe(204);
    expect(await used(plain.secret)).toBe("Second");
    expect(await used(pinned.secret)).toBe("Third");
    expect((await ana.call("GET", "/api/provider-accounts")).json.find((a: any) => a.id === second.id).assignedModels[0].id).toBe(id);
    await ana.call("DELETE", `/api/provider-accounts/${second.id}`);
    expect(await used(plain.secret)).toBe("First");
    void first;
  });
  it("shows fine-tuned and local models only to their owner", async () => {
    await ana.connect("ollama");
    expect((await names("q=ft:"))).toEqual(["ft:mock-gpt:acme::1"]);
    expect((await list("price=local")).items[0]).toMatchObject({ modelId: "local-mock:latest", local: true, servingContextLength: 16_384 });
    expect((await list("q=ft:", ben)).total + (await list("price=local", ben)).total).toBe(0);
    const id = await modelId("ft:mock-gpt:acme::1");
    for (const p of [`/api/models/${id}`, `/api/models/${id}/price-history`]) expect((await ben.call("GET", p)).status).toBe(404);
    expect((await ben.call("PUT", `/api/favorites/${id}`)).status).toBe(404);
  });
  it.each(["http://169.254.169.254/", "http://127.0.0.1:1/", "http://10.0.0.8:11434", "http://localhost:5432"])("refuses %s as an Ollama address", async (baseUrl) => {
    const r = await ana.call("POST", "/api/provider-accounts", { provider: "ollama", label: "x", baseUrl });
    expect(r.status).toBe(400);
    expect(r.json.error.fields.baseUrl).toBeTruthy();
  });
  it("ignores an address for providers with a fixed one", async () => {
    const a = await ben.connect("groq", { baseUrl: "http://attacker.example/" });
    expect(a).toMatchObject({ baseUrl: null, status: "connected" });
  });
});

describe("access", () => {
  it("another user's things do not exist", async () => {
    const account = (await ana.call("GET", "/api/provider-accounts")).json[0], key = await ana.key();
    const c = (await ana.call("POST", "/api/harness-connections", { harnessId: "opencode", modelId: await modelId("mock-gpt") })).json.connection;
    const tries: [string, string, unknown?][] = [
      ["PATCH", `/api/provider-accounts/${account.id}`, { label: "mine" }], ["DELETE", `/api/provider-accounts/${account.id}`], ["POST", `/api/provider-accounts/${account.id}/test`], ["PUT", `/api/provider-accounts/${account.id}/default`],
      ["PATCH", `/api/keys/${key.id}`, { name: "mine" }], ["DELETE", `/api/keys/${key.id}`], ["GET", `/api/harness-connections/${c.id}`], ["GET", `/api/harness-connections/${c.id}/setup`], ["GET", `/api/harness-connections/${c.id}/events`],
      ["POST", `/api/harness-connections/${c.id}/route-check`], ["DELETE", `/api/harness-connections/${c.id}`], ["POST", "/api/keys", { name: "x", providerAccountId: account.id }], ["PUT", `/api/models/${await modelId("mock-gpt")}/account`, { accountId: account.id }],
      ["POST", "/api/harnesses/opencode/check", { modelId: await modelId("mock-gpt"), providerAccountId: account.id }],
    ];
    for (const [method, path, body] of tries) expect((await ben.call(method, path, body)).status, `${method} ${path}`).toBe(404);
    expect((await ben.call("POST", "/api/playground/run", { modelId: await modelId("alpha"), providerAccountId: account.id, messages: [{ role: "user", content: "x" }] })).status).toBe(409);
  });
  it("every route needs a session, and administration needs an administrator", async () => {
    const spec = (await ana.call("GET", "/api/openapi.json")).json;
    const nobody = new Person(w, "", "");
    let checked = 0;
    for (const [path, methods] of Object.entries<any>(spec.paths)) {
      for (const [method, op] of Object.entries<any>(methods)) {
        if (op.security?.length === 0) continue;
        const url = path.replace(/\{\w+\}/g, crypto.randomUUID());
        expect((await nobody.call(method.toUpperCase(), url, method === "get" ? undefined : {})).status, `${method} ${path}`).toBe(401);
        if (path.startsWith("/api/admin")) expect((await ana.call(method.toUpperCase(), url, method === "get" ? undefined : {})).status, path).toBe(403);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
    expect((await ana.call("PATCH", "/api/settings", { retentionDays: 5 })).status).toBe(403);
  });
  it("changes must come from RouteDock's own pages", async () => {
    expect((await ana.call("POST", "/api/keys", { name: "x" }, { origin: "https://evil.example" })).status).toBe(403);
    const { cookie } = ana as unknown as { cookie: string };
    expect((await fetch(`${w.url}/api/keys`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" })).status).toBe(403);
  });
  it("sign-up is closed, other sign-in features are unreachable, and guessing is limited", async () => {
    const post = (path: string, body: object) => fetch(`${w.url}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body) });
    expect((await post("/sign-up/email", { email: "x@example.com", password: PASSWORD, name: "x" })).status).toBe(404);
    expect((await post("/admin/create-user", {})).status).toBe(404);
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await post("/sign-in/email", { email: "root@example.com", password: "wrong wrong wrong" })).status);
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(codes[10]).toBe(429);
  });
  it("nobody can make themselves an administrator", async () => {
    await ana.call("POST", "/api/auth/update-user", { name: "Ana", role: "admin" });
    expect((await ana.call("GET", "/api/session")).json.user.role).toBe("user");
  });
  it("an invitation works once", async () => {
    const { url } = (await root.call("POST", "/api/admin/invites", { email: "New@Example.com" })).json;
    const token = new URL(url).searchParams.get("token");
    const accept = () => new Person(w, "", "").call("POST", "/api/invites/accept", { token, name: "New", password: PASSWORD });
    expect((await accept()).json).toEqual({ email: "new@example.com" });
    expect((await accept()).status).toBe(400);
    const users = (await root.call("GET", "/api/admin/users")).json.users;
    const id = users.find((u: any) => u.email === "new@example.com").id;
    expect((await root.call("DELETE", `/api/admin/users/${id}`)).status).toBe(204);
    expect((await root.call("DELETE", `/api/admin/users/${root.id}`)).status).toBe(409);
  });
  it("session cookies cannot be read by scripts", async () => {
    const r = await fetch(`${w.url}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email: "ben@example.com", password: PASSWORD }) });
    expect(r.headers.getSetCookie().join()).toMatch(/HttpOnly/i);
    expect(r.headers.getSetCookie().join()).toMatch(/SameSite=Lax/i);
  });
});

describe("connecting a harness", () => {
  it("goes from check to a confirmed connection", async () => {
    const body = { modelId: await modelId("mock-gpt"), mode: "gateway", platform: "linux" };
    const check = (await ana.call("POST", "/api/harnesses/codex/check", body)).json;
    expect(check).toMatchObject({ ok: true, format: "responses" });
    const made = (await ana.call("POST", "/api/harness-connections", { ...body, harnessId: "codex" })).json;
    expect(made.connection).toMatchObject({ status: "waiting", firstRequestAt: null });
    expect(made.key.key.allowedModels).toEqual(["openai/mock-gpt"]);
    const secret = made.key.secret;
    expect(JSON.stringify(made.setup)).not.toContain(secret.slice(4, 20));
    const events = await fetch(`${w.url}/api/harness-connections/${made.connection.id}/events`, { headers: { cookie: (ana as unknown as { cookie: string }).cookie } });
    const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain("\"waiting\"");
    // A route check proves the gateway side only, so the connection stays "waiting".
    expect((await ana.call("POST", `/api/harness-connections/${made.connection.id}/route-check`)).json).toMatchObject({ ok: true });
    expect((await ana.call("GET", `/api/harness-connections/${made.connection.id}`)).json.status).toBe("waiting");
    await (await v1(w, secret, "/v1/responses", { model: "mock-gpt", store: false, stream: true, input: [{ role: "user", content: "Hi" }] })).text();
    expect((await reader.read()).value).toContain("\"working\"");
    await reader.cancel();
    await ana.call("DELETE", `/api/harness-connections/${made.connection.id}?revokeKey=true`);
    expect((await v1(w, secret, "/v1/models")).status).toBe(401);
  }, 15_000);
  it("a blocked combination gives reasons and no configuration", async () => {
    const r = (await ana.call("POST", "/api/harnesses/claude-code/generate", { modelId: await modelId("mock-gpt") })).json;
    expect(r.setup).toBeNull();
    expect(r.compatibility.issues[0].level).toBe("blocked");
    expect((await ana.call("POST", "/api/harness-connections", { harnessId: "claude-code", modelId: await modelId("mock-gpt") })).status).toBe(409);
    expect((await ana.call("POST", "/api/harnesses/roo-code/generate", { modelId: await modelId("mock-gpt") })).json.setup).toBeNull();
  });
  it("asks for an account first, except in direct mode", async () => {
    const id = await modelId("alpha");
    expect((await ben.call("POST", "/api/harnesses/opencode/check", { modelId: id })).json.issues[0]).toMatchObject({ check: "account", level: "blocked" });
    const direct = (await ben.call("POST", "/api/harnesses/opencode/generate", { modelId: id, mode: "direct" })).json;
    expect(direct.setup.files[0].content).toContain("https://api.openai.com/v1");
    expect(direct.setup.files[0].content).not.toContain("localhost");
  });
  it("tells a picker which models cannot work", async () => {
    const [a, b] = [await modelId("mock-gpt"), await modelId("vendor/alpha")];
    const r = (await ana.call("GET", `/api/harnesses/codex/check-models?ids=${a},${b}`)).json;
    expect([r[a].ok, r[b].ok]).toEqual([true, false]);
    expect(r[b].reason).toBeTruthy();
  });
});

describe("playground, usage and settings", () => {
  it("streams an answer with a summary and records it without a key", async () => {
    const r = await ana.call("POST", "/api/playground/run", { modelId: await modelId("mock-gpt"), messages: [{ role: "user", content: "[[think]] Hi" }], temperature: 0.3 });
    expect(r.text).toContain("event: start");
    expect(r.text).toContain("provider_state");
    const summary = JSON.parse(/event: summary\ndata: (.*)/.exec(r.text)![1]!);
    expect(summary).toMatchObject({ usage: { inputTokens: 100 } });
    const [last] = (await ana.call("GET", "/api/requests?limit=1")).json;
    expect(last).toMatchObject({ route: "playground", keyName: null, status: 200 });
  });
  it("reports errors before and during an answer", async () => {
    const run = async (content: string) => ana.call("POST", "/api/playground/run", { modelId: await modelId("mock-gpt"), messages: [{ role: "user", content }] });
    expect((await run("[[status:402]]")).json.error.code).toBe("provider_billing");
    const cut = await run("[[cut]]");
    expect(cut.text).toContain("invalid_provider_response");
    expect(cut.text).not.toContain("event: summary");
  });
  it("adds up usage per day, model and key", async () => {
    await until(async () => (await db().usageRecord.count()) > 0);
    const day = (await ana.call("GET", "/api/usage?days=7")).json;
    expect(day.rows).toHaveLength(7);
    expect(day.totals.requests).toBe(day.rows.reduce((n: number, r: any) => n + r.requests, 0));
    expect(day.totals.unpricedRequests).toBeGreaterThan(0);
    expect((await ana.call("GET", "/api/usage?groupBy=key")).json.rows.map((r: any) => r.label)).toContain("Playground and checks");
    expect((await ben.call("GET", "/api/usage?groupBy=model")).json.totals.requests).toBe(0);
  });
  it("saves settings and deletes old records", async () => {
    expect((await root.call("PATCH", "/api/settings", { retentionDays: 1 })).json.retentionDays).toBe(1);
    await db().requestLog.updateMany({ data: { createdAt: new Date(Date.now() - 3 * 86_400_000) } });
    const totals = await db().usageRecord.count();
    await cleanUp(w.server.ctx);
    expect(await db().requestLog.count()).toBe(0);
    expect(await db().usageRecord.count()).toBe(totals);
  });
});

describe("availability", () => {
  const now = new Date("2026-12-27T12:00:00Z"), window = 30 * 60_000;
  const c = (kind: string, result: string, minutes: number) => ({ kind, result, detail: null, latencyMs: 5, checkedAt: new Date(now.getTime() - minutes * 60_000) });
  const none = { ok: 0, failed: 0, lastOk: null, rateLimited: null };
  const status = (checks: ReturnType<typeof c>[], traffic: Parameters<typeof combineStatus>[1] = none) => combineStatus(checks, traffic, now, window).status;
  it("follows the evidence", () => {
    expect(status([])).toBe("unknown");
    expect(status([c("catalog", "operational", 5)])).toBe("operational");
    expect(status([c("status_page", "unavailable", 1), c("catalog", "operational", 1)])).toBe("unavailable");
    expect(status([c("catalog", "unavailable", 1)])).toBe("degraded");
    expect(status([c("catalog", "unavailable", 1), c("catalog", "unavailable", 16)])).toBe("unavailable");
    expect(status([c("status_page", "operational", 1)], { ...none, ok: 6, failed: 4 })).toBe("degraded");
  });
  it("never reports an old check as live", () => {
    const r = combineStatus([c("catalog", "operational", 31)], none, now, window);
    expect(r).toMatchObject({ status: "unknown", detail: expect.stringContaining("too old") });
    expect(r.lastSuccessAt).toBeTruthy();
  });
});

it("the source contains no catalog data outside the catalog", () => {
  expect(readFileSync(join(import.meta.dirname, "../../src/services/models.ts"), "utf8")).not.toMatch(/gpt-\d|claude-(opus|sonnet)|gemini-\d/);
  void applyModels;
});
