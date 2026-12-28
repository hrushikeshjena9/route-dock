"use client";
import type { ReviewDto, SettingsDto, SyncRunDto } from "@routedock/contracts";
import { useState } from "react";
import type { FormEvent } from "react";
import { useUser } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Field, Input, Segmented, Select } from "@/components/ui/form";
import { Badge, CopyButton, Empty, Mono, Notice, Page, Problem, Rows, Section } from "@/components/ui/misc";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { api, useApi, useChange, useRefresh } from "@/lib/api";
import { ago, count, day, SOURCE_LABELS } from "@/lib/format";
import type { Theme } from "@/lib/hooks";
import { readTheme, setTheme, useUrl } from "@/lib/hooks";

function Profile() {
  const user = useUser();
  const [name, setName] = useState(user.name), [current, setCurrent] = useState(""), [next, setNext] = useState("");
  const [theme, set] = useState<Theme>(() => (typeof document === "undefined" ? "system" : readTheme()));
  const save = useChange(() => api("POST", "/api/auth/update-user", { name }), { refresh: ["/api/session"], done: "Name saved" });
  const password = useChange(() => api("POST", "/api/auth/change-password", { currentPassword: current, newPassword: next, revokeOtherSessions: true }), { done: "Password changed. Other devices were signed out.", quiet: true, onDone: () => { setCurrent(""); setNext(""); } });
  const others = useChange(() => api("POST", "/api/auth/revoke-other-sessions", {}), { done: "Other devices were signed out" });
  return (
    <div className="max-w-xl space-y-10">
      <Section title="Appearance"><Segmented label="Theme" value={theme} onChange={(v) => { setTheme(v); set(v); }} options={[{ value: "system", label: "Follow system" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></Section>
      <Section title="Profile"><form className="flex items-end gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(undefined); }}><Field label="Name" className="flex-1"><Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field><Button type="submit" busy={save.isPending} disabled={name.trim() === user.name}>Save name</Button></form><p className="mt-2 text-sm text-ink-2">Signed in as {user.email}</p></Section>
      <Section title="Password"><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); password.mutate(undefined); }}>
        <Field label="Current password"><Input required type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field><Field label="New password" help="At least 12 characters."><Input required minLength={12} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        {password.error && <Problem error={password.error} />}<div className="flex flex-wrap gap-2"><Button type="submit" busy={password.isPending}>Change password</Button><Button variant="ghost" busy={others.isPending} onClick={() => others.mutate(undefined)}>Sign out other devices</Button></div></form></Section>
    </div>
  );
}
function InstanceForm({ s }: { s: SettingsDto }) {
  const [v, set] = useState({ healthCheckMinutes: String(s.healthCheckMinutes), catalogSyncHours: String(s.catalogSyncHours), retentionDays: String(s.retentionDays) });
  const save = useChange(() => api("PATCH", "/api/settings", Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)]))), { refresh: ["/api/settings"], done: "Settings saved", quiet: true });
  const f = save.error?.fields ?? {};
  const field = (k: keyof typeof v, label: string, help: string, min: number, max: number) => <Field label={label} help={help} error={f[k]}><Input required type="number" min={min} max={max} value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} className="max-w-32" /></Field>;
  return (
    <form className="max-w-xl space-y-5" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(undefined); }}>
      {field("healthCheckMinutes", "Minutes between provider checks", "Checks use public status pages and model lists, so they cost nothing. A status older than two intervals is shown as unknown.", 5, 1440)}
      {field("catalogSyncHours", "Hours between catalog updates", "How often RouteDock reads the public model lists.", 1, 168)}{field("retentionDays", "Days to keep request records", "Records hold the time, model, token counts and status, never prompts or answers. Daily totals are kept.", 1, 365)}
      {save.error && !Object.keys(f).length && <Problem error={save.error} />}<Button type="submit" variant="primary" busy={save.isPending}>Save settings</Button>
      <dl className="border-t pt-4 [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&>div]:py-1"><div><dt className="text-ink-2">Web address</dt><dd><Mono>{s.publicUrl}</Mono></dd></div><div><dt className="text-ink-2">Gateway address</dt><dd><Mono>{s.gatewayUrl}</Mono></dd></div><div><dt className="text-ink-2">Reasoning cache</dt><dd>{s.reasoningCache ? "On, encrypted, 24 hours" : "Off"}</dd></div><div><dt className="text-ink-2">Version</dt><dd>{s.version}</dd></div></dl>
      <p className="text-sm text-ink-2">These come from the server&apos;s environment and change only there.</p>
    </form>
  );
}
function Instance() { const s = useApi<SettingsDto>("/api/settings"); return s.error ? <Problem error={s.error} /> : !s.data ? <Rows n={3} /> : <InstanceForm s={s.data} />; }

