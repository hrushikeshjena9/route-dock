import { GatewayError } from "@routedock/core";
import type { ProviderId } from "@routedock/contracts";
import { PROVIDERS } from "@routedock/providers";
import type { Ctx } from "../app-context";
import type { Caller } from "./auth";

/** Per-token price as OpenRouter writes it. Left out when unknown. */
const perToken = (d: { div(n: number): { toFixed(): string } } | null) => (d === null ? undefined : d.div(1_000_000).toFixed());

export async function gatewayModels(ctx: Ctx, caller: Caller, only?: string) {
  const accounts = await ctx.db.providerAccount.findMany({ where: { userId: caller.userId }, select: { id: true, providerId: true } });
  const providers = [...new Set(accounts.map((a) => a.providerId))].filter((p) => PROVIDERS[p as ProviderId]?.gateway);
  const rows = await ctx.db.model.findMany({
    where: {
      providerId: { in: providers }, scope: { in: ["global", caller.userId] }, lifecycle: { notIn: ["delisted", "retired"] },
      // A key that lists its models tells us which ones it can use. Before the first listing, everything is shown.
      OR: [{ access: { some: { accountId: { in: accounts.map((a) => a.id) } } } }, { provider: { accounts: { some: { userId: caller.userId, models: { none: {} } } } } }],
    },
    include: { capabilities: { where: { support: "supported" }, select: { capability: true } } }, orderBy: [{ providerId: "asc" }, { providerModelId: "asc" }],
  });
  const data = rows.map((m) => {
    const has = (c: string) => m.capabilities.some((x) => x.capability === c);
    const prompt = perToken(m.inputPrice), completion = perToken(m.outputPrice);
    return {
      id: `${m.providerId}/${m.providerModelId}`, object: "model" as const, created: m.releasedAt ? Math.floor(m.releasedAt.getTime() / 1000) : 0, owned_by: m.providerId, name: m.name,
      context_length: m.contextWindow, top_provider: { context_length: m.contextWindow, max_completion_tokens: m.maxOutputTokens },
      architecture: { input_modalities: m.inputModalities, output_modalities: m.outputModalities },
      supported_parameters: [...(has("tools") ? ["tools", "tool_choice"] : []), ...(has("structured_output") ? ["response_format", "structured_outputs"] : []), ...(has("reasoning") ? ["reasoning_effort"] : [])],
      ...(prompt !== undefined && completion !== undefined ? { pricing: { prompt, completion } } : {}),
    };
  }).filter((m) => !caller.allowedModels.length || caller.allowedModels.includes(m.id));
  if (only === undefined) return { object: "list" as const, data };
  const found = data.find((m) => m.id === only || m.id.endsWith(`/${only}`));
  if (!found) throw new GatewayError("model_not_found", `"${only}" is not available to this key.`, { param: "model" });
  return found;
}
