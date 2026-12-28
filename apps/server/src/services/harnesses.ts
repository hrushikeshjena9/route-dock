import type { z } from "zod";
import type { ApiFormat, Capability, CompatibilityResult, ConnectionDto, ConnectionMode, createConnectionSchema, CreatedKeyDto, GenerateDto, HarnessDto, harnessSelectionSchema, Platform, ProviderId, Support } from "@routedock/contracts";
import { parseChatRequest } from "@routedock/core";
import type { Prisma } from "@routedock/db";
import type { HarnessInput } from "@routedock/harnesses";
import { checkCompatibility, generateSetup, harnessById, HARNESSES } from "@routedock/harnesses";
import { PROVIDERS } from "@routedock/providers";
import { ApiFault, notFound } from "../api";
import type { Ctx } from "../app-context";
import { baseUrlOf } from "../app-context";
import { startChat } from "../gateway/chat";
import { createKey } from "./keys";
import { gatewayFormats, visibleTo } from "./models";
import { audit } from "./settings";

const STALE_MS = 60 * 86_400_000;

export function harnessDto(h: (typeof HARNESSES)[number]): HarnessDto {
  const m = h.manifest;
  return {
    id: m.id, name: m.name, formerNames: m.formerNames, kind: m.kind, summary: m.summary, lifecycle: m.lifecycle, statusNote: m.statusNote, support: m.support, platforms: m.platforms, configMethod: m.configMethod,
    apiFormats: m.apiFormats, endpoint: m.endpoint, modelIdNotes: m.modelId.notes, apiKey: m.apiKey, files: m.files, docs: m.docs, installUrl: m.installUrl, limitations: m.limitations, testedVersions: m.testedVersions,
    docsStale: m.docs.some((d) => Date.now() - Date.parse(d.checkedAt) > STALE_MS),
  };
}
export const listHarnesses = () => HARNESSES.map(harnessDto);
export function getHarness(id: string) {
  const h = harnessById(id);
  if (!h) throw notFound("This harness");
  return h;
}

/** The code is the source of truth. Rows exist so connections can refer to a harness. */
export async function syncHarnesses(ctx: Ctx): Promise<void> {
  for (const { manifest: m } of HARNESSES) {
    const row = { name: m.name, kind: m.kind, lifecycle: m.lifecycle };
    await ctx.db.harness.upsert({ where: { id: m.id }, create: { id: m.id, ...row }, update: row });
    const adapter = { supportLevel: m.support, manifest: JSON.parse(JSON.stringify(m)) as Prisma.InputJsonValue, docsCheckedAt: new Date(m.docs[0]?.checkedAt ?? 0), testedVersions: m.testedVersions };
    await ctx.db.harnessAdapter.upsert({ where: { harnessId_version: { harnessId: m.id, version: "1" } }, create: { harnessId: m.id, version: "1", ...adapter }, update: adapter });
  }
}

type Selection = z.infer<typeof harnessSelectionSchema>;
async function inputFor(ctx: Ctx, userId: string, s: Selection): Promise<HarnessInput> {
  const m = await ctx.db.model.findFirst({ where: { AND: [visibleTo(userId), { id: s.modelId }] }, include: { capabilities: true } });
  if (!m) throw notFound("This model");
  const account = s.providerAccountId ? await ctx.db.providerAccount.findFirst({ where: { id: s.providerAccountId, userId } }) : null;
  if (s.providerAccountId && !account) throw notFound("This account");
  if (account && account.providerId !== m.providerId) throw new ApiFault(400, "invalid_input", "The account belongs to a different provider than the model.");
  const p = PROVIDERS[m.providerId as ProviderId];
  const origin = ctx.config.ROUTEDOCK_GATEWAY_URL;
  const direct = p.local ? [{ format: "chat_completions" as const, baseUrl: `${account?.baseUrl ?? baseUrlOf(ctx, p.id, null)}/v1` }] : p.directFormats;
  const contextWindow = p.local ? (account?.contextLength ?? m.servingContextLength ?? m.contextWindow) : m.contextWindow;
  return {
    mode: s.mode, platform: s.platform, origin, providerKeyVariable: p.envVar, reasoningCache: ctx.config.ROUTEDOCK_REASONING_CACHE,
    endpoints: s.mode === "direct" ? direct : gatewayFormats(p.id).map((format: ApiFormat) => ({ format, baseUrl: format === "messages" ? origin : `${origin}/v1` })),
    model: {
      id: s.mode === "direct" ? m.providerModelId : `${m.providerId}/${m.providerModelId}`, providerModelId: m.providerModelId, providerId: p.id, providerName: p.name, name: m.name,
      contextWindow, maxOutputTokens: m.maxOutputTokens, inputModalities: m.inputModalities, lifecycle: m.lifecycle,
      capabilities: Object.fromEntries(m.capabilities.map((c) => [c.capability, c.support])) as Partial<Record<Capability, Support>>,
    },
  };
}

