"use client";
import type { ConnectionDto, GenerateDto, HarnessDto } from "@routedock/contracts";
import { Cable, Ellipsis, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CONNECTION_STATUS, StatusLabel, SUPPORT_LEVELS } from "@/components/domain";
import { RouteLine } from "@/components/route-line";
import { SetupView } from "@/components/setup-view";
import { Button } from "@/components/ui/button";
import { CheckRow } from "@/components/ui/form";
import { Badge, Empty, Mono, Monogram, Notice, Page, Problem, Rows, Section } from "@/components/ui/misc";
import { Confirm, Dialog, Menu, MenuItem, MenuLine } from "@/components/ui/overlay";
import { api, useApi, useChange } from "@/lib/api";
import { ago, day } from "@/lib/format";

const LIFECYCLE = { active: null, low_activity: "Low activity", legacy: "Legacy project", discontinued: "Discontinued" } as const;

export function Connection({ c }: { c: ConnectionDto }) {
  const [dialog, setDialog] = useState<"setup" | "delete" | null>(null), [revoke, setRevoke] = useState(true);
  const setup = useApi<GenerateDto>(dialog === "setup" ? `/api/harness-connections/${c.id}/setup` : null);
  const remove = useChange(() => api("DELETE", `/api/harness-connections/${c.id}?revokeKey=${revoke && c.mode === "gateway"}`), { refresh: ["/api/harness-connections", "/api/keys", "/api/dashboard"], done: "Connection deleted", onDone: () => setDialog(null) });
  const check = useChange(() => api<{ latencyMs: number }>("POST", `/api/harness-connections/${c.id}/route-check`), { refresh: ["/api/requests", "/api/dashboard"], done: (r) => `RouteDock reached ${c.model.name} in ${r.latencyMs} ms. The harness itself was not tested.` });
  const s = CONNECTION_STATUS[c.status];
  return (
    <li className="border-b px-4 py-4 last:border-b-0">
      <div className="flex items-start gap-3">
        <RouteLine className="min-w-0 flex-1" state={c.status === "working" ? "live" : c.status === "key_revoked" ? "broken" : c.status === "waiting" ? "waiting" : "planning"}
          stops={[{ name: c.harness.name, detail: c.keyPrefix ? `Key ${c.keyPrefix}…` : null, set: true }, ...(c.mode === "gateway" ? [{ name: "RouteDock", detail: "Gateway", set: true }] : []), { name: c.model.name, detail: c.model.gatewayId, set: true }]} />
        <Menu trigger={<Button size="icon" variant="ghost" aria-label={`Actions for ${c.harness.name} and ${c.model.name}`}><Ellipsis /></Button>}>
          <MenuItem onSelect={() => setDialog("setup")}>Show configuration</MenuItem>{c.mode === "gateway" && <MenuItem disabled={check.isPending} onSelect={() => check.mutate(undefined)}>Check route (uses a few tokens)</MenuItem>}<MenuLine /><MenuItem danger onSelect={() => setDialog("delete")}>Delete</MenuItem></Menu>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-ink-2"><StatusLabel status={s.status} text={s.label} className="text-ink" /><span>{c.status === "working" ? `Last request ${ago(c.lastRequestAt)}` : s.text}</span></p>
      <Dialog open={dialog === "setup"} onOpenChange={(v) => setDialog(v ? "setup" : null)} title={`${c.harness.name} with ${c.model.name}`} className="max-w-3xl">{setup.error ? <Problem error={setup.error} /> : !setup.data ? <Rows n={4} /> : <SetupView data={setup.data} />}</Dialog>
      <Confirm open={dialog === "delete"} onOpenChange={(v) => setDialog(v ? "delete" : null)} title="Delete this connection?" action="Delete connection" busy={remove.isPending} onConfirm={() => remove.mutate(undefined)}>
        <p>RouteDock forgets the connection. The configuration in {c.harness.name} stays as it is, because RouteDock never changes files on your computer.</p>{c.mode === "gateway" && c.status !== "key_revoked" && <CheckRow label="Also revoke its API key" checked={revoke} onChange={setRevoke} />}</Confirm>
    </li>
  );
}

