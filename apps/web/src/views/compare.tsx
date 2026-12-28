"use client";
import type { ModelDetailDto } from "@routedock/contracts";
import { BadgeCheck, Cable, CircleDashed, Plus, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { LifecycleBadge, Price, Sourced, Status, SupportValue } from "@/components/domain";
import { ModelDialog } from "@/components/model-picker";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Badge, Empty, Page, Problem, Rows } from "@/components/ui/misc";
import { useApi } from "@/lib/api";
import { bestIndexes, estimateCost } from "@/lib/cost";
import { count, day, idsIn, money, tokens } from "@/lib/format";
import { useUrl } from "@/lib/hooks";
import { useCompare } from "@/lib/store";

const CAPS = [["reasoning", "Reasoning"], ["coding", "Recommended for coding"], ["vision", "Vision"], ["tools", "Tool calling"], ["structured_output", "Structured output"], ["open_weights", "Open weights"]] as const;
export function CompareView() {
  const { get, set } = useUrl(), stored = useCompare();
  const ids = idsIn(get("ids")).slice(0, 4);
  const [input, setInput] = useState("10000"), [output, setOutput] = useState("1000");
  // Opened from the menu: continue with the models that were already ticked.
  useEffect(() => { if (!get("ids") && stored.items.length) set({ ids: stored.items.map((m) => m.id).join(",") }); }, []);  
  const q = useApi<ModelDetailDto[]>(ids.length ? `/api/compare?ids=${ids.join(",")}` : null, { keep: true });
  const models = ids.length ? (q.data ?? []) : [];
  const picker = (label: string, variant: "primary" | "outline") => <ModelDialog title="Add a model" selected={ids} connectedDefault={false} onPick={(m) => { if (!stored.has(m.id)) stored.toggle(m); set({ ids: [...ids, m.id].join(",") }); }} trigger={(open) => <Button variant={variant} onClick={open} disabled={ids.length >= 4}><Plus />{label}</Button>} />;
  const conditional = models.map((m) => m.hasConditionalPrice);
  const best = (values: (number | null)[], better: "low" | "high", price = false) => bestIndexes(values, better, price ? conditional : []);
  const inTokens = Math.max(0, Number(input) || 0), outTokens = Math.max(0, Number(output) || 0);
  const costs = models.map((m) => (m.local ? null : estimateCost(m.prices, inTokens, outTokens)));
  const num = (v: string | null) => (v === null ? null : Number(v));
  const row = (label: ReactNode, cells: ReactNode[], marked: number[] = []) => (
    <tr><th scope="row" className="sticky left-0 z-10 w-44 border-b bg-bg py-2.5 pr-4 text-left align-top font-normal text-ink-2 max-sm:w-28">{label}</th>
      {cells.map((c, i) => <td key={i} className="border-b px-3 py-2.5 align-top"><span className="inline-flex flex-wrap items-center gap-2">{c}{marked.includes(i) && <Badge tone="ok">Best</Badge>}</span></td>)}</tr>
  );
  const unknown = <span className="inline-flex items-center gap-1.5 text-ink-2"><CircleDashed aria-hidden className="size-4" />Unknown</span>;
  return (
    <Page wide title="Compare" description="Up to four models side by side. Values that no source confirms are shown as unknown, never guessed." actions={ids.length > 0 && picker("Add model", "outline")}>
      {q.error ? <Problem error={q.error} retry={() => void q.refetch()} /> : !ids.length ? <Empty title="Choose models to compare" action={<>{picker("Add model", "primary")}<Button asChild><Link href="/models">Browse models</Link></Button></>}>Add them here, or tick the box next to a model in the list.</Empty> : !q.data ? <Rows n={8} /> : (
        <>
          <div tabIndex={0} role="region" aria-label="Comparison table" className="overflow-x-auto">
            <table className="w-full min-w-[calc(var(--n)*11rem+8rem)] table-fixed border-separate border-spacing-0" style={{ ["--n" as string]: models.length }}>
              <thead><tr><td className="sticky left-0 z-10 w-44 border-b bg-bg max-sm:w-28" />{models.map((m) => (
                <th key={m.id} scope="col" className="border-b px-3 pb-3 text-left align-top"><div className="flex items-start justify-between gap-1"><Link href={`/models/${m.id}`} className="font-semibold leading-snug hover:text-accent">{m.name}</Link><Button variant="ghost" size="icon" className="-mr-2 -mt-1.5" aria-label={`Remove ${m.name}`} onClick={() => { if (stored.has(m.id)) stored.toggle(m); set({ ids: ids.filter((x) => x !== m.id).join(",") }); }}><X /></Button></div>
                  <p className="mb-2 font-normal text-ink-2">{m.provider.name} <LifecycleBadge m={m} /></p><Button asChild size="sm"><Link href={`/connect?model=${m.id}`}><Cable />Connect</Link></Button></th>
              ))}</tr></thead>
              <tbody>
                {row("Input, per 1M tokens", models.map((m) => <Price key={m.id} m={m} which="inputPrice" mark />), best(models.map((m) => num(m.inputPrice)), "low", true))}
                {row("Output, per 1M tokens", models.map((m) => <Price key={m.id} m={m} which="outputPrice" mark />), best(models.map((m) => num(m.outputPrice)), "low", true))}
                {row("Context window", models.map((m) => (m.contextWindow === null ? unknown : <Sourced p={m.provenance["contextWindow"]} mark label="Context window">{tokens(m.contextWindow)}</Sourced>)), best(models.map((m) => m.contextWindow), "high"))}
                {row("Maximum output", models.map((m) => (m.maxOutputTokens === null ? unknown : <Sourced p={m.provenance["maxOutputTokens"]} mark label="Maximum output">{tokens(m.maxOutputTokens)}</Sourced>)), best(models.map((m) => m.maxOutputTokens), "high"))}
                {CAPS.map(([c, label]) => <CapRow key={c} label={label} models={models} c={c} row={row} />)}
                {row("Availability", models.map((m) => <Status key={m.id} status={m.status} />))}
                {row("Released", models.map((m) => day(m.releasedAt) ?? unknown))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2"><span className="inline-flex items-center gap-1.5"><BadgeCheck aria-hidden className="size-4 text-ok" />Confirmed by the provider</span><span className="inline-flex items-center gap-1.5"><CircleDashed aria-hidden className="size-4" />Community data</span><span>* Depends on conditions, so no price is marked as best</span></p>
          <section className="mt-9" aria-labelledby="calc">
            <h2 id="calc" className="font-semibold">Cost of one request</h2><p className="mb-3 text-sm text-ink-2">An estimate from the prices above, including those that depend on prompt length. Cached input and tools are not counted.</p>
            <div className="mb-4 flex max-w-md gap-3"><Field label="Input tokens" className="flex-1"><Input type="number" min="0" inputMode="numeric" value={input} onChange={(e) => setInput(e.target.value)} /></Field><Field label="Output tokens" className="flex-1"><Input type="number" min="0" inputMode="numeric" value={output} onChange={(e) => setOutput(e.target.value)} /></Field></div>
            <ul className="max-w-2xl">{models.map((m, i) => { const c = costs[i]; return (
              <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-x-4 border-b py-2"><span className="font-medium">{m.name}</span><span className="text-right">{m.local ? "No provider charge" : !c ? <span className="text-ink-2">Unknown, a price is missing</span> : <>{money(Number(c.min.toPrecision(4)))}{c.dependsOnTime && ` to ${money(Number(c.max.toPrecision(4)))}, depending on the time of day`}<span className="block text-sm text-ink-2">{money(Number((c.min * 1000).toPrecision(4)))}{c.dependsOnTime && ` to ${money(Number((c.max * 1000).toPrecision(4)))}`} for {count(1000)} requests</span></>}</span></li>
            ); })}</ul>
          </section>
        </>
      )}
    </Page>
  );
}
function CapRow({ label, models, c, row }: { label: string; models: ModelDetailDto[]; c: (typeof CAPS)[number][0]; row: (l: ReactNode, cells: ReactNode[]) => ReactNode }) {
  return row(label, models.map((m) => { const v = m.capabilities[c]; return !v || v === "unknown" ? <SupportValue key={m.id} value="unknown" /> : <Sourced key={m.id} p={m.capabilityDetails.find((d) => d.capability === c)?.provenance} label={label}><SupportValue value={v} /></Sourced>; }));
}
