"use client";
import type { ApiKeyDto, CreatedKeyDto, SettingsDto } from "@routedock/contracts";
import { Ellipsis, Plus, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { ModelDialog } from "@/components/model-picker";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Badge, CopyButton, Empty, Mono, Notice, Page, Problem, Rows } from "@/components/ui/misc";
import { Confirm, Dialog, Menu, MenuItem, MenuLine } from "@/components/ui/overlay";
import { api, useApi, useChange } from "@/lib/api";
import { ago, cost, day, money, plural } from "@/lib/format";

const REFRESH = ["/api/keys", "/api/harness-connections", "/api/dashboard"];
function KeyForm({ k, onDone }: { k?: ApiKeyDto; onDone: (r: CreatedKeyDto | null) => void }) {
  const [name, setName] = useState(k?.name ?? ""), [models, setModels] = useState<string[]>(k?.allowedModels ?? []), [rate, setRate] = useState(k?.requestsPerMinute?.toString() ?? ""), [budget, setBudget] = useState(k?.monthlyBudgetUsd?.toString() ?? ""), [expires, setExpires] = useState(k?.expiresAt?.slice(0, 10) ?? "");
  const save = useChange(async () => {
    const body = { name, allowedModels: models, requestsPerMinute: rate ? Number(rate) : null, monthlyBudgetUsd: budget ? Number(budget) : null, expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null };
    if (!k) return api<CreatedKeyDto>("POST", "/api/keys", body);
    await api("PATCH", `/api/keys/${k.id}`, body);
    return null;
  }, { refresh: REFRESH, quiet: true, onDone, ...(k ? { done: "Key saved" } : {}) });
  const f = save.error?.fields ?? {};
  return (
    <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(undefined); }}>
      <Field label="Name" help="For example the tool or project that uses it." error={f["name"]}><Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <fieldset><legend className="mb-1.5 font-medium">Allowed models</legend>{models.length ? <ul className="mb-2 space-y-1">{models.map((m) => <li key={m} className="flex items-center justify-between gap-2 rounded border px-2 py-0.5"><Mono>{m}</Mono><Button variant="ghost" size="icon" className="size-7" aria-label={`Remove ${m}`} onClick={() => setModels(models.filter((x) => x !== m))}><X /></Button></li>)}</ul> : <p className="mb-2 text-ink-2">All models of your connected accounts.</p>}
        <ModelDialog title="Allow a model" onPick={(m) => setModels([...new Set([...models, m.gatewayId])])} trigger={(open) => <Button size="sm" onClick={open}><Plus />{models.length ? "Add model" : "Limit to certain models"}</Button>} /></fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Requests per minute" help="Empty means no limit." error={f["requestsPerMinute"]}><Input type="number" min={1} inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        <Field label="Monthly budget in US dollars" help="Empty means no limit." error={f["monthlyBudgetUsd"]}><Input type="number" min={0.01} step="0.01" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} /></Field>
      </div>
      {budget && <Notice>The budget uses estimated costs and is checked before each request. It can be passed slightly, and models without a known price do not count. Set a limit at the provider too.</Notice>}
      <Field label="Expires" help="Empty means never." error={f["expiresAt"]}><Input type="date" min={new Date().toISOString().slice(0, 10)} value={expires} onChange={(e) => setExpires(e.target.value)} className="max-w-48" /></Field>
      {save.error && !Object.keys(f).length && <Problem error={save.error} />}
      <div className="flex justify-end"><Button type="submit" variant="primary" busy={save.isPending}>{k ? "Save changes" : "Create key"}</Button></div>
    </form>
  );
}
function KeyRow({ k }: { k: ApiKeyDto }) {
  const [dialog, setDialog] = useState<"edit" | "revoke" | "delete" | null>(null);
  const revoke = useChange(() => api("PATCH", `/api/keys/${k.id}`, { revoked: true }), { refresh: REFRESH, done: `${k.name} revoked`, onDone: () => setDialog(null) }), remove = useChange(() => api("DELETE", `/api/keys/${k.id}`), { refresh: REFRESH, done: `${k.name} deleted`, onDone: () => setDialog(null) });
  const expired = !!k.expiresAt && Date.parse(k.expiresAt) < Date.now();
  const limits = [k.allowedModels.length ? plural(k.allowedModels.length, "model") : "All models", k.requestsPerMinute ? `${k.requestsPerMinute} requests a minute` : null, k.monthlyBudgetUsd ? `${cost(k.spentThisMonthUsd)} of ${money(k.monthlyBudgetUsd)} this month` : `${cost(k.spentThisMonthUsd)} this month`, k.expiresAt && !expired ? `expires ${day(k.expiresAt)}` : null].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 basis-64"><p className="flex flex-wrap items-center gap-2 font-medium">{k.name}{k.revokedAt ? <Badge tone="bad">Revoked</Badge> : expired ? <Badge tone="warn">Expired</Badge> : null}</p><p className="text-sm text-ink-2"><Mono>{k.prefix}…</Mono> {limits.join(", ")}</p></div>
      <div className="basis-48 text-sm text-ink-2"><p>{k.lastUsedAt ? `Last used ${ago(k.lastUsedAt)}` : "Never used"}</p><p>{k.connection ? <>Used by <Link href="/harnesses" className="text-accent hover:underline">{k.connection.harnessName}</Link></> : `Created ${day(k.createdAt)}`}</p></div>
      <Menu trigger={<Button variant="ghost" size="icon" aria-label={`Actions for ${k.name}`}><Ellipsis /></Button>}>{!k.revokedAt && <><MenuItem onSelect={() => setDialog("edit")}>Edit limits</MenuItem><MenuItem danger onSelect={() => setDialog("revoke")}>Revoke</MenuItem><MenuLine /></>}<MenuItem danger onSelect={() => setDialog("delete")}>Delete</MenuItem></Menu>
      <Dialog open={dialog === "edit"} onOpenChange={(v) => setDialog(v ? "edit" : null)} title={`Edit ${k.name}`}><KeyForm k={k} onDone={() => setDialog(null)} /></Dialog>
      <Confirm open={dialog === "revoke"} onOpenChange={(v) => setDialog(v ? "revoke" : null)} title={`Revoke ${k.name}?`} action="Revoke key" busy={revoke.isPending} onConfirm={() => revoke.mutate(undefined)}><p>Every tool that uses this key stops working at once. This cannot be undone.</p></Confirm>
      <Confirm open={dialog === "delete"} onOpenChange={(v) => setDialog(v ? "delete" : null)} title={`Delete ${k.name}?`} action="Delete key" busy={remove.isPending} onConfirm={() => remove.mutate(undefined)}><p>The key stops working at once and disappears from this list. Its usage totals are kept. This cannot be undone.</p></Confirm>
    </li>
  );
}
export function KeysView() {
  const keys = useApi<ApiKeyDto[]>("/api/keys"), settings = useApi<SettingsDto>("/api/settings");
  const [open, setOpen] = useState(false), [created, setCreated] = useState<CreatedKeyDto | null>(null);
  const url = `${settings.data?.gatewayUrl ?? ""}/v1`;
  return (
    <Page title="API Keys" description="Tools use these keys to reach your models through RouteDock. They are not provider keys." actions={<Button variant="primary" onClick={() => setOpen(true)}><Plus />Create key</Button>}>
      {settings.data && <p className="mb-5 flex flex-wrap items-center gap-x-2 text-ink-2">Base URL <Mono className="text-ink">{url}</Mono><CopyButton iconOnly label="Copy base URL" text={url} /></p>}
      {keys.error ? <Problem error={keys.error} retry={() => void keys.refetch()} /> : !keys.data ? <Rows n={3} h="h-14" /> : !keys.data.length ? <Empty title="No keys yet" action={<><Button asChild variant="primary"><Link href="/connect">Connect harness</Link></Button><Button onClick={() => setOpen(true)}>Create key</Button></>}>Connecting a harness creates a key for it. Create one here for your own scripts.</Empty> : <ul className="rounded-lg border">{keys.data.map((k) => <KeyRow key={k.id} k={k} />)}</ul>}
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setCreated(null); }} title={created ? "Copy your key" : "Create key"}>
        {created ? <div className="space-y-4"><Notice tone="warn">Copy the key now. RouteDock stores only a fingerprint of it and cannot show it again.</Notice><div className="rounded-md border bg-rail p-3"><Mono className="select-all">{created.secret}</Mono></div><div className="flex justify-end gap-2"><Button onClick={() => { setOpen(false); setCreated(null); }}>Done</Button><CopyButton size="md" variant="primary" text={created.secret} label="Copy key" /></div></div> : <KeyForm onDone={setCreated} />}
      </Dialog>
    </Page>
  );
}
