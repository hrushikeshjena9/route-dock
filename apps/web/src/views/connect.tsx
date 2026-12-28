"use client";
import type { AccountDto, CompatibilityResult, ConnectionDto, ConnectionMode, CreatedKeyDto, GenerateDto, HarnessDto, ModelDetailDto, Platform } from "@routedock/contracts";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AccountState, SUPPORT_LEVELS } from "@/components/domain";
import { ModelSearch } from "@/components/model-picker";
import { RouteLine } from "@/components/route-line";
import { Compatibility, Files, Steps } from "@/components/setup-view";
import { Button } from "@/components/ui/button";
import { Field, Segmented, Select } from "@/components/ui/form";
import { Badge, CopyButton, Mono, Monogram, Notice, Page, Problem, Rows } from "@/components/ui/misc";
import type { ApiFail } from "@/lib/api";
import { api, useApi, useChange, useRefresh } from "@/lib/api";
import { idsIn } from "@/lib/format";
import { useUrl } from "@/lib/hooks";
import { cn } from "@/lib/utils";

function Step({ n, title, done, summary, open, onEdit, children }: { n: number; title: string; done: boolean; summary?: ReactNode; open: boolean; onEdit?: () => void; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-b py-5 last:border-b-0">
      <div className="flex items-center gap-3"><span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full border text-sm", done ? "border-accent bg-accent text-on-accent" : open ? "border-ink" : "text-ink-2")}>{n}</span>
        <h2 className={cn("font-semibold", !open && !done && "font-normal text-ink-2")}>{title}</h2>{done && !open && <div className="min-w-0 truncate text-ink-2">{summary}</div>}{done && !open && onEdit && <Button size="sm" variant="ghost" className="ml-auto" onClick={onEdit}>Change</Button>}</div>
      {open && <div className="mt-4 sm:pl-9">{children}</div>}
    </section>
  );
}
const guess = (): Platform => (typeof navigator === "undefined" ? "macos" : /win/i.test(navigator.platform) ? "windows" : /linux/i.test(navigator.platform) ? "linux" : "macos");

/** Follows one connection live. The server reports the moment the harness sends its first request. */
function useConnection(initial: ConnectionDto | null) {
  const [c, set] = useState(initial);
  const refresh = useRefresh(), id = initial?.id, direct = initial?.mode === "direct";
  useEffect(() => {
    if (!id || direct) return;
    const events = new EventSource(`/api/harness-connections/${id}/events`);
    events.onmessage = (e: MessageEvent<string>) => { const next = JSON.parse(e.data) as ConnectionDto; set(next); if (next.status === "working") { events.close(); void refresh("/api/harness-connections", "/api/dashboard"); } };
    return () => events.close();
  }, [id, direct]);  
  return c ?? initial;
}