interface People { users: { id: string; name: string; email: string; role: string; createdAt: string }[]; invites: { id: string; email: string; role: string; expiresAt: string }[] }
function People() {
  const me = useUser(), q = useApi<People>("/api/admin/users");
  const [email, setEmail] = useState(""), [role, setRole] = useState("user"), [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null), [gone, setGone] = useState<People["users"][number] | null>(null);
  const invite = useChange(() => api<{ url: string; expiresAt: string }>("POST", "/api/admin/invites", { email, role }), { refresh: ["/api/admin/users"], quiet: true, onDone: (r) => { setLink(r); setEmail(""); } });
  const remove = useChange((id: string) => api("DELETE", `/api/admin/users/${id}`), { refresh: ["/api/admin/users"], done: "User deleted", onDone: () => setGone(null) });
  return (
    <div className="max-w-3xl space-y-10">
      <Section title="Users">{q.error ? <Problem error={q.error} /> : !q.data ? <Rows n={2} /> : <ul className="rounded-lg border">{q.data.users.map((u) => <li key={u.id} className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0"><div className="min-w-0 flex-1"><p className="flex items-center gap-2 font-medium">{u.name}{u.role === "admin" && <Badge>Administrator</Badge>}</p><p className="truncate text-sm text-ink-2">{u.email}, since {day(u.createdAt)}</p></div>{u.id !== me.id && <Button size="sm" onClick={() => setGone(u)}>Delete</Button>}</li>)}{q.data.invites.map((i) => <li key={i.id} className="flex items-center gap-3 border-b px-4 py-2.5 text-ink-2 last:border-b-0"><span className="min-w-0 flex-1 truncate">{i.email}</span><Badge>Invited until {day(i.expiresAt)}</Badge></li>)}</ul>}</Section>
      <Section title="Invite someone" note="RouteDock sends no email. It creates a link that you pass on yourself. Each person has their own accounts, keys and usage.">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); setLink(null); invite.mutate(undefined); }}><Field label="Email address" className="flex-1 basis-56" error={invite.error?.fields["email"]}><Input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field><Field label="Role"><Select value={role} onChange={setRole} options={[{ value: "user", label: "User" }, { value: "admin", label: "Administrator" }]} className="w-40" /></Field><Button type="submit" variant="primary" busy={invite.isPending}>Create link</Button></form>
        {invite.error && !invite.error.fields["email"] && <div className="mt-3"><Problem error={invite.error} /></div>}
        {link && <div className="mt-4 space-y-2 rounded-md border bg-rail p-3"><p>This link works once and until {day(link.expiresAt)}. It is shown only now.</p><div className="flex items-center gap-2"><Mono className="min-w-0 flex-1">{link.url}</Mono><CopyButton text={link.url} label="Copy link" /></div></div>}
      </Section>
      <Confirm open={!!gone} onOpenChange={(v) => { if (!v) setGone(null); }} title={`Delete ${gone?.name}?`} action="Delete user" busy={remove.isPending} onConfirm={() => gone && remove.mutate(gone.id)}><p>This also deletes their provider accounts, keys, connections and usage. It cannot be undone.</p></Confirm>
    </div>
  );
}
const FIELD: Record<string, string> = { "price.input": "Input price", "price.output": "Output price", contextWindow: "Context window", maxOutputTokens: "Maximum output", catalog: "Model list" };
function Review({ r }: { r: ReviewDto }) {
  const [open, setOpen] = useState(false), [value, setValue] = useState(r.currentValue ?? ""), [source, setSource] = useState("https://");
  const act = useChange((body: object) => api("POST", `/api/admin/reviews/${r.id}/resolve`, body), { refresh: ["/api/admin/reviews", "/api/models"], done: "Decision saved", onDone: () => setOpen(false) });
  return (
    <li className="flex flex-wrap items-start gap-x-6 gap-y-3 border-b px-4 py-3.5 last:border-b-0">
      <div className="min-w-0 flex-1 basis-72"><p className="font-medium">{r.model ? `${r.model.name} (${r.model.provider})` : r.provider}: {FIELD[r.field] ?? r.field}</p>{r.model && <p>Now <Mono>{r.currentValue ?? "unknown"}</Mono>, proposed <Mono>{r.proposedValue ?? "none"}</Mono></p>}<p className="text-sm text-ink-2">{r.reason} Source: {SOURCE_LABELS[r.source as keyof typeof SOURCE_LABELS] ?? r.source}. {ago(r.createdAt)}.</p></div>
      <div className="flex gap-1.5"><Button size="sm" variant="primary" busy={act.isPending} onClick={() => act.mutate({ action: "accept" })}>Accept</Button><Button size="sm" onClick={() => act.mutate({ action: "reject" })}>Reject</Button>{r.model && <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Enter value</Button>}</div>
      <Dialog open={open} onOpenChange={setOpen} title={`${FIELD[r.field] ?? r.field} of ${r.model?.name}`} description="Your value stays until you change it. Later catalog updates do not replace it."><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); act.mutate({ action: "override", value, sourceUrl: source }); }}><Field label={r.field.startsWith("price") ? "US dollars per 1M tokens" : "Tokens"}><Input required inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field><Field label="Source" help="The page that confirms this value. It is shown next to it."><Input required type="url" pattern="https://.+" value={source} onChange={(e) => setSource(e.target.value)} /></Field><div className="flex justify-end"><Button type="submit" variant="primary" busy={act.isPending}>Save value</Button></div></form></Dialog>
    </li>
  );
}
const RUN = { ok: "Completed", failed: "Failed", held: "Waiting for review", running: "Running" };
function Catalog() {
  const reviews = useApi<ReviewDto[]>("/api/admin/reviews"), runs = useApi<SyncRunDto[]>("/api/admin/sync", { refetchInterval: 4000 }), refresh = useRefresh();
  const sync = useChange(() => api("POST", "/api/admin/sync"), { refresh: ["/api/admin/sync"], done: "Catalog update started" });
  return (
    <div className="space-y-10">
      <Section title="Changes to review" note="RouteDock holds changes that look wrong, such as a price that moves by more than half, until an administrator decides.">{reviews.error ? <Problem error={reviews.error} /> : !reviews.data ? <Rows n={2} /> : !reviews.data.length ? <Empty title="Nothing to review" /> : <ul className="rounded-lg border">{reviews.data.map((r) => <Review key={r.id} r={r} />)}</ul>}</Section>
      <Section title="Recent updates" action={<Button size="sm" busy={sync.isPending} onClick={() => sync.mutate(undefined, { onSuccess: () => void refresh("/api/admin") })}>Update now</Button>}>
        {runs.error ? <Problem error={runs.error} /> : !runs.data ? <Rows n={3} /> : !runs.data.length ? <Empty title="No update yet">The first one starts by itself after RouteDock starts.</Empty> : <div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-sm text-ink-2 [&>th]:pb-1.5 [&>th]:pr-4 [&>th]:font-medium"><th>Source</th><th>Started</th><th>Result</th><th className="text-right">Found</th><th className="text-right">New</th><th className="text-right">Changed</th><th className="text-right">To review</th></tr></thead><tbody>{runs.data.map((r) => <tr key={r.id} className="border-t [&>td]:py-2 [&>td]:pr-4"><td>{r.source}</td><td className="whitespace-nowrap text-ink-2">{ago(r.startedAt)}</td><td><Badge tone={r.status === "ok" ? "ok" : r.status === "failed" ? "bad" : "warn"}>{RUN[r.status]}</Badge>{r.error && <span className="ml-2 text-sm text-ink-2">{r.error}</span>}</td><td className="text-right">{count(r.discovered)}</td><td className="text-right">{count(r.created)}</td><td className="text-right">{count(r.updated)}</td><td className="text-right">{count(r.queued)}</td></tr>)}</tbody></table></div>}
      </Section>
    </div>
  );
}
export function SettingsView() {
  const user = useUser(), { get, set } = useUrl();
  const tabs = [{ value: "you", label: "You" }, ...(user.role === "admin" ? [{ value: "instance", label: "Instance" }, { value: "people", label: "Users" }, { value: "catalog", label: "Catalog review" }] : [])];
  const tab = tabs.find((t) => t.value === get("tab"))?.value ?? "you";
  return (
    <Page title="Settings">
      {tabs.length > 1 && <div role="tablist" aria-label="Settings" className="mb-7 flex gap-5 overflow-x-auto border-b" onKeyDown={(e) => { const i = tabs.findIndex((t) => t.value === tab), n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -1; const to = tabs[n]; if (to) { set({ tab: to.value }); document.getElementById(`tab-${to.value}`)?.focus(); } }}>{tabs.map((t) => <button key={t.value} id={`tab-${t.value}`} role="tab" aria-selected={tab === t.value} aria-controls="settings-panel" tabIndex={tab === t.value ? 0 : -1} onClick={() => set({ tab: t.value === "you" ? null : t.value })} className="-mb-px whitespace-nowrap border-b-2 border-transparent pb-2 text-ink-2 hover:text-ink aria-selected:border-accent aria-selected:font-medium aria-selected:text-ink">{t.label}</button>)}</div>}
      <div {...(tabs.length > 1 ? { id: "settings-panel", role: "tabpanel", "aria-labelledby": `tab-${tab}` } : {})}>{tab === "you" ? <><Profile />{user.role !== "admin" && <div className="mt-10 max-w-xl"><Notice>An administrator manages check intervals, retention and users.</Notice></div>}</> : tab === "instance" ? <Instance /> : tab === "people" ? <People /> : <Catalog />}</div>
    </Page>
  );
}
