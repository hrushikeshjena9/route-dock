"use client";
import type { AccountDto, ProviderDto } from "@routedock/contracts";
import { Ellipsis, ExternalLink, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { AccountState, Status } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Badge, Empty, Monogram, Notice, Page, Problem, Rows, Section } from "@/components/ui/misc";
import { Confirm, Dialog, Menu, MenuItem, MenuLine } from "@/components/ui/overlay";
import { api, useApi, useChange } from "@/lib/api";
import { ago, count, plural } from "@/lib/format";
import { useUrl } from "@/lib/hooks";

const REFRESH = ["/api/provider-accounts", "/api/providers", "/api/models", "/api/dashboard", "/api/harness-connections"];

function AccountForm({ provider, account, onDone }: { provider: ProviderDto; account?: AccountDto; onDone: (a: AccountDto) => void }) {
  const [label, setLabel] = useState(account?.label ?? (provider.accountCount ? `Personal ${provider.accountCount + 1}` : "Personal")), [credential, setCredential] = useState(""), [baseUrl, setBaseUrl] = useState(account?.baseUrl ?? "http://localhost:11434"), [ctx, setCtx] = useState(account?.contextLength?.toString() ?? "");
  const save = useChange(() => {
    // "localhost:11434" is how Ollama itself writes its address.
    const address = baseUrl.trim();
    const local = provider.local ? { baseUrl: address.includes("://") ? address : `http://${address}`, ...(ctx ? { contextLength: Number(ctx) } : account ? { contextLength: null } : {}) } : {};
    const body = { label, ...(credential ? { credential: credential.trim() } : {}), ...local };
    return account ? api<AccountDto>("PATCH", `/api/provider-accounts/${account.id}`, body) : api<AccountDto>("POST", "/api/provider-accounts", { provider: provider.id, ...body });
  }, { refresh: REFRESH, quiet: true, onDone });
  const f = save.error?.fields ?? {};
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(undefined); };
  return (
    <form onSubmit={submit} className="space-y-4" autoComplete="off">
      <Field label="Label" help="Helps you tell several accounts apart." error={f["label"]}><Input required maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      {provider.local ? <>
        <Field label="Address" help="As the RouteDock server sees it. Inside Docker this is usually http://host.docker.internal:11434." error={f["baseUrl"]}><Input required inputMode="url" spellCheck={false} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="font-mono" /></Field>
        <Field label="Context length" help="Optional. Set this if you changed Ollama's context length. RouteDock otherwise uses what Ollama reports." error={f["contextLength"]}><Input type="number" min={1024} inputMode="numeric" value={ctx} onChange={(e) => setCtx(e.target.value)} /></Field>
        <Field label="Key" help="Optional. Only for an Ollama server behind a proxy that asks for one." error={f["credential"]}><Input type="password" autoComplete="off" value={credential} onChange={(e) => setCredential(e.target.value)} /></Field>
      </> : (
        <Field label={account ? "New API key" : "API key"} error={f["credential"]} help={<>{account?.lastFour && `Leave empty to keep the key ending in ${account.lastFour}. `}Stored encrypted and never shown again.{provider.keysUrl && <> <a href={provider.keysUrl} target="_blank" rel="noreferrer noopener" className="text-accent underline underline-offset-2">Create a key at {provider.name}</a></>}</>}>
          <Input required={!account} type="password" autoComplete="off" spellCheck={false} value={credential} onChange={(e) => setCredential(e.target.value)} className="font-mono" /></Field>
      )}
      {save.error && !Object.keys(f).length && <Problem error={save.error} />}
      <p className="text-sm text-ink-2">RouteDock then tests the connection by asking {provider.name} for its model list. This uses no tokens.</p>
      <div className="flex justify-end"><Button type="submit" variant="primary" busy={save.isPending}>{save.isPending ? "Testing" : account ? "Save and test" : "Connect and test"}</Button></div>
    </form>
  );
}

