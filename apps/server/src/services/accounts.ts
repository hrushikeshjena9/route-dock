import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { AccountDto, AccountStatus, createAccountSchema, ProviderDto, ProviderId, updateAccountSchema } from "@routedock/contracts";
import { lastFour, redact } from "@routedock/crypto";
import type { Prisma } from "@routedock/db";
import { CATALOG_ADAPTERS, CatalogHttpError, providerName, PROVIDERS, upstreamMessage } from "@routedock/providers";
import { syncAccountCatalog } from "@routedock/registry";
import { ApiFault, notFound } from "../api";
import type { Ctx } from "../app-context";
import { baseUrlOf, isUserAddress, openCredential } from "../app-context";
import { BlockedAddressError, catalogFetch, resolveUserUrl } from "../net";
import { providerStatuses, UNKNOWN } from "./health";
import { visibleTo } from "./models";
import { audit } from "./settings";

const include = { assignments: { include: { model: { select: { id: true, name: true } } } }, _count: { select: { connections: true, apiKeys: true } } } satisfies Prisma.ProviderAccountInclude;
type Row = Prisma.ProviderAccountGetPayload<{ include: typeof include }>;

const dto = (a: Row): AccountDto => ({
  id: a.id, provider: { id: a.providerId, name: providerName(a.providerId), gateway: PROVIDERS[a.providerId as ProviderId].gateway }, label: a.label, lastFour: a.lastFour, baseUrl: a.baseUrl,
  contextLength: a.contextLength, isDefault: a.isDefault, status: a.status as AccountStatus, statusMessage: a.statusMessage, lastCheckedAt: a.lastCheckedAt?.toISOString() ?? null, latencyMs: a.latencyMs,
  assignedModels: a.assignments.map((x) => x.model), dependents: { connections: a._count.connections, keys: a._count.apiKeys }, createdAt: a.createdAt.toISOString(),
});

export async function listAccounts(ctx: Ctx, userId: string): Promise<AccountDto[]> {
  return (await ctx.db.providerAccount.findMany({ where: { userId }, include, orderBy: [{ providerId: "asc" }, { isDefault: "desc" }, { createdAt: "asc" }] })).map(dto);
}
async function own(ctx: Ctx, userId: string, id: string): Promise<Row> {
  const a = await ctx.db.providerAccount.findFirst({ where: { id, userId }, include });
  if (!a) throw notFound("This account");
  return a;
}
/** Two requests can both try to set the default account. The database lets one through, and the other then sees the new state. */
async function again<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (e) {
    if ((e as { code?: string }).code !== "P2002") throw e;
    return work();
  }
}
async function checkAddress(ctx: Ctx, url: string) {
  try {
    await resolveUserUrl(url, ctx.config.ROUTEDOCK_ALLOWED_PRIVATE_HOSTS);
  } catch (e) {
    const message = e instanceof BlockedAddressError ? e.message : `"${new URL(url).hostname}" could not be found.`;
    throw new ApiFault(400, "invalid_input", message, { baseUrl: message });
  }
}

export async function createAccount(ctx: Ctx, userId: string, input: z.infer<typeof createAccountSchema>): Promise<AccountDto> {
  const p = PROVIDERS[input.provider];
  const custom = isUserAddress(p.id);
  if (!custom && !input.credential) throw new ApiFault(400, "invalid_input", `${p.name} needs an API key.`, { credential: "Enter the API key" });
  if (custom && input.baseUrl) await checkAddress(ctx, input.baseUrl);
  const id = randomUUID();
  await again(async () => {
    const first = (await ctx.db.providerAccount.count({ where: { userId, providerId: p.id } })) === 0;
    const isDefault = first || (input.isDefault ?? false);
    await ctx.db.$transaction([
      ...(isDefault && !first ? [ctx.db.providerAccount.updateMany({ where: { userId, providerId: p.id }, data: { isDefault: false } })] : []),
      ctx.db.providerAccount.create({
        data: {
          id, userId, providerId: p.id, label: input.label, isDefault,
          ...(input.credential ? { ...ctx.vault.seal("credential", input.credential, `${id}:${p.id}`), lastFour: lastFour(input.credential) } : {}),
          ...(custom ? { baseUrl: input.baseUrl ?? p.baseUrl, contextLength: input.contextLength ?? null } : {}),
        },
      }),
    ]);
  });
  await audit(ctx, userId, "account.create", id, { provider: p.id });
  return testAccount(ctx, userId, id);
}