export function ConnectView() {
  const { get, set } = useUrl();
  const harnessId = get("harness"), modelId = idsIn(get("model"))[0] ?? "", mode: ConnectionMode = get("mode") === "direct" ? "direct" : "gateway";
  const [platform, setPlatform] = useState<Platform>("macos"), [account, setAccount] = useState("default"), [editing, setEditing] = useState<"harness" | "model" | null>(null);
  const [made, setMade] = useState<{ connection: ConnectionDto; key: CreatedKeyDto | null; setup: GenerateDto } | null>(null);
  useEffect(() => setPlatform(guess()), []);
  const harnesses = useApi<HarnessDto[]>("/api/harnesses"), accounts = useApi<AccountDto[]>("/api/provider-accounts"), model = useApi<ModelDetailDto>(modelId ? `/api/models/${modelId}` : null);
  const h = harnesses.data?.find((x) => x.id === harnessId && x.support !== "unsupported"), m = modelId ? model.data : undefined;
  const mine = accounts.data?.filter((a) => a.provider.id === m?.provider.id) ?? [];
  const chosen = mine.find((a) => a.id === account);
  const body = { modelId, mode, platform, ...(chosen ? { providerAccountId: chosen.id } : {}) };
  const ready = !!h && !!m && !editing;
  const check = useQuery<GenerateDto, ApiFail>({ queryKey: ["/api/harnesses/generate", harnessId, JSON.stringify(body), accounts.dataUpdatedAt], enabled: ready && !made, queryFn: ({ signal }) => api("POST", `/api/harnesses/${harnessId}/generate`, body, signal) });
  const create = useChange(() => api<NonNullable<typeof made>>("POST", "/api/harness-connections", { ...body, harnessId }), { refresh: ["/api/harness-connections", "/api/keys", "/api/dashboard"], onDone: setMade });
  const live = useConnection(made?.connection ?? null);
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => { if (made) { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView({ block: "start" }); }; }, [made]);
  const result: CompatibilityResult | undefined = check.data?.compatibility;
  const directPossible = !!m && !m.local;
  const reset = () => { setMade(null); setEditing(null); };
  const state = live?.status === "working" ? "live" : made && mode === "gateway" ? "waiting" : "planning";

  return (
    <Page title="Connect a harness" description="RouteDock writes the configuration. You copy it, because RouteDock never changes files on your computer.">
      <div className="z-20 -mx-4 mb-2 border-b bg-bg px-4 py-4 sm:sticky sm:top-0 sm:-mx-6 sm:max-lg:top-12 sm:px-6 lg:-mx-8 lg:px-8">
        <RouteLine state={state} stops={[{ name: h?.name ?? "Harness", detail: h ? SUPPORT_LEVELS[h.support].label : "Not chosen", set: !!h }, ...(mode === "gateway" ? [{ name: "RouteDock", detail: made?.key ? `Key ${made.key.key.prefix}…` : "Gateway", set: !!made }] : []), { name: m?.name ?? "Model", detail: m ? m.provider.name : "Not chosen", set: !!m }]} />
      </div>
      <div className="max-w-3xl">
        <Step n={1} title="Harness" done={!!h} open={!made && (!h || editing === "harness")} summary={h?.name} {...(made ? {} : { onEdit: () => setEditing("harness") })}>
          {harnesses.error ? <Problem error={harnesses.error} retry={() => void harnesses.refetch()} /> : !harnesses.data ? <Rows n={5} /> : (["coding", "framework"] as const).map((kind) => (
            <div key={kind} className="mb-4"><h3 className="mb-1.5 text-sm text-ink-2">{kind === "coding" ? "Coding tools" : "Agent frameworks and proxies"}</h3>
              <ul className="grid gap-1.5 sm:grid-cols-2">{harnesses.data.filter((x) => x.kind === kind).map((x) => (
                <li key={x.id}><button type="button" disabled={x.support === "unsupported"} aria-pressed={x.id === harnessId} onClick={() => { set({ harness: x.id }); setEditing(null); }} className="flex w-full items-center gap-2.5 rounded-md border px-3 py-2 text-left hover:border-line-strong hover:bg-hover disabled:opacity-60 aria-pressed:border-accent aria-pressed:bg-accent-soft">
                  <Monogram name={x.name} /><span className="min-w-0 flex-1 truncate font-medium">{x.name}</span>{x.support !== "full" && <Badge tone={SUPPORT_LEVELS[x.support].tone}>{SUPPORT_LEVELS[x.support].label}</Badge>}</button></li>
              ))}</ul></div>
          ))}
        </Step>
        <Step n={2} title="Model" done={!!m} open={!made && !!h && editing !== "harness" && (!m || editing === "model")} summary={m && `${m.name} from ${m.provider.name}`} {...(made ? {} : { onEdit: () => setEditing("model") })}>
          {modelId && model.error ? <div className="mb-3"><Problem error={model.error} /></div> : null}
          <ModelSearch extra="&outputModality=text&includeUnknown=true" onPick={(x) => { set({ model: x.id }); setAccount("default"); setEditing(null); }} notes={(ids) => (ids.length && h ? `/api/harnesses/${h.id}/check-models?ids=${ids.join(",")}` : null)} />
        </Step>
        <Step n={3} title="Route and account" done={!!made} open={ready && !made} summary={mode === "gateway" ? `Through RouteDock with ${chosen?.label ?? "the default account"}` : "Directly to the provider"}>
          <div className="space-y-4">
            <div><Segmented label="Route" value={mode} onChange={(v) => set({ mode: v === "gateway" ? null : v })} options={[{ value: "gateway", label: "Through RouteDock" }, { value: "direct", label: "Directly to the provider", disabled: !directPossible }]} />
              <p className="mt-2 text-ink-2">{mode === "gateway" ? "The harness gets a RouteDock key. Usage and errors appear here, and your provider key stays on this server." : `The harness uses your ${m?.provider.name} key itself. RouteDock sees no requests and cannot confirm the connection.`}</p></div>
            {mode === "gateway" && m && (mine.length ? <Field label={`${m.provider.name} account`}><Select value={chosen?.id ?? "default"} onChange={setAccount} options={[{ value: "default", label: `Default (${mine.find((a) => a.isDefault)?.label ?? "none"})` }, ...mine.map((a) => ({ value: a.id, label: a.label }))]} className="max-w-sm" /></Field>
              : m.provider.gateway && accounts.data && <Notice tone="warn" action={<Button asChild size="sm"><Link href={`/providers?connect=${m.provider.id}`}>Connect {m.provider.name}</Link></Button>}>You have not connected {m.provider.name} yet.</Notice>)}
            {mode === "gateway" && chosen && <AccountState status={chosen.status} />}
            <div><p className="mb-1.5 font-medium">Where the harness runs</p><Segmented label="Operating system" value={platform} onChange={setPlatform} options={[{ value: "macos", label: "macOS" }, { value: "linux", label: "Linux" }, { value: "windows", label: "Windows" }]} /></div>
          </div>
        </Step>
        <Step n={4} title="Compatibility" done={!!made} open={ready && !made} summary="Checked">
          {check.error ? <Problem error={check.error} retry={() => void check.refetch()} /> : !result ? <Rows n={2} h="h-12" /> : <Compatibility r={result} />}
        </Step>
        <Step n={5} title="Configuration" done={!!made} open={ready && (!!made || !!check.data?.setup)} summary="">
          {made ? <Files data={made.setup} /> : check.data && <div className="space-y-5"><Files data={check.data} />
            <div className="rounded-lg border bg-rail p-4"><p className="mb-3">{mode === "gateway" ? `Next, RouteDock creates a key that works only for ${m?.name} and only for this connection. You see it once.` : "Save the connection to find this configuration again later. RouteDock creates no key for it."}</p><Button variant="primary" busy={create.isPending} onClick={() => create.mutate(undefined)}>{mode === "gateway" ? "Create key and continue" : "Save connection"}</Button></div></div>}
        </Step>
        {made && <div ref={heading} tabIndex={-1} className="scroll-mt-32 outline-none">
          {made.key && <Step n={6} title="Your key" done open summary="">
            <div className="space-y-3"><Notice tone="warn">Copy the key now. RouteDock stores only a fingerprint of it and cannot show it again.</Notice>
              <div className="flex flex-wrap items-center gap-2 rounded-md border bg-rail px-3 py-2"><Mono className="min-w-0 flex-1 select-all">{made.key.secret}</Mono><CopyButton text={made.key.secret} label="Copy key" variant="primary" /></div></div></Step>}
          <Step n={made.key ? 7 : 6} title="Set it up" done={live?.status === "working"} open summary="">{made.setup.setup && <Steps steps={made.setup.setup.steps} />}</Step>
          <Step n={made.key ? 8 : 7} title="Test it" done={live?.status === "working"} open summary="">
            <div className="space-y-5">{made.setup.setup && <Steps steps={made.setup.setup.verify} />}{live && mode === "gateway" && <LiveTest c={live} />}{mode === "direct" && <Notice>Requests go straight to {m?.provider.name}, so RouteDock cannot tell whether they arrive. Check the harness itself.</Notice>}</div>
          </Step>
          <div className="flex flex-wrap gap-2 py-6"><Button asChild variant={live?.status === "working" ? "primary" : "outline"}><Link href="/harnesses">Go to your connections</Link></Button><Button onClick={() => { reset(); set({ harness: null, model: null, mode: null }); }}>Connect another</Button></div>
        </div>}
      </div>
    </Page>
  );
}
function LiveTest({ c }: { c: ConnectionDto }) {
  const check = useChange(() => api<{ latencyMs: number; answer: string }>("POST", `/api/harness-connections/${c.id}/route-check`), { quiet: true });
  return (
    <div role="status" className="rounded-lg border p-4">
      {c.status === "working" ? <p className="flex items-center gap-2.5 font-medium"><CircleCheck aria-hidden className="size-5 text-ok" />{c.harness.name} is connected. Its first request has arrived.</p> : <>
        <p className="flex items-center gap-2.5 font-medium"><LoaderCircle aria-hidden className="size-4 animate-spin text-accent" />Waiting for the first request from {c.harness.name}</p>
        <p className="mt-1 text-ink-2">This page updates by itself. If nothing arrives, check first whether RouteDock can reach the model.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3"><Button size="sm" busy={check.isPending} onClick={() => check.mutate(undefined)}>Check the route</Button><span className="text-sm text-ink-2">Sends one short request with your own account. Uses a few tokens.</span></div>
        {check.data && <p className="mt-3">RouteDock reached {c.model.name} in {check.data.latencyMs} ms{check.data.answer && <>, and it answered “{check.data.answer}”</>}. If the harness still does not connect, the problem is in its configuration.</p>}{check.error && <div className="mt-3"><Problem error={check.error} /></div>}
      </>}
    </div>
  );
}
