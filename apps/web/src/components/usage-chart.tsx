"use client";
import type { UsageDto } from "@routedock/contracts";
import { useState } from "react";
import { cost, count, plural } from "@/lib/format";

const label = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** Requests per day. One series in one colour, so it needs no legend. The same numbers are available as a table. */
export function UsageChart({ data }: { data: UsageDto }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...data.rows.map((r) => r.requests));
  const step = 10 ** Math.floor(Math.log10(max)), top = [1, 2, 5, 10].map((n) => n * step).find((n) => n >= max) ?? max;
  const row = at === null ? null : data.rows[at];
  return (
    <figure>
      <figcaption className="mb-2 flex min-h-5 justify-between gap-3 text-sm text-ink-2"><span>Requests per day (UTC)</span><span aria-live="polite" className="text-ink">{row && `${label(row.key)}: ${plural(row.requests, "request")}, ${count(row.inputTokens + row.outputTokens)} tokens, ${cost(row.estimatedCostUsd)}`}</span></figcaption>
      <div className="flex gap-2">
        <div aria-hidden className="flex h-36 flex-col justify-between text-right text-xs leading-none text-ink-2"><span>{count(top)}</span><span>0</span></div>
        <div className="relative h-36 flex-1 border-b border-line-strong" onPointerLeave={() => setAt(null)}>
          <div aria-hidden className="absolute inset-x-0 top-0 border-t border-line" />
          <div className="absolute inset-0 flex items-end gap-0.5">{data.rows.map((r, i) => (
            <button key={r.key} type="button" aria-label={`${label(r.key)}: ${plural(r.requests, "request")}`} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} className="group flex h-full min-w-0 flex-1 cursor-default items-end justify-center hover:bg-hover">
              <span className="w-full max-w-6 rounded-t-[4px] bg-accent transition-opacity" style={{ height: r.requests ? `max(3px, ${(r.requests / top) * 100}%)` : 0, opacity: at === null || at === i ? 1 : 0.45 }} /></button>
          ))}</div>
        </div>
      </div>
      <div aria-hidden className="mt-1.5 flex justify-between pl-8 text-xs text-ink-2"><span>{label(data.rows[0]?.key ?? "")}</span><span>{label(data.rows.at(-1)?.key ?? "")}</span></div>
      <details className="mt-2 text-sm"><summary className="w-fit text-ink-2 hover:text-ink">Show as table</summary>
        <div className="mt-2 max-h-56 overflow-y-auto" tabIndex={0} role="region" aria-label="Usage per day"><table className="w-full"><thead><tr className="text-left text-ink-2"><th className="py-1 font-medium">Day</th><th className="py-1 text-right font-medium">Requests</th><th className="py-1 text-right font-medium">Tokens</th><th className="py-1 text-right font-medium">Est. cost</th></tr></thead><tbody>{data.rows.toReversed().map((r) => <tr key={r.key} className="border-t"><td className="py-1">{label(r.key)}</td><td className="py-1 text-right">{count(r.requests)}</td><td className="py-1 text-right">{count(r.inputTokens + r.outputTokens)}</td><td className="py-1 text-right">{cost(r.estimatedCostUsd)}</td></tr>)}</tbody></table></div></details>
    </figure>
  );
}