async function withAccountCheck(ctx: Ctx, userId: string, s: Selection, input: HarnessInput, r: CompatibilityResult): Promise<CompatibilityResult> {
  if (s.mode === "direct" || !PROVIDERS[input.model.providerId].gateway) return r;
  const accounts = await ctx.db.providerAccount.findMany({ where: { userId, providerId: input.model.providerId, ...(s.providerAccountId ? { id: s.providerAccountId } : {}) } });
  const name = input.model.providerName;
  if (!accounts.length) return { ...r, ok: false, issues: [{ level: "blocked", check: "account", title: `Connect your ${name} account first`, detail: `Requests go through your own ${name} account. Add it under Providers.` }, ...r.issues] };
  if (accounts.every((a) => a.status === "needs_attention")) return { ...r, issues: [...r.issues, { level: "warning", check: "account", title: `Your ${name} account needs attention`, detail: accounts[0]?.statusMessage ?? "Its last check failed." }] };
  return r;
}

export async function check(ctx: Ctx, userId: string, id: string, s: Selection): Promise<CompatibilityResult> {
  const input = await inputFor(ctx, userId, s);
  return withAccountCheck(ctx, userId, s, input, checkCompatibility(getHarness(id), input));
}
export async function generate(ctx: Ctx, userId: string, id: string, s: Selection): Promise<GenerateDto> {
  const input = await inputFor(ctx, userId, s);
  const g = generateSetup(getHarness(id), input);
  const compatibility = await withAccountCheck(ctx, userId, s, input, g.compatibility);
  return { compatibility, setup: compatibility.ok ? g.setup : null };
}
/** One line per model, so a picker can show which ones will not work and why. */
export async function checkModels(ctx: Ctx, userId: string, id: string, modelIds: string[]): Promise<Record<string, { ok: boolean; reason: string | null }>> {
  const h = getHarness(id);
  const out: Record<string, { ok: boolean; reason: string | null }> = {};
  for (const modelId of modelIds) {
    const r = checkCompatibility(h, await inputFor(ctx, userId, { modelId, mode: "gateway", platform: "macos" }));
    out[modelId] = { ok: r.ok, reason: r.issues.find((i) => i.level === "blocked")?.title ?? null };
  }
  return out;
}

const include = { harness: true, model: true, apiKey: true } satisfies Prisma.HarnessConnectionInclude;
type Row = Prisma.HarnessConnectionGetPayload<{ include: typeof include }>;
const dto = (c: Row): ConnectionDto => ({
  id: c.id, harness: { id: c.harnessId, name: c.harness.name }, model: { id: c.modelId, name: c.model.name, gatewayId: `${c.model.providerId}/${c.model.providerModelId}` },
  mode: c.mode as ConnectionMode, platform: c.platform as Platform,
  status: c.mode === "direct" ? "direct" : !c.apiKey || c.apiKey.revokedAt ? "key_revoked" : c.firstRequestAt ? "working" : "waiting",
  firstRequestAt: c.firstRequestAt?.toISOString() ?? null, lastRequestAt: c.apiKey?.lastUsedAt?.toISOString() ?? null, keyPrefix: c.apiKey?.prefix ?? null, createdAt: c.createdAt.toISOString(),
});