function Account({ a, provider }: { a: AccountDto; provider: ProviderDto | undefined }) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const test = useChange(() => api<AccountDto>("POST", `/api/provider-accounts/${a.id}/test`), { refresh: REFRESH, done: (r) => (r.status === "connected" ? `${r.label} is connected` : null) });
  const makeDefault = useChange(() => api("PUT", `/api/provider-accounts/${a.id}/default`), { refresh: REFRESH, done: `${a.label} is now the default for ${a.provider.name}` });
  const unassign = useChange((id: string) => api("DELETE", `/api/models/${id}/account`), { refresh: ["/api/provider-accounts"] });
  const remove = useChange(() => api("DELETE", `/api/provider-accounts/${a.id}`), { refresh: REFRESH, done: `${a.label} deleted`, onDone: () => setDialog(null) });
  return (
    <li className="border-b px-4 py-3.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Monogram name={a.provider.name} />
        <div className="min-w-0 flex-1 basis-40"><p className="flex flex-wrap items-center gap-2 font-medium">{a.provider.name}: {a.label}{a.isDefault && <Badge>Default</Badge>}</p><p className="truncate text-sm text-ink-2">{a.baseUrl ?? `Key ending in ${a.lastFour}`}</p></div>
        <div className="basis-56 text-sm"><AccountState status={a.status} /><p className="text-ink-2">Tested {ago(a.lastCheckedAt)}{a.latencyMs !== null && ` in ${a.latencyMs} ms`}</p></div>
        <div className="flex gap-1.5"><Button size="sm" busy={test.isPending} onClick={() => test.mutate(undefined)}>{!test.isPending && <RefreshCw />}Test</Button>
          <Menu trigger={<Button size="icon" variant="ghost" aria-label={`More actions for ${a.label}`}><Ellipsis /></Button>}><MenuItem onSelect={() => setDialog("edit")}>Edit or replace key</MenuItem><MenuItem disabled={a.isDefault} onSelect={() => makeDefault.mutate(undefined)}>Make default</MenuItem><MenuLine /><MenuItem danger onSelect={() => setDialog("delete")}>Delete</MenuItem></Menu></div>
      </div>
      {a.statusMessage && <div className="mt-3"><Notice tone={a.status === "needs_attention" ? "warn" : "info"}>{a.statusMessage}</Notice></div>}
      {a.assignedModels.length > 0 && <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-ink-2">Always used for {a.assignedModels.map((m) => <span key={m.id} className="inline-flex items-center gap-1"><Link href={`/models/${m.id}`} className="text-accent hover:underline">{m.name}</Link><button className="rounded px-1 hover:bg-hover hover:text-ink" aria-label={`Stop using ${a.label} for ${m.name}`} onClick={() => unassign.mutate(m.id)}>remove</button></span>)}</p>}
      {provider && <Dialog open={dialog === "edit"} onOpenChange={(v) => setDialog(v ? "edit" : null)} title={`Edit ${a.label}`}><AccountForm provider={provider} account={a} onDone={() => setDialog(null)} /></Dialog>}
      <Confirm open={dialog === "delete"} onOpenChange={(v) => setDialog(v ? "delete" : null)} title={`Delete ${a.label}?`} action="Delete account" busy={remove.isPending} onConfirm={() => remove.mutate(undefined)}>
        <p>RouteDock deletes its copy of the credential. The key itself stays valid at {a.provider.name} until you revoke it there.</p>
        {(a.dependents.connections > 0 || a.dependents.keys > 0 || a.assignedModels.length > 0) && <><p className="font-medium text-ink">These depend on this account:</p><ul className="list-disc pl-5">{a.dependents.connections > 0 && <li>{plural(a.dependents.connections, "harness connection")}</li>}{a.dependents.keys > 0 && <li>{plural(a.dependents.keys, "API key")}</li>}{a.assignedModels.length > 0 && <li>{plural(a.assignedModels.length, "model assignment")}</li>}</ul><p>They fall back to another {a.provider.name} account if you have one. Otherwise their requests fail.</p></>}
      </Confirm>
    </li>
  );
}