export async function updateAccount(ctx: Ctx, userId: string, id: string, input: z.infer<typeof updateAccountSchema>): Promise<AccountDto> {
  const a = await own(ctx, userId, id);
  const custom = isUserAddress(a.providerId);
  if (custom && input.baseUrl) await checkAddress(ctx, input.baseUrl);
  const retest = !!input.credential || (custom && !!input.baseUrl && input.baseUrl !== a.baseUrl);
  await ctx.db.providerAccount.update({
    where: { id },
    data: {
      ...(input.label ? { label: input.label } : {}),
      ...(input.credential ? { ...ctx.vault.seal("credential", input.credential, `${id}:${a.providerId}`), lastFour: lastFour(input.credential) } : {}),
      ...(custom && input.baseUrl ? { baseUrl: input.baseUrl } : {}), ...(custom && input.contextLength !== undefined ? { contextLength: input.contextLength } : {}),
      ...(retest ? { status: "not_tested", statusMessage: null } : {}),
    },
  });
  await audit(ctx, userId, "account.update", id, { credentialReplaced: !!input.credential });
  return retest ? testAccount(ctx, userId, id) : dto(await own(ctx, userId, id));
}

export async function deleteAccount(ctx: Ctx, userId: string, id: string): Promise<void> {
  const a = await own(ctx, userId, id);
  await ctx.db.providerAccount.delete({ where: { id } });
  if (a.isDefault) {
    const next = await ctx.db.providerAccount.findFirst({ where: { userId, providerId: a.providerId }, orderBy: { createdAt: "asc" } });
    if (next) await ctx.db.providerAccount.update({ where: { id: next.id }, data: { isDefault: true } });
  }
  // Models only this account could see, such as local and fine-tuned ones.
  await ctx.db.model.updateMany({ where: { providerId: a.providerId, scope: userId, access: { none: {} } }, data: { lifecycle: "delisted" } });
  await audit(ctx, userId, "account.delete", id, { provider: a.providerId });
}

export async function setDefaultAccount(ctx: Ctx, userId: string, id: string): Promise<AccountDto> {
  const a = await own(ctx, userId, id);
  await again(() => ctx.db.$transaction([
    ctx.db.providerAccount.updateMany({ where: { userId, providerId: a.providerId, isDefault: true }, data: { isDefault: false } }),
    ctx.db.providerAccount.update({ where: { id }, data: { isDefault: true } }),
  ]));
  return dto(await own(ctx, userId, id));
}

export async function assignModel(ctx: Ctx, userId: string, modelId: string, accountId: string | null): Promise<void> {
  if (!accountId) { await ctx.db.modelAccountAssignment.deleteMany({ where: { userId, modelId } }); return; }
  const [model, account] = await Promise.all([ctx.db.model.findFirst({ where: { AND: [visibleTo(userId), { id: modelId }] } }), own(ctx, userId, accountId)]);
  if (!model) throw notFound("This model");
  if (model.providerId !== account.providerId) throw new ApiFault(400, "invalid_input", "The account belongs to a different provider than the model.");
  await ctx.db.modelAccountAssignment.upsert({ where: { userId_modelId: { userId, modelId } }, create: { userId, modelId, accountId }, update: { accountId } });
}

/** Explains a failed check in words that say what to do. */
export function explainFailure(providerId: string, e: unknown, credential: string | null): { message: string; outage: boolean } {
  const name = providerName(providerId);
  if (e instanceof BlockedAddressError) return { message: e.message, outage: false };
  if (e instanceof CatalogHttpError) {
    const said = upstreamMessage(JSON.stringify(e.body ?? {})).message;
    const detail = said ? ` ${name} said: ${redact(said, [credential]).slice(0, 300)}` : "";
    if (e.status === 401 || (providerId === "gemini" && e.status === 400)) return { message: `${name} did not accept this key. Check that it was copied completely and has not been revoked.${detail}`, outage: false };
    if (e.status === 403) return { message: `The key is valid but restricted. Allow it to list models, or create a key without restrictions.${detail}`, outage: false };
    if (e.status === 402) return { message: `The ${name} account has no credit.${detail}`, outage: false };
    if (e.status === 404 && providerId === "ollama") return { message: "Something answered at this address, but it is not Ollama.", outage: false };
    if (e.status === 429) return { message: `${name} is limiting requests from this account. Try again shortly.${detail}`, outage: false };
    return { message: `${name} answered with an error (HTTP ${e.status}).${detail}`, outage: e.status >= 500 };
  }
  const code = (e as { cause?: { code?: string } }).cause?.code;
  if (providerId === "ollama") return { message: `Ollama could not be reached${code ? ` (${code})` : ""}. Check the address and that Ollama is running.`, outage: true };
  return { message: `${name} could not be reached${code ? ` (${code})` : ""}. Check this server's internet connection.`, outage: true };
}

