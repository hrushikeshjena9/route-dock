import type { CanonicalRequest, CollectedMessage, Part, ProviderState } from "@routedock/core";
import { stateOf, textOf, toolCallsOf } from "@routedock/core";
import type { InferenceAdapter } from "@routedock/providers";
import type { Ctx } from "../app-context";
import type { Target } from "./resolve";

const TTL_MS = 24 * 3600_000;
const MAX_BYTES = 2 * 1024 * 1024;

/** An assistant turn is found again by its first tool call, or by a keyed hash of its text. */
function lookupOf(ctx: Ctx, parts: Part[]): string | null {
  const call = toolCallsOf(parts)[0];
  if (call) return ctx.vault.lookupHash(`tool:${call.id}`);
  const text = textOf(parts);
  return text ? ctx.vault.lookupHash(`text:${text}`) : null;
}

const usable = (s: ProviderState, t: Target, scope: InferenceAdapter["stateScope"]) =>
  s.provider === t.providerId && s.accountId === t.account.id && (scope === "provider" || s.model === t.providerModelId);

export function stripState(req: CanonicalRequest): CanonicalRequest {
  return {
    ...req,
    turns: req.turns.map((t) => ({
      ...t,
      parts: t.parts.flatMap((p): Part[] => (p.type !== "reasoning" || !p.state ? [p] : p.text ? [{ type: "reasoning", text: p.text }] : [])),
    })),
  };
}

/** Removes state that belongs elsewhere and fills in what the client did not send back. */
export async function restoreState(ctx: Ctx, req: CanonicalRequest, target: Target, adapter: InferenceAdapter, apiKeyId: string | null): Promise<CanonicalRequest> {
  const turns = req.turns.map((t): typeof t => {
    if (t.role !== "assistant") return t;
    const s = stateOf(t.parts);
    if (!s || usable(s, target, adapter.stateScope)) return t;
    return { ...t, parts: t.parts.flatMap((p): Part[] => (p.type !== "reasoning" || !p.state ? [p] : p.text ? [{ type: "reasoning", text: p.text }] : [])) };
  });
  if (!apiKeyId || !ctx.config.ROUTEDOCK_REASONING_CACHE) return { ...req, turns };
  const wanted = new Map<string, number[]>();
  turns.forEach((t, i) => {
    if (t.role !== "assistant" || stateOf(t.parts)) return;
    const l = lookupOf(ctx, t.parts);
    if (l) wanted.set(l, [...(wanted.get(l) ?? []), i]);
  });
  if (!wanted.size) return { ...req, turns };
  const rows = await ctx.db.reasoningState.findMany({ where: { apiKeyId, accountId: target.account.id, lookup: { in: [...wanted.keys()] }, expiresAt: { gt: new Date() } } });
  for (const r of rows) {
    let state: ProviderState;
    try {
      state = JSON.parse(ctx.vault.open("reasoning-state", {
        ciphertext: new Uint8Array(r.ciphertext), nonce: new Uint8Array(r.nonce), authTag: new Uint8Array(r.authTag), keyVersion: r.keyVersion,
      }, `${apiKeyId}:${r.lookup}`)) as ProviderState;
    } catch { continue; }
    if (!usable(state, target, adapter.stateScope)) continue;
    const found = wanted.get(r.lookup) ?? [];
    // Two answers with the same words share one saved state, and it is the later one's. Sealed state is refused in any other place.
    for (const i of adapter.stateScope === "model" ? found.slice(-1) : found) {
      const t = turns[i];
      if (t) turns[i] = { ...t, parts: [{ type: "reasoning", state }, ...t.parts] };
    }
  }
  return { ...req, turns };
}

export async function saveState(ctx: Ctx, m: CollectedMessage, target: Target, apiKeyId: string | null): Promise<void> {
  if (!m.state || !apiKeyId || !ctx.config.ROUTEDOCK_REASONING_CACHE) return;
  const parts: Part[] = [
    ...(m.text ? [{ type: "text" as const, text: m.text }] : []),
    ...m.toolCalls.map((c) => ({ type: "tool_call" as const, ...c })),
  ];
  const lookup = lookupOf(ctx, parts);
  const json = JSON.stringify(m.state);
  if (!lookup || json.length > MAX_BYTES) return;
  const row = { ...ctx.vault.seal("reasoning-state", json, `${apiKeyId}:${lookup}`), accountId: target.account.id, expiresAt: new Date(Date.now() + TTL_MS) };
  await ctx.db.reasoningState.upsert({ where: { apiKeyId_lookup: { apiKeyId, lookup } }, create: { apiKeyId, lookup, ...row }, update: row });
}