export function ProvidersView() {
  const { get, set } = useUrl();
  const providers = useApi<ProviderDto[]>("/api/providers"), accounts = useApi<AccountDto[]>("/api/provider-accounts");
  const wanted = get("connect"), choosing = wanted === "choose";
  const target = providers.data?.find((p) => p.id === wanted);
  const [result, setResult] = useState<AccountDto | null>(null);
  const check = useChange((id: string) => api("POST", `/api/providers/${id}/check`), { refresh: ["/api/providers", "/api/models"], done: "Status checked" });
  const close = () => { set({ connect: null }); setResult(null); };
  const names = (list: ProviderDto[]) => list.map((p) => ({ value: p.id, label: p.name, ...(p.gateway ? {} : { note: "catalog only" }) }));
  return (
    <Page title="Providers" description="Connect your own provider accounts. Requests use your key, and the provider bills you directly." actions={<Button variant="primary" onClick={() => set({ connect: "choose" })}><Plus />Connect provider</Button>}>
      <Section title="Your accounts" className="mb-10">
        {accounts.error ? <Problem error={accounts.error} retry={() => void accounts.refetch()} /> : !accounts.data ? <Rows n={2} h="h-14" /> : !accounts.data.length ? <Empty title="No provider connected" action={<Button variant="primary" onClick={() => set({ connect: "choose" })}>Connect provider</Button>}>You can browse models without an account. To send requests, connect one with an API key, or connect Ollama to use models on your own computer.</Empty>
          : <ul className="rounded-lg border">{accounts.data.map((a) => <Account key={a.id} a={a} provider={providers.data?.find((p) => p.id === a.provider.id)} />)}</ul>}
      </Section>
      <Section title="All providers" note="Status comes from the provider's status page and from RouteDock's own checks. It stays unknown when there is no recent check.">
        {providers.error ? <Problem error={providers.error} retry={() => void providers.refetch()} /> : !providers.data ? <Rows n={8} /> : (
          <ul className="rounded-lg border">{providers.data.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3 last:border-b-0">
              <Monogram name={p.name} />
              <div className="min-w-0 flex-1 basis-44"><p className="flex flex-wrap items-center gap-2 font-medium">{p.name}{p.gateway ? <Badge tone="accent">Gateway</Badge> : <Badge>Catalog</Badge>}</p>
                <p className="text-sm text-ink-2">{p.modelCount ? <Link href={`/models?provider=${p.id}`} className="hover:text-accent hover:underline">{count(p.modelCount)} models</Link> : p.local ? "Models appear after you connect" : "No models yet"}{!p.gateway && ", gateway support planned"}{p.lastSync && !p.lastSync.ok && <span className="text-warn">, last catalog update failed</span>}</p></div>
              <div className="basis-36 text-sm"><Status status={p.status} /></div>
              <div className="flex justify-end gap-1.5 sm:w-64">{p.accountCount > 0 && !p.local && <Button size="sm" variant="ghost" busy={check.isPending && check.variables === p.id} onClick={() => check.mutate(p.id)}>Check now</Button>}<Button size="sm" onClick={() => set({ connect: p.id })}>{p.accountCount ? "Add account" : "Connect"}</Button><Button asChild size="icon" variant="ghost"><a href={p.docsUrl} target="_blank" rel="noreferrer noopener" aria-label={`${p.name} documentation`}><ExternalLink /></a></Button></div>
            </li>
          ))}</ul>
        )}
      </Section>
      <Dialog open={(choosing || !!target) && !!providers.data} onOpenChange={(v) => { if (!v) close(); }} title={result ? (result.status === "connected" ? `${result.provider.name} is connected` : "Saved, but the test failed") : target ? `Connect ${target.name}` : "Connect a provider"}>
        {result ? <div className="space-y-4">{result.status === "connected" ? <p>{result.statusMessage ?? (target?.local ? "RouteDock reached it. Its models are now in the catalog." : "The key works. Models that your account can use are now marked in the catalog.")}</p> : <Notice tone="warn">{result.statusMessage}</Notice>}
          <div className="flex justify-end gap-2"><Button onClick={close}>Close</Button>{result.status === "connected" && <Button asChild variant="primary"><Link href={`/models?connected=true&provider=${result.provider.id}`}>Choose a model</Link></Button>}</div></div>
          : <div className="space-y-4">{choosing && <Field label="Provider"><Select value="" placeholder="Choose a provider" onChange={(v) => set({ connect: v })} options={names([...(providers.data ?? [])].sort((a, b) => Number(b.gateway) - Number(a.gateway)))} /></Field>}
            {target && !target.gateway && <Notice>RouteDock can list {target.name}&apos;s models with this key, but its gateway cannot send requests to {target.name} yet.</Notice>}{target && <AccountForm key={target.id} provider={target} onDone={setResult} />}</div>}
      </Dialog>
    </Page>
  );
}
