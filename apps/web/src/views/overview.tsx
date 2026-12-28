"use client";
import type { DashboardDto, ModelSummaryDto, RequestLogDto, UsageDto } from "@routedock/contracts";
import { Cable, Check, CircleCheck, CircleX, Cpu, Plug, Scale, SquareTerminal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AccountState } from "@/components/domain";
import { UsageChart } from "@/components/usage-chart";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/form";
import { Mono, Monogram, Notice, Page, Problem, Rows, Section } from "@/components/ui/misc";
import { useApi } from "@/lib/api";
import { ago, cost, count, money, ms, plural, priceText, time, tokens } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Connection } from "./harnesses";

const ACTIONS = [{ href: "/models", label: "Discover models", icon: Cpu }, { href: "/compare", label: "Compare models", icon: Scale }, { href: "/providers?connect=choose", label: "Connect provider", icon: Plug }, { href: "/connect", label: "Connect harness", icon: Cable }, { href: "/playground", label: "Open playground", icon: SquareTerminal }];
const More = ({ href, children }: { href: string; children: string }) => <Link href={href} className="text-sm text-accent hover:underline">{children}</Link>;

function ModelLines({ items }: { items: ModelSummaryDto[] }) {
  return <ul>{items.map((m) => <li key={m.id} className="flex items-baseline justify-between gap-4 border-b py-2 last:border-b-0"><Link href={`/models/${m.id}`} className="min-w-0 truncate font-medium hover:text-accent">{m.name}<span className="ml-2 font-normal text-ink-2">{m.provider.name}</span></Link><span className="shrink-0 text-sm text-ink-2">{tokens(m.contextWindow) ?? "Unknown"} context, {priceText(m, m.inputPrice)}{m.outputPrice !== null && ` / ${priceText(m, m.outputPrice)}`}</span></li>)}</ul>;
}
const ROUTES: Record<string, string> = { playground: "Playground", "route-check": "Route check" };
export function RequestTable({ rows }: { rows: RequestLogDto[] }) {
  return (
    <div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-sm text-ink-2 [&>th]:whitespace-nowrap [&>th]:pb-1.5 [&>th]:pr-4 [&>th]:font-medium"><th>Time</th><th>Model</th><th className="max-sm:hidden">From</th><th className="text-right">Tokens</th><th className="text-right max-sm:hidden">Duration</th><th className="pr-0! text-right">Est. cost</th></tr></thead>
      <tbody>{rows.map((r) => { const ok = r.status < 400; return (
        <tr key={r.id} className="border-t [&>td]:py-2 [&>td]:pr-4"><td className="whitespace-nowrap text-ink-2" title={time(r.createdAt)}><span className="inline-flex items-center gap-1.5">{ok ? <CircleCheck role="img" aria-label="Succeeded" className="size-3.5 text-ok" /> : <CircleX role="img" aria-label={`Failed: ${r.errorCode ?? r.status}`} className="size-3.5 text-bad" />}{ago(r.createdAt)}</span></td>
          <td className="max-w-64"><span className="block truncate">{r.modelId ? <Link href={`/models/${r.modelId}`} className="hover:text-accent"><Mono>{r.model}</Mono></Link> : <Mono>{r.model}</Mono>}</span>{!ok && <span className="block truncate text-sm text-bad">{r.errorCode?.replaceAll("_", " ") ?? `HTTP ${r.status}`}</span>}</td>
          <td className="whitespace-nowrap max-sm:hidden">{r.keyName ?? ROUTES[r.route] ?? "Deleted key"}</td><td className="whitespace-nowrap text-right">{r.inputTokens === null && r.outputTokens === null ? <span className="text-ink-2">Unknown</span> : `${count(r.inputTokens ?? 0)} / ${count(r.outputTokens ?? 0)}`}</td><td className="whitespace-nowrap text-right max-sm:hidden">{ms(r.latencyMs)}</td><td className="whitespace-nowrap pr-0! text-right">{r.estimatedCostUsd === null ? <span className="text-ink-2">Unknown</span> : money(Number(Number(r.estimatedCostUsd).toPrecision(3)))}</td></tr>
      ); })}</tbody></table></div>
  );
}
function Usage() {
  const [days, setDays] = useState("14");
  const u = useApi<UsageDto>(`/api/usage?days=${days}`, { keep: true });
  return (
    <Section title="Usage" action={<Segmented label="Period" value={days} onChange={setDays} options={[{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }, { value: "30", label: "30 days" }]} />}>
      {u.error ? <Problem error={u.error} retry={() => void u.refetch()} /> : !u.data ? <Rows n={3} h="h-12" /> : <>
        <dl className="mb-4 flex flex-wrap gap-x-9 gap-y-2">{([["Requests", count(u.data.totals.requests)], ["Failed", count(u.data.totals.errors)], ["Input tokens", tokens(u.data.totals.inputTokens)], ["Output tokens", tokens(u.data.totals.outputTokens)], ["Estimated cost", u.data.totals.requests > 0 && u.data.totals.unpricedRequests === u.data.totals.requests ? "Unknown" : cost(u.data.totals.estimatedCostUsd)]] as const).map(([k, v]) => <div key={k}><dt className="text-sm text-ink-2">{k}</dt><dd className="text-lg font-semibold">{v}</dd></div>)}</dl>
        <UsageChart data={u.data} />{u.data.totals.unpricedRequests > 0 && <p className="mt-2 text-sm text-ink-2">The cost leaves out {plural(u.data.totals.unpricedRequests, "request")} without a known price. Your provider&apos;s bill is what counts.</p>}</>}
    </Section>
  );
}
function Start({ d }: { d: DashboardDto }) {
  const steps = [
    { done: d.accounts.some((a) => a.status === "connected"), title: "Connect a provider", text: "Use your own API key, or Ollama on your computer.", href: "/providers?connect=choose", action: "Connect provider" },
    { done: d.favorites.length > 0 || d.recent.length > 0, title: "Choose a model", text: "Filter by price, context and capabilities, and compare up to four.", href: "/models?connected=true", action: "Discover models" },
    { done: d.connections.length > 0, title: "Connect a harness", text: "Copy a ready-made configuration into your coding tool or framework.", href: "/connect", action: "Connect harness" },
  ];
  const next = steps.findIndex((s) => !s.done);
  return (
    <ol className="mb-10 max-w-3xl border-y">{steps.map((s, i) => (
      <li key={s.title} className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b py-4 last:border-b-0"><span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-full border text-sm", s.done ? "border-accent bg-accent text-on-accent" : i === next ? "border-ink" : "text-ink-2")}>{s.done ? <Check className="size-4" /> : i + 1}</span>
        <div className="min-w-0 flex-1 basis-56"><p className="font-medium">{s.title}{s.done && <span className="sr-only"> (done)</span>}</p><p className="text-ink-2">{s.text}</p></div>{!s.done && <Button asChild variant={i === next ? "primary" : "outline"}><Link href={s.href}>{s.action}</Link></Button>}</li>
    ))}</ol>
  );
}
export function OverviewView() {
  const q = useApi<DashboardDto>("/api/dashboard", { refetchInterval: 30_000 });
  const d = q.data;
  if (q.error && !d) return <Page title="Overview"><Problem error={q.error} retry={() => void q.refetch()} /></Page>;
  if (!d) return <Page title="Overview"><Rows n={6} /></Page>;
  const fresh = !d.accounts.length || !d.connections.length, used = d.usage.totals.requests > 0;
  const attention = d.accounts.filter((a) => a.status === "needs_attention");
  return (
    <Page title="Overview" description={d.modelCount ? `${count(d.modelCount)} models in the catalog` : "The model catalog is loading. This takes about a minute after the first start."}>
      {fresh && <Start d={d} />}
      {!fresh && <nav aria-label="Quick actions" className="mb-9 flex flex-wrap gap-2">{ACTIONS.map((a) => <Button key={a.href} asChild><Link href={a.href}><a.icon aria-hidden />{a.label}</Link></Button>)}</nav>}
      {attention.length > 0 && <div className="mb-8 space-y-2">{attention.map((a) => <Notice key={a.id} tone="warn" action={<Button asChild size="sm"><Link href="/providers">Fix</Link></Button>}><span className="font-medium">{a.provider.name}: {a.label}.</span> {a.statusMessage}</Notice>)}</div>}
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[1.55fr_1fr]">
        <div className="min-w-0 space-y-10">
          {d.connections.length > 0 && <Section title="Harness connections" action={<More href="/harnesses">All connections</More>}><ul className="rounded-lg border">{d.connections.slice(0, 4).map((c) => <Connection key={c.id} c={c} />)}</ul></Section>}
          {used && <Usage />}
          {d.requests.length > 0 && <Section title="Recent requests" note="Prompts and answers are never stored."><RequestTable rows={d.requests} /></Section>}
          {!used && d.recommended.items.length === 0 && d.connections.length === 0 && d.recent.length === 0 && <p className="text-ink-2">Usage, connections and recent requests appear here after your first request.</p>}
          {d.recommended.items.length > 0 && <Section title="Suggested for harnesses" note={d.recommended.rule}><ModelLines items={d.recommended.items} /></Section>}
        </div>
        <div className="min-w-0 space-y-10">
          {d.accounts.length > 0 && <Section title="Providers" action={<More href="/providers">Manage</More>}><ul>{d.accounts.map((a) => <li key={a.id} className="flex items-center gap-3 border-b py-2.5 last:border-b-0"><Monogram name={a.provider.name} /><div className="min-w-0 flex-1"><p className="truncate font-medium">{a.provider.name}</p><p className="truncate text-sm text-ink-2">{a.label}</p></div><span className="text-sm"><AccountState status={a.status} /></span></li>)}</ul></Section>}
          {d.favorites.length > 0 && <Section title="Favourites" action={<More href="/models?favorites=true">All favourites</More>}><ModelLines items={d.favorites} /></Section>}
          {d.recent.length > 0 && <Section title="Recently viewed"><ModelLines items={d.recent} /></Section>}
        </div>
      </div>
    </Page>
  );
}
