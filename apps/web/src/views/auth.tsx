"use client";
import type { SessionDto } from "@routedock/contracts";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Mark } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Notice, Problem } from "@/components/ui/misc";
import { api, useApi, useChange } from "@/lib/api";

const Frame = ({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) => (
  <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10"><p className="mb-8 flex items-center gap-2 text-lg font-semibold"><Mark />RouteDock</p><h1 className="text-xl font-semibold">{title}</h1>{text && <p className="mt-1.5 text-ink-2">{text}</p>}<div className="mt-6">{children}</div></main>
);
/** Only paths of this site, so a link cannot send someone elsewhere after signing in. */
export const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : "/");
const signIn = (email: string, password: string) => api("POST", "/api/auth/sign-in/email", { email, password });

export function SignInView() {
  const params = useSearchParams(), session = useApi<SessionDto>("/api/session"), next = safeNext(params.get("next"));
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const go = useChange(() => signIn(email, password), { quiet: true, onDone: () => window.location.assign(next) });
  useEffect(() => { if (session.data?.user) window.location.replace(next); else if (session.data?.setupRequired) window.location.replace("/setup"); }, [session.data, next]);
  return (
    <Frame title="Sign in"><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); go.mutate(undefined); }}>
      <Field label="Email address"><Input required type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></Field><Field label="Password"><Input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {go.error && <Problem error={go.error} />}{session.error && <Problem error={session.error} />}<Button type="submit" variant="primary" className="w-full" busy={go.isPending || go.isSuccess}>Sign in</Button><p className="text-sm text-ink-2">No account? An administrator of this RouteDock can invite you.</p></form></Frame>
  );
}
export function SetupView() {
  const params = useSearchParams(), session = useApi<SessionDto>("/api/session");
  const [v, set] = useState({ token: params.get("token") ?? "", name: "", email: "", password: "" });
  // The token must not stay in the address bar or the browser history.
  useEffect(() => { if (window.location.search) window.history.replaceState(null, "", "/setup"); }, []);
  const go = useChange(async () => { await api("POST", "/api/setup", v); await signIn(v.email, v.password); }, { quiet: true, onDone: () => window.location.assign("/") });
  const f = go.error?.fields ?? {};
  if (session.data && !session.data.setupRequired && !go.isPending && !go.isSuccess) return <Frame title="Setup is finished"><Notice action={<Button size="sm" onClick={() => window.location.assign("/sign-in")}>Sign in</Button>}>This RouteDock already has an administrator.</Notice></Frame>;
  const input = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value }) });
  return (
    <Frame title="Create the first administrator" text="Everything stays on this server. RouteDock sends no usage data anywhere."><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); go.mutate(undefined); }}>
      <Field label="Setup token" help="Printed in the server's log when it starts. It proves that you run this server." error={f["token"]}><Input required autoComplete="off" className="font-mono" {...input("token")} /></Field>
      <Field label="Name" error={f["name"]}><Input required autoComplete="name" maxLength={100} {...input("name")} /></Field><Field label="Email address" help="Only used to sign in." error={f["email"]}><Input required type="email" autoComplete="username" {...input("email")} /></Field><Field label="Password" help="At least 12 characters." error={f["password"]}><Input required minLength={12} type="password" autoComplete="new-password" {...input("password")} /></Field>
      {go.error && !Object.keys(f).length && <Problem error={go.error} />}<Button type="submit" variant="primary" className="w-full" busy={go.isPending || go.isSuccess}>Create administrator</Button></form></Frame>
  );
}
export function InviteView() {
  const params = useSearchParams();
  const [token] = useState(params.get("token") ?? ""), [name, setName] = useState(""), [password, setPassword] = useState("");
  useEffect(() => { if (window.location.search) window.history.replaceState(null, "", "/invite"); }, []);
  const go = useChange(async () => { const r = await api<{ email: string }>("POST", "/api/invites/accept", { token, name, password }); await signIn(r.email, password); }, { quiet: true, onDone: () => window.location.assign("/") });
  if (!token) return <Frame title="Invitation"><Notice tone="warn">Open the complete link that you received. Part of it is missing.</Notice></Frame>;
  return (
    <Frame title="Join this RouteDock"><form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); go.mutate(undefined); }}><Field label="Name" error={go.error?.fields["name"]}><Input required autoFocus autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Password" help="At least 12 characters." error={go.error?.fields["password"]}><Input required minLength={12} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>{go.error && !Object.keys(go.error.fields).length && <Problem error={go.error} />}<Button type="submit" variant="primary" className="w-full" busy={go.isPending || go.isSuccess}>Create account</Button></form></Frame>
  );
}