export async function listConnections(ctx: Ctx, userId: string): Promise<ConnectionDto[]> {
  return (await ctx.db.harnessConnection.findMany({ where: { userId }, include, orderBy: { createdAt: "desc" } })).map(dto);
}
export async function getConnection(ctx: Ctx, userId: string, id: string): Promise<ConnectionDto> {
  const c = await ctx.db.harnessConnection.findFirst({ where: { id, userId }, include });
  if (!c) throw notFound("This connection");
  return dto(c);
}

export async function createConnection(ctx: Ctx, userId: string, input: z.infer<typeof createConnectionSchema>): Promise<{ connection: ConnectionDto; key: CreatedKeyDto | null; setup: GenerateDto }> {
  const setup = await generate(ctx, userId, input.harnessId, input);
  if (!setup.setup) throw new ApiFault(409, "incompatible", setup.compatibility.issues.find((i) => i.level === "blocked")?.title ?? "This combination does not work.");
  const h = getHarness(input.harnessId).manifest;
  const model = await ctx.db.model.findUniqueOrThrow({ where: { id: input.modelId } });
  // The key belongs to this connection alone, so its first use proves that this harness is connected.
  const key = input.mode === "gateway" && input.createKey ? await createKey(ctx, userId, {
    name: `${h.name}: ${model.name}`.slice(0, 80), allowedModels: [`${model.providerId}/${model.providerModelId}`], requestsPerMinute: null, monthlyBudgetUsd: null, expiresAt: null,
    ...(input.providerAccountId ? { providerAccountId: input.providerAccountId } : {}),
  }) : null;
  const c = await ctx.db.harnessConnection.create({
    data: { userId, harnessId: h.id, modelId: input.modelId, mode: input.mode, platform: input.platform, providerAccountId: input.providerAccountId ?? null, apiKeyId: key?.key.id ?? null }, include,
  });
  await audit(ctx, userId, "connection.create", c.id, { harness: h.id });
  return { connection: dto(c), key, setup };
}

export async function connectionSetup(ctx: Ctx, userId: string, id: string): Promise<GenerateDto> {
  const c = await ctx.db.harnessConnection.findFirst({ where: { id, userId } });
  if (!c) throw notFound("This connection");
  return generate(ctx, userId, c.harnessId, { modelId: c.modelId, mode: c.mode as ConnectionMode, platform: c.platform as Platform, ...(c.providerAccountId ? { providerAccountId: c.providerAccountId } : {}) });
}

export async function deleteConnection(ctx: Ctx, userId: string, id: string, revokeKey: boolean): Promise<void> {
  const c = await ctx.db.harnessConnection.findFirst({ where: { id, userId } });
  if (!c) throw notFound("This connection");
  await ctx.db.harnessConnection.delete({ where: { id } });
  if (revokeKey && c.apiKeyId) await ctx.db.aPIKey.updateMany({ where: { id: c.apiKeyId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(ctx, userId, "connection.delete", id, { keyRevoked: revokeKey && !!c.apiKeyId });
}

/** Proves the gateway side only. It is recorded as the user's own request, not as one from the harness. */
export async function routeCheck(ctx: Ctx, userId: string, id: string, signal: AbortSignal): Promise<{ ok: true; latencyMs: number; answer: string }> {
  const c = await ctx.db.harnessConnection.findFirst({ where: { id, userId }, include: { model: true } });
  if (!c) throw notFound("This connection");
  if (c.mode === "direct") throw new ApiFault(409, "conflict", "This connection does not go through RouteDock, so there is no route to check.");
  let latencyMs = 0, answer = "";
  const run = await startChat(ctx, { userId, apiKeyId: null, allowedModels: [], pinnedAccountId: null }, parseChatRequest({
    model: `${c.model.providerId}/${c.model.providerModelId}`, messages: [{ role: "user", content: "Reply with the word: connected" }], max_completion_tokens: 512,
  }), { signal, route: "route-check", ...(c.providerAccountId ? { accountId: c.providerAccountId } : {}), onSummary: (s) => { latencyMs = s.latencyMs; answer = s.message.text.trim().slice(0, 200); } });
  await run.complete();
  return { ok: true, latencyMs, answer };
}