function Tile({ h }: { h: HarnessDto }) {
  const s = SUPPORT_LEVELS[h.support], life = LIFECYCLE[h.lifecycle];
  return (
    <li className="relative flex gap-3 border-b py-4 pr-2">
      <Monogram name={h.name} className="mt-0.5" />
      <div className="min-w-0"><p className="flex flex-wrap items-center gap-x-2 gap-y-1"><Link href={`/harnesses/${h.id}`} className="font-medium after:absolute after:inset-0 hover:text-accent">{h.name}</Link><Badge tone={s.tone}>{s.label}</Badge>{life && life !== "Legacy project" && <Badge>{life}</Badge>}</p>
        <p className="mt-0.5 text-ink-2">{h.summary}{h.formerNames.some((n) => !h.summary.includes(n)) && ` Formerly ${h.formerNames.join(", ")}.`}</p></div>
    </li>
  );
}
export function HarnessesView() {
  const list = useApi<HarnessDto[]>("/api/harnesses"), connections = useApi<ConnectionDto[]>("/api/harness-connections", { refetchInterval: 15_000 });
  const group = (kind: HarnessDto["kind"]) => list.data?.filter((h) => h.kind === kind) ?? [];
  return (
    <Page title="Harness Hub" description="A harness is the tool that runs a model: a coding assistant or an agent framework. Pick one, pick a model, and RouteDock writes the configuration for you to copy." actions={<Button asChild variant="primary"><Link href="/connect"><Cable />Connect harness</Link></Button>}>
      <Section title="Your connections" className="mb-10">
        {connections.error ? <Problem error={connections.error} retry={() => void connections.refetch()} /> : !connections.data ? <Rows n={2} h="h-16" /> : !connections.data.length ? <Empty title="No harness connected" action={<Button asChild variant="primary"><Link href="/connect">Connect harness</Link></Button>}>Each connection gets its own key, so you can see when its first request arrives and revoke it alone.</Empty>
          : <ul className="rounded-lg border">{connections.data.map((c) => <Connection key={c.id} c={c} />)}</ul>}
      </Section>
      {list.error ? <Problem error={list.error} retry={() => void list.refetch()} /> : !list.data ? <Rows n={6} h="h-16" /> : (
        <div className="grid gap-x-12 gap-y-9 lg:grid-cols-2"><Section title="Coding tools"><ul className="border-t">{group("coding").map((h) => <Tile key={h.id} h={h} />)}</ul></Section><Section title="Agent frameworks and proxies"><ul className="border-t">{group("framework").map((h) => <Tile key={h.id} h={h} />)}</ul></Section></div>
      )}
    </Page>
  );
}

const FORMATS = { chat_completions: "Chat Completions", responses: "Responses", messages: "Anthropic Messages" };
const METHODS: Record<string, string> = { file: "Configuration file", environment: "Environment variables", ui: "The tool's own settings", code: "Your code", none: "None" };
export function HarnessView({ id }: { id: string }) {
  const q = useApi<HarnessDto>(`/api/harnesses/${id}`);
  if (q.error) return <Page title="Harness">{q.error.status === 404 ? <Notice action={<Button asChild size="sm"><Link href="/harnesses">All harnesses</Link></Button>}>RouteDock does not know this harness.</Notice> : <Problem error={q.error} retry={() => void q.refetch()} />}</Page>;
  const h = q.data;
  if (!h) return <Page title="Loading harness"><Rows /></Page>;
  const s = SUPPORT_LEVELS[h.support];
  const fact = (k: string, v: React.ReactNode) => <div className="grid gap-x-4 border-b py-2.5 sm:grid-cols-[11rem_1fr]"><dt className="text-ink-2">{k}</dt><dd>{v}</dd></div>;
  return (
    <Page title={<span className="flex flex-wrap items-center gap-2.5">{h.name}<Badge tone={s.tone}>{s.label}</Badge></span>} description={h.summary} actions={<>{h.installUrl && <Button asChild><a href={h.installUrl} target="_blank" rel="noreferrer noopener">Install guide<ExternalLink /></a></Button>}{h.support !== "unsupported" && <Button asChild variant="primary"><Link href={`/connect?harness=${h.id}`}><Cable />Connect {h.name}</Link></Button>}</>}>
      <div className="max-w-3xl space-y-8">
        <div className="space-y-2.5">{h.statusNote && <Notice tone={h.lifecycle === "active" ? "info" : "warn"}>{h.statusNote}</Notice>}
          {h.support !== "unsupported" && !h.testedVersions.length && <Notice>This configuration follows {h.name}&apos;s documentation. Nobody has confirmed it with the tool itself yet.</Notice>}
          {h.docsStale && <Notice tone="warn">RouteDock&apos;s information about {h.name} is more than 60 days old. Compare it with the documentation below.</Notice>}</div>
        <Section title="How it connects"><dl className="border-t">
          {fact("Support", `${s.label}. ${s.text}`)}{fact("API formats", h.apiFormats.length ? h.apiFormats.map((f) => FORMATS[f]).join(", ") : "None that RouteDock can serve")}{fact("Configured through", METHODS[h.configMethod] ?? h.configMethod)}
          {fact("Custom address", !h.endpoint.custom ? "Not possible" : h.endpoint.reachableFrom === "local" ? "Yes, including localhost" : "Only a public https address")}{h.support !== "unsupported" && fact("API key", h.apiKey.notes)}{h.support !== "unsupported" && fact("Model name", h.modelIdNotes)}
          {h.files.length > 0 && fact("Files", <ul className="space-y-1">{h.files.map((f, i) => <li key={i}><Mono>{f.path.macos}</Mono> <span className="text-ink-2">({f.scope === "user" ? "for all projects" : "per project"})</span></li>)}</ul>)}{fact("Runs on", h.platforms.join(", ") || "Unknown")}{fact("Tested with", h.testedVersions.join(", ") || "No version yet")}
        </dl></Section>
        {h.limitations.length > 0 && <Section title="Limitations"><ul className="list-disc space-y-1.5 pl-5">{h.limitations.map((l) => <li key={l}>{l}</li>)}</ul></Section>}
        <Section title="Sources"><ul className="space-y-1.5">{h.docs.map((d) => <li key={d.url}><a href={d.url} target="_blank" rel="noreferrer noopener" className="text-accent underline underline-offset-2">{d.label}</a> <span className="text-ink-2">read {day(d.checkedAt)}</span></li>)}</ul></Section>
      </div>
    </Page>
  );
}
