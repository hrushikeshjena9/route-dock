import type { Usage } from "@routedock/core";
import { emptyUsage } from "@routedock/core";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const n = (v: unknown): number | null => (typeof v === "number" ? v : null);

function anthropicUsage(u: Json, into: Usage) {
  const read = n(u["cache_read_input_tokens"]), write = n(u["cache_creation_input_tokens"]), input = n(u["input_tokens"]);
  if (input !== null) {
    into.inputTokens = input + (read ?? 0) + (write ?? 0);
    into.cachedInputTokens = read;
    into.cacheWriteTokens = write;
  }
  into.outputTokens = n(u["output_tokens"]) ?? into.outputTokens;
}
function openaiUsage(u: Json, into: Usage) {
  into.inputTokens = n(u["input_tokens"]) ?? into.inputTokens;
  into.outputTokens = n(u["output_tokens"]) ?? into.outputTokens;
  into.cachedInputTokens = n(obj(u["input_tokens_details"])["cached_tokens"]);
  into.cacheWriteTokens = n(obj(u["input_tokens_details"])["cache_write_tokens"]);
  into.reasoningTokens = n(obj(u["output_tokens_details"])["reasoning_tokens"]);
}

/** Reads token counts from bytes that are forwarded unchanged. It never alters or delays them. */
export class UsageObserver {
  readonly usage = emptyUsage();
  firstTokenAt: number | null = null;
  /** The provider's own end marker was seen. */
  complete = false;
  private readonly decoder = new TextDecoder();
  private buffer = "";
  constructor(private readonly provider: "anthropic" | "openai", private readonly streaming: boolean) {}

  push(chunk: Uint8Array) {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    if (!this.streaming) return;
    let at: number;
    while ((at = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, at).trimEnd();
      this.buffer = this.buffer.slice(at + 1);
      if (line.startsWith("data:")) this.read(line.slice(5));
    }
  }
  end() {
    this.buffer += this.decoder.decode();
    if (this.streaming) { if (this.buffer.startsWith("data:")) this.read(this.buffer.slice(5)); return; }
    this.complete = true;
    try {
      const body = obj(JSON.parse(this.buffer));
      if (this.provider === "anthropic") anthropicUsage(obj(body["usage"]), this.usage);
      else openaiUsage(obj(body["usage"]), this.usage);
    } catch { /* not JSON: nothing to read */ }
  }
  private read(data: string) {
    let e: Json;
    try { e = obj(JSON.parse(data)); } catch { return; }
    const type = String(e["type"] ?? "");
    if (this.firstTokenAt === null && type.endsWith("delta") && type !== "message_delta") this.firstTokenAt = performance.now();
    if (this.provider === "anthropic") {
      if (type === "message_start") anthropicUsage(obj(obj(e["message"])["usage"]), this.usage);
      else if (type === "message_delta") anthropicUsage(obj(e["usage"]), this.usage);
      else if (type === "message_stop") this.complete = true;
    } else if (type === "response.completed" || type === "response.incomplete") {
      this.complete = true;
      openaiUsage(obj(obj(e["response"])["usage"]), this.usage);
    }
  }
}
