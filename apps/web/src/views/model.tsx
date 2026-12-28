"use client";
import type { AccountDto, ModelDetailDto, PriceDto } from "@routedock/contracts";
import { CAPABILITIES, CAPABILITY_LABELS } from "@routedock/contracts";
import { Cable, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";
import { CompareButton, FavoriteButton, LifecycleBadge, Sourced, Status, SupportValue } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/form";
import { Badge, CodeBlock, CopyButton, Mono, Notice, Page, Problem, Rows, Section } from "@/components/ui/misc";
import { api, useApi, useChange } from "@/lib/api";
import { COMPONENT_LABELS, conditionText, count, day, money, priceText, sortPrices, UNIT_LABELS } from "@/lib/format";

const FORMAT_LABELS = { chat_completions: "Chat Completions", responses: "Responses", messages: "Anthropic Messages" };
export const FORMAT_PATHS = { chat_completions: "/v1/chat/completions", responses: "/v1/responses", messages: "/v1/messages" };
const cell = "border-b py-2 pr-4 text-left align-top";

function PriceHistory({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const h = useApi<PriceDto[]>(open ? `/api/models/${id}/price-history` : null);
  const past = h.data?.filter((p) => p.effectiveTo) ?? [];
  return (
    <details className="mt-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="w-fit text-accent">Earlier prices</summary>
      <div className="mt-2">{!open ? null : h.error ? <Problem error={h.error} /> : !h.data ? <Rows n={2} h="h-6" /> : !past.length ? <p className="text-ink-2">No change has been recorded since this RouteDock first saw the model.</p> : (
        <ul className="space-y-1">{past.map((p, i) => <li key={i}>{COMPONENT_LABELS[p.component]}: {p.amountUsd === null ? "variable" : money(p.amountUsd)} {UNIT_LABELS[p.unit]}{conditionText(p.conditions) && ` (${conditionText(p.conditions)})`}, until {day(p.effectiveTo)}</li>)}</ul>
      )}</div>
    </details>
  );
}

export function ModelView({ id }: { id: string }) {
  const q = useApi<ModelDetailDto>(`/api/models/${id}`), accounts = useApi<AccountDto[]>("/api/provider-accounts"), settings = useApi<{ gatewayUrl: string }>("/api/settings");
  const assign = useChange((accountId: string) => (accountId === "default" ? api("DELETE", `/api/models/${id}/account`) : api("PUT", `/api/models/${id}/account`, { accountId })), { refresh: ["/api/provider-accounts"], done: "Account saved for this model" });
  if (q.error) return <Page title="Model">{q.error.status === 404 || q.error.status === 400 ? <Notice action={<Button asChild size="sm"><Link href="/models">All models</Link></Button>}>This model does not exist, or belongs to another user&apos;s account.</Notice> : <Problem error={q.error} retry={() => void q.refetch()} />}</Page>;
  const m = q.data;
  if (!m) return <Page title="Loading model"><Rows /></Page>;
  const mine = accounts.data?.filter((a) => a.provider.id === m.provider.id) ?? [];
  const assigned = mine.find((a) => a.assignedModels.some((x) => x.id === m.id));
  const fact = (label: string, value: ReactNode, field?: string) => <div className="flex justify-between gap-4 border-b py-2 last:border-b-0"><dt className="text-ink-2">{label}</dt><dd className="text-right">{value === null || value === undefined ? <span className="text-ink-2">Unknown</span> : field ? <Sourced p={m.provenance[field]} label={label} mark>{value}</Sourced> : value}</dd></div>;
  return (
    <Page title={<span className="flex flex-wrap items-center gap-2.5">{m.name}<LifecycleBadge m={m} /></span>}
      description={<><span className="flex flex-wrap items-center gap-x-3 gap-y-1">{m.provider.name}<Status status={m.status} /><span className="inline-flex items-center"><Mono>{m.modelId}</Mono><CopyButton iconOnly label="Copy model ID" text={m.modelId} /></span></span>{m.description && <p className="mt-2 line-clamp-4">{m.description}</p>}</>}
      actions={<><FavoriteButton m={m} size="md" /><CompareButton m={m} /><Button asChild variant="primary"><Link href={`/connect?model=${m.id}`}><Cable />Connect Model</Link></Button></>}>
      {(m.lifecycle === "deprecated" || m.lifecycle === "retired") && <div className="mb-6"><Notice tone="warn">{m.provider.name} {m.lifecycle === "retired" ? "has retired this model" : "plans to retire this model"}{m.retiresAt && ` on ${day(m.retiresAt)}`}. Choose another one for new work.</Notice></div>}
      <div className="grid gap-x-12 gap-y-9 lg:grid-cols-[1.4fr_1fr]">
        <div className="min-w-0 space-y-9">
          <Section title="Pricing" note={m.local ? "This model runs on your own computer, so no provider charges for it." : `What ${m.provider.name} charges you, in US dollars. RouteDock adds nothing.`}>
            {m.local ? null : !m.prices.length ? <p className="text-ink-2">{m.provider.name}&apos;s price for this model is unknown to RouteDock. <a className="text-accent underline underline-offset-2" href={m.docsUrl ?? m.providerDocsUrl} target="_blank" rel="noreferrer noopener">Check the provider&apos;s documentation</a>.</p> : (
              <div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-sm text-ink-2"><th className={`${cell} font-medium`}>For</th><th className={`${cell} font-medium`}>Price</th><th className={`${cell} font-medium`}>When</th></tr></thead>
                <tbody>{sortPrices(m.prices).map((p, i) => <tr key={i}><td className={cell}>{COMPONENT_LABELS[p.component]}</td><td className={`${cell} whitespace-nowrap`}><Sourced p={p.provenance} label={`${COMPONENT_LABELS[p.component]} price`} mark>{p.amountUsd === null ? "Varies" : money(p.amountUsd)}</Sourced> <span className="text-sm text-ink-2">{UNIT_LABELS[p.unit]}</span></td><td className={`${cell} text-ink-2`}>{conditionText(p.conditions) ?? (m.hasConditionalPrice ? "Otherwise" : "Always")}</td></tr>)}</tbody></table></div>
            )}
            {!m.local && <PriceHistory id={m.id} />}
          </Section>
          <Section title="Capabilities" note="“Unknown” means that no source states it either way.">
            <ul className="grid gap-x-8 sm:grid-cols-2">{CAPABILITIES.map((id) => m.capabilityDetails.find((c) => c.capability === id) ?? { capability: id, support: "unknown" as const, provenance: null }).map((c) => <li key={c.capability} className="flex justify-between gap-4 border-b py-2"><span>{CAPABILITY_LABELS[c.capability]}</span>{c.support === "unknown" ? <SupportValue value="unknown" /> : <Sourced p={c.provenance} label={CAPABILITY_LABELS[c.capability]}><SupportValue value={c.support} /></Sourced>}</li>)}</ul>
          </Section>
          <Section title="Use it" action={<Button asChild size="sm"><Link href={`/playground?models=${m.id}`}>Try in playground</Link></Button>}>
            {m.formats.length ? <div className="space-y-3">
              <p className="text-ink-2">Send requests to RouteDock with one of your <Link href="/keys" className="text-accent underline underline-offset-2">API keys</Link>. <Link href={`/connect?model=${m.id}`} className="text-accent underline underline-offset-2">Connect Model</Link> writes the configuration for a coding tool or framework.</p>
              <ul className="flex flex-wrap gap-2">{m.formats.map((f) => <li key={f}><Badge>{FORMAT_LABELS[f]} <span className="font-mono font-normal">{FORMAT_PATHS[f]}</span></Badge></li>)}</ul>
              <CodeBlock title="Terminal" code={`curl ${settings.data?.gatewayUrl ?? ""}/v1/chat/completions \\\n  -H "Authorization: Bearer $ROUTEDOCK_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "${m.gatewayId}", "messages": [{"role": "user", "content": "Hello"}]}'`} />
            </div> : <Notice>The gateway does not support {m.provider.name} yet. Some harnesses can still connect to {m.provider.name} directly with your own provider key.</Notice>}
          </Section>
          {m.siblings.length > 0 && <Section title="Also offered by"><ul>{m.siblings.map((s) => <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-4 border-b py-2"><Link href={`/models/${s.id}`} className="font-medium hover:text-accent">{s.providerName}</Link><Mono className="mr-auto text-ink-2">{s.modelId}</Mono><span>{priceText({ local: false, priceVariable: false }, s.inputPrice)} in, {priceText({ local: false, priceVariable: false }, s.outputPrice)} out</span></li>)}</ul></Section>}
        </div>
        <div className="space-y-9">
          <Section title="Details"><dl>
            {fact("Context window", m.contextWindow === null ? null : `${count(m.contextWindow)} tokens`, "contextWindow")}
            {m.local && fact("Context while running", m.servingContextLength === null ? null : `${count(m.servingContextLength)} tokens`)}
            {fact("Maximum output", m.maxOutputTokens === null ? null : `${count(m.maxOutputTokens)} tokens`, "maxOutputTokens")}
            {fact("Accepts", m.inputModalities.length ? m.inputModalities.join(", ") : null, "inputModalities")}{fact("Produces", m.outputModalities.length ? m.outputModalities.join(", ") : null, "outputModalities")}
            {fact("Family", m.family ? <Link className="hover:text-accent" href={`/models?q=${encodeURIComponent(m.family)}`}>{m.family}</Link> : null)}{fact("Released", day(m.releasedAt), "releasedAt")}{fact("Record changed", day(m.updatedAt))}
            {m.aliases.length > 0 && fact("Other names", m.aliases.join(", "))}
          </dl><a href={m.docsUrl ?? m.providerDocsUrl} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex items-center gap-1.5 text-accent hover:underline">{m.provider.name} documentation<ExternalLink aria-hidden className="size-3.5" /></a></Section>
          <Section title="Your account">
            {accounts.error ? <Problem error={accounts.error} /> : !accounts.data ? <Rows n={1} /> : !mine.length ? <p className="text-ink-2">You have not connected {m.provider.name}. <Link href={`/providers?connect=${m.provider.id}`} className="text-accent underline underline-offset-2">Connect it</Link> to use this model.</p>
              : <><p className="mb-3">{m.accessible ? "One of your accounts lists this model." : <span className="text-warn">Your {m.provider.name} account does not list this model. A request may fail.</span>}</p>
                <Field label="Account for this model" help="Used when neither the request nor the API key names an account."><Select value={assigned?.id ?? "default"} onChange={(v) => assign.mutate(v)} disabled={assign.isPending} options={[{ value: "default", label: `Default (${mine.find((a) => a.isDefault)?.label ?? "none"})` }, ...mine.map((a) => ({ value: a.id, label: a.label }))]} /></Field></>}
          </Section>
        </div>
      </div>
    </Page>
  );
}
