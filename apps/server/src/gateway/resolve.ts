import type { Capability, ProviderId, Support } from "@routedock/contracts";
import { PROVIDER_IDS } from "@routedock/contracts";
import { GatewayError } from "@routedock/core";
import type { ModelFacts } from "@routedock/providers";
import { PROVIDERS } from "@routedock/providers";
import type { Ctx } from "../app-context";
import { baseUrlOf, openCredential } from "../app-context";
import type { Caller } from "./auth";

export interface Target {
  providerId: ProviderId;
  providerModelId: string;
  /** "<provider>/<model>", used in logs and responses. */
  label: string;
  /** Null when the provider is known but the model is not in the catalog. */
  modelId: string | null;
  facts: ModelFacts;
  account: { id: string; label: string; contextLength: number | null; baseUrl: string };
  credential: string | null;
  native: boolean;
}

export function splitModel(model: string): { providerId: ProviderId; id: string } | null {
  const slash = model.indexOf("/");
  if (slash < 1) return null;
  const p = model.slice(0, slash);
  return (PROVIDER_IDS as readonly string[]).includes(p) && slash < model.length - 1 ? { providerId: p as ProviderId, id: model.slice(slash + 1) } : null;
}

async function findModel(ctx: Ctx, userId: string, providerId: string, id: string) {
  const include = { capabilities: { select: { capability: true, support: true } } } as const;
  const scope = { in: ["global", userId] };
  // A model of the user's own wins over a global one with the same name.
  const direct = await ctx.db.model.findMany({ where: { providerId, providerModelId: id, scope }, include });
  if (direct.length) return direct.find((m) => m.scope === userId) ?? direct[0] ?? null;
  // Ollama treats "name" and "name:latest" as the same model.
  if (providerId === "ollama" && !id.includes(":")) {
    const latest = await ctx.db.model.findFirst({ where: { providerId, providerModelId: `${id}:latest`, scope }, include });
    if (latest) return latest;
  }
  const alias = await ctx.db.modelAlias.findFirst({ where: { providerId, alias: id, model: { scope } }, include: { model: { include } }, orderBy: { createdAt: "desc" } });
  return alias?.model ?? null;
}

/**
 * Finds the provider, model and account for a request.
 * `fixed` is the provider that a pass-through route implies.
 */
export async function resolveTarget(ctx: Ctx, caller: Caller, model: string, options: { fixed?: ProviderId; accountId?: string } = {}): Promise<Target> {
  let parsed = splitModel(model);
  if (options.fixed) {
    if (parsed && parsed.providerId !== options.fixed) {
      throw new GatewayError("invalid_request", `This route only serves ${PROVIDERS[options.fixed].name} models. Use /v1/chat/completions for "${model}".`, { param: "model" });
    }
    parsed ??= { providerId: options.fixed, id: model };
  }
  if (!parsed) {
    const accounts = await ctx.db.providerAccount.findMany({ where: { userId: caller.userId }, select: { providerId: true }, distinct: ["providerId"] });
    const providers = accounts.map((a) => a.providerId).filter((p) => PROVIDERS[p as ProviderId]?.gateway);
    const found = await ctx.db.model.findMany({ where: { providerModelId: model, providerId: { in: providers }, scope: { in: ["global", caller.userId] } }, select: { providerId: true, lifecycle: true } });
    const current = found.filter((f) => f.lifecycle !== "delisted" && f.lifecycle !== "retired");
    const unique = [...new Set((current.length ? current : found).map((f) => f.providerId))];
    if (unique.length > 1) throw new GatewayError("invalid_request", `Several connected providers offer "${model}". Use one of: ${unique.map((p) => `${p}/${model}`).join(", ")}.`, { param: "model" });
    if (!unique[0]) throw new GatewayError("model_not_found", `No connected provider offers "${model}". Write the model as <provider>/<model>, for example the ID shown on its page.`, { param: "model" });
    parsed = { providerId: unique[0] as ProviderId, id: model };
  }
  const { providerId } = parsed;
  const provider = PROVIDERS[providerId];
  if (!provider.gateway) throw new GatewayError("model_not_found", `${provider.name} models are listed in the catalog, but the gateway does not support ${provider.name} yet.`, { param: "model" });

  const row = await findModel(ctx, caller.userId, providerId, parsed.id);
  const providerModelId = row?.providerModelId ?? parsed.id;
  const label = `${providerId}/${providerModelId}`;
  if (caller.allowedModels.length && !caller.allowedModels.includes(label) && !caller.allowedModels.includes(`${providerId}/${parsed.id}`)) {
    throw new GatewayError("model_not_allowed", `This key is not allowed to use "${label}".`, { param: "model" });
  }

  const account = await pickAccount(ctx, caller, providerId, row?.id ?? null, options.accountId);
  const facts = (row?.apiFacts ?? {}) as Pick<ModelFacts, "efforts" | "thinkingBudget" | "temperature">;
  const contextLength = account.contextLength ?? row?.servingContextLength ?? undefined;
  return {
    providerId, providerModelId, label, modelId: row?.id ?? null, native: false,
    facts: {
      id: providerModelId, ...facts,
      ...(row?.maxOutputTokens ? { maxOutputTokens: row.maxOutputTokens } : {}),
      capabilities: Object.fromEntries((row?.capabilities ?? []).map((c) => [c.capability, c.support])) as Partial<Record<Capability, Support>>,
      // A length is sent only when the user set one, so Ollama keeps its own setting otherwise.
      ...(providerId === "ollama" && account.contextLength && contextLength ? { contextLength } : {}),
    },
    account: { id: account.id, label: account.label, contextLength: account.contextLength, baseUrl: baseUrlOf(ctx, providerId, account.baseUrl) },
    credential: openCredential(ctx, account),
  };
}

/** Order: account chosen for this call, account pinned to the key, account assigned to the model, default account. */
async function pickAccount(ctx: Ctx, caller: Caller, providerId: ProviderId, modelId: string | null, chosen?: string) {
  const own = { userId: caller.userId, providerId };
  for (const id of [chosen, caller.pinnedAccountId]) {
    if (!id) continue;
    const a = await ctx.db.providerAccount.findFirst({ where: { ...own, id } });
    if (a) return a;
    if (id === chosen) throw new GatewayError("no_provider_account", "The chosen provider account does not exist.");
  }
  if (modelId) {
    const assigned = await ctx.db.modelAccountAssignment.findUnique({ where: { userId_modelId: { userId: caller.userId, modelId } }, include: { account: true } });
    if (assigned) return assigned.account;
  }
  const account = await ctx.db.providerAccount.findFirst({ where: own, orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] });
  if (!account) throw new GatewayError("no_provider_account", `No ${PROVIDERS[providerId].name} account is connected. Add one under Providers.`);
  return account;
}
