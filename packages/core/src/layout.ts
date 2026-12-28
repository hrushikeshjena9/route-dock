import type { Part } from "./canonical";
import { textOf, toolCallsOf } from "./canonical";

/**
 * Some providers need an assistant turn replayed exactly, with opaque blocks between
 * visible ones. A layout records that order without copying the visible content: text is
 * stored as a length and a tool call as its id. The content comes from the client.
 */
export type LayoutItem<O> =
  | { t: "opaque"; v: O }
  | { t: "text"; n: number; v?: O }
  | { t: "tool"; id: string; v?: O };

export type Rebuilt<O> =
  | { t: "opaque"; v: O }
  | { t: "text"; text: string; v?: O }
  | { t: "tool"; id: string; name: string; arguments: string; v?: O };

/** Returns null when the client's message no longer matches, so state must not be used. */
export function applyLayout<O>(layout: LayoutItem<O>[], parts: Part[]): Rebuilt<O>[] | null {
  const text = textOf(parts);
  const calls = new Map(toolCallsOf(parts).map((c) => [c.id, c]));
  let at = 0;
  const out: Rebuilt<O>[] = [];
  for (const item of layout) {
    if (item.t === "opaque") out.push(item);
    else if (item.t === "text") {
      const slice = text.slice(at, at + item.n);
      if (slice.length !== item.n) return null;
      at += item.n;
      out.push({ t: "text", text: slice, ...(item.v === undefined ? {} : { v: item.v }) });
    } else {
      const call = calls.get(item.id);
      if (!call) return null;
      calls.delete(item.id);
      out.push({ t: "tool", id: call.id, name: call.name, arguments: call.arguments, ...(item.v === undefined ? {} : { v: item.v }) });
    }
  }
  return at === text.length && calls.size === 0 ? out : null;
}

export class LayoutBuilder<O> {
  readonly items: LayoutItem<O>[] = [];
  opaque(v: O) { this.items.push({ t: "opaque", v }); }
  text(n: number, v?: O) {
    const last = this.items.at(-1);
    if (last?.t === "text" && v === undefined && last.v === undefined) last.n += n;
    else this.items.push({ t: "text", n, ...(v === undefined ? {} : { v }) });
  }
  tool(id: string, v?: O) { this.items.push({ t: "tool", id, ...(v === undefined ? {} : { v }) }); }
  /** A layout without opaque data carries no information worth keeping. */
  get useful() { return this.items.some((i) => i.t === "opaque" || i.v !== undefined); }
}