/** Uses endpoints that need a valid key but no tokens, then reads the models the key can see. */
export async function testAccount(ctx: Ctx, userId: string, id: string): Promise<AccountDto> {
  const a = await own(ctx, userId, id);
  const providerId = a.providerId as ProviderId;
  let credential: string | null = null;
  const t = performance.now();
  let status: AccountStatus = "connected", message: string | null = null, latencyMs: number | null = null, outage = false, asked = true;
  try {
    credential = openCredential(ctx, a);
    const target = { baseUrl: baseUrlOf(ctx, providerId, a.baseUrl), credential, fetch: catalogFetch(ctx.http, !isUserAddress(providerId), 30_000) };
    await CATALOG_ADAPTERS[providerId].testCredential(target);
    latencyMs = Math.round(performance.now() - t);
    try {
      await syncAccountCatalog(ctx.db, target.fetch, { id, userId, providerId, ...target });
    } catch (e) {
      message = `The key works, but the list of models could not be read: ${explainFailure(providerId, e, credential).message}`;
    }
  } catch (e) {
    status = "needs_attention";
    // Nothing was sent in these two cases, so they say nothing about the provider.
    const lost = !!(e as Error).message?.includes("master key");
    asked = !lost && !(e instanceof BlockedAddressError);
    if (lost) message = "This credential was encrypted with a different master key. Enter it again.";
    else ({ message, outage } = explainFailure(providerId, e, credential));
  }
  await ctx.db.$transaction([
    ctx.db.providerAccount.update({ where: { id }, data: { status, statusMessage: message, latencyMs, lastCheckedAt: new Date() } }),
    // A refused key is a problem with this connection and says nothing against the provider.
    ...(!asked ? [] : [ctx.db.healthCheck.create({ data: { providerId, providerAccountId: id, kind: "account", result: outage ? "unavailable" : "operational", latencyMs, detail: outage ? "The provider could not be reached with a connected account." : "The provider answered a connection test." } })]),
  ]);
  return dto(await own(ctx, userId, id));
}

export async function listProviders(ctx: Ctx, userId: string): Promise<ProviderDto[]> {
  const [models, accounts, statuses, runs] = await Promise.all([
    ctx.db.model.groupBy({ by: ["providerId"], where: { AND: [visibleTo(userId), { lifecycle: { notIn: ["delisted", "retired"] } }] }, _count: { _all: true } }),
    ctx.db.providerAccount.groupBy({ by: ["providerId"], where: { userId }, _count: { _all: true } }), providerStatuses(ctx, userId),
    ctx.db.syncRun.findMany({ where: { source: { in: ["models.dev", "catalog:openrouter", "catalog:cerebras"] }, finishedAt: { not: null } }, orderBy: { startedAt: "desc" }, take: 30 }),
  ]);
  return Object.values(PROVIDERS).map((p) => {
    const run = runs.find((r) => r.source === `catalog:${p.id}`) ?? (p.local ? undefined : runs.find((r) => r.source === "models.dev"));
    return {
      id: p.id, name: p.name, docsUrl: p.docsUrl, keysUrl: p.keysUrl, statusUrl: p.statusUrl, gateway: p.gateway, local: p.local, status: statuses.get(p.id) ?? UNKNOWN,
      modelCount: models.find((m) => m.providerId === p.id)?._count._all ?? 0, accountCount: accounts.find((a) => a.providerId === p.id)?._count._all ?? 0,
      lastSync: run?.finishedAt ? { at: run.finishedAt.toISOString(), ok: run.status === "ok", error: run.error } : null,
    };
  });
}
