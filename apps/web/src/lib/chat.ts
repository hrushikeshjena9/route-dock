import type { ApiFail } from "./failure";
import { failure } from "./failure";

export interface Turn { role: "user" | "assistant"; content: string; provider_state?: string }
export interface RunState {
  phase: "waiting" | "streaming" | "done" | "stopped" | "error";
  text: string; reasoning: string; error: string | null; providerState: string | null; account: string | null; dropped: string[]; warnings: string[];
  startedAt: number; firstTokenMs: number | null; latencyMs: number | null; inputTokens: number | null; outputTokens: number | null; costUsd: string | null;
}
export const newRun = (): RunState => ({ phase: "waiting", text: "", reasoning: "", error: null, providerState: null, account: null, dropped: [], warnings: [], startedAt: performance.now(), firstTokenMs: null, latencyMs: null, inputTokens: null, outputTokens: null, costUsd: null });

interface Chunk { error?: { message: string }; choices?: { delta?: { content?: string | null; reasoning_content?: string | null; routedock?: { provider_state?: string } }; finish_reason?: string | null }[]; routedock?: { provider_state?: string } }

/** Splits a byte stream into server-sent events. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      for (let i = buffer.indexOf("\n\n"); i >= 0; i = buffer.indexOf("\n\n")) {
        const lines = buffer.slice(0, i).split("\n");
        buffer = buffer.slice(i + 2);
        const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (data) yield { event: lines.find((l) => l.startsWith("event:"))?.slice(6).trim() ?? "message", data };
      }
    }
  } finally { reader.cancel().catch(() => undefined); }
}

/** Runs one model and reports every change. Never throws: a failure is part of the result. */
export async function runModel(request: object, signal: AbortSignal, onChange: (r: RunState) => void): Promise<void> {
  let r = newRun(), finished = false;
  const update = (c: Partial<RunState>) => { r = { ...r, ...c }; onChange(r); };
  try {
    const res = await fetch("/api/playground/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request), signal });
    if (!res.ok || !res.body) throw await failure(res);
    for await (const e of readEvents(res.body)) {
      if (e.data === "[DONE]") { finished = true; continue; }
      const data = JSON.parse(e.data) as Record<string, unknown>;
      if (e.event === "start") { update({ account: String(data["account"]), dropped: data["dropped"] as string[], warnings: data["warnings"] as string[] }); continue; }
      if (e.event === "summary") {
        const usage = data["usage"] as { inputTokens?: number | null; outputTokens?: number | null } | null;
        update({ firstTokenMs: data["firstTokenMs"] as number | null, latencyMs: data["latencyMs"] as number, costUsd: data["estimatedCostUsd"] as string | null, inputTokens: usage?.inputTokens ?? null, outputTokens: usage?.outputTokens ?? null });
        continue;
      }
      const chunk = data as Chunk;
      if (chunk.error) { update({ phase: "error", error: chunk.error.message }); return; }
      const delta = chunk.choices?.[0]?.delta, state = delta?.routedock?.provider_state ?? chunk.routedock?.provider_state;
      const text = delta?.content ?? "", reasoning = delta?.reasoning_content ?? "";
      if (text || reasoning || state) update({ phase: "streaming", text: r.text + text, reasoning: r.reasoning + reasoning, ...(state ? { providerState: state } : {}), ...(r.firstTokenMs === null && (text || reasoning) ? { firstTokenMs: Math.round(performance.now() - r.startedAt) } : {}) });
    }
    update(finished ? { phase: "done", latencyMs: r.latencyMs ?? Math.round(performance.now() - r.startedAt) } : { phase: "error", error: "The answer stopped before it was complete." });
  } catch (e) {
    if (signal.aborted) update({ phase: "stopped", latencyMs: Math.round(performance.now() - r.startedAt) });
    else update({ phase: "error", error: (e as ApiFail).message || "The connection was lost." });
  }
}
