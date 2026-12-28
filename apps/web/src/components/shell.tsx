"use client";
import type { HarnessDto, ModelListDto, SessionDto } from "@routedock/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { Command } from "cmdk";
import { BookOpen, Cable, Cpu, KeyRound, LayoutDashboard, LogOut, Menu as MenuIcon, Monitor, Moon, Plug, Scale, Search, Settings, Sun, SquareTerminal, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Dialog as D } from "radix-ui";
import { createContext, Suspense, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { DOCS } from "@/content/docs";
import { api, useApi } from "@/lib/api";
import { useCompare } from "@/lib/store";
import { setTheme, useDebounced } from "@/lib/hooks";

import { Button } from "./ui/button";
import { Menu, MenuItem, MenuLine, Sheet } from "./ui/overlay";
import { Problem, Rows } from "./ui/misc";

export const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard }, { href: "/models", label: "Models", icon: Cpu }, { href: "/compare", label: "Compare", icon: Scale }, { href: "/providers", label: "Providers", icon: Plug },
  { href: "/harnesses", label: "Harness Hub", icon: Cable }, { href: "/playground", label: "Playground", icon: SquareTerminal }, { href: "/keys", label: "API Keys", icon: KeyRound }, { href: "/docs", label: "Documentation", icon: BookOpen }, { href: "/settings", label: "Settings", icon: Settings },
];
type User = NonNullable<SessionDto["user"]>;
const UserContext = createContext<User | null>(null);
export const useUser = () => useContext(UserContext) as User;

export const Mark = () => <svg aria-hidden viewBox="0 0 24 24" className="size-5 text-accent" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M5 6v5a7 7 0 0 0 14 0V6" /><path d="M12 7.5V21" /><circle cx="12" cy="5" r="1.8" fill="currentColor" stroke="none" /></svg>;

function Nav({ onPick }: { onPick?: () => void }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`) || (href === "/harnesses" && path === "/connect"));
  return (
    <nav aria-label="Main"><ul className="space-y-0.5">
      {NAV.map((n) => (
        <li key={n.href}><Link href={n.href} {...(onPick ? { onClick: onPick } : {})} aria-current={active(n.href) ? "page" : undefined}
          className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-ink-2 hover:bg-hover hover:text-ink aria-[current=page]:bg-hover aria-[current=page]:font-medium aria-[current=page]:text-ink max-lg:h-10"><n.icon aria-hidden className="size-4" />{n.label}</Link></li>
      ))}
    </ul></nav>
  );
}

function CommandMenu({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const search = useDebounced(q.trim(), 150);
  const models = useApi<ModelListDto>(open && search.length > 1 ? `/api/models?limit=6&q=${encodeURIComponent(search)}` : null, { keep: true });
  const harnesses = useApi<HarnessDto[]>(open ? "/api/harnesses" : null);
  const go = (href: string) => { setOpen(false); setQ(""); router.push(href); };
  const match = (text: string) => !search || text.toLowerCase().includes(search.toLowerCase());
  const item = "flex cursor-default select-none items-center gap-2.5 rounded px-2.5 py-2 data-[selected=true]:bg-hover [&_svg]:size-4 [&_svg]:text-ink-2";
  const group = "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-sm [&_[cmdk-group-heading]]:text-ink-2";
  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <D.Content aria-describedby={undefined} className="pop fixed inset-x-3 top-[12vh] z-50 mx-auto max-w-xl overflow-hidden rounded-lg border bg-raised shadow-xl shadow-black/20">
          <D.Title className="sr-only">Go to a page, model or harness</D.Title>
          <Command shouldFilter={false} label="Go to">
            <div className="flex items-center gap-2.5 border-b px-3.5"><Search aria-hidden className="size-4 text-ink-2" /><Command.Input value={q} onValueChange={setQ} placeholder="Find a page, model or harness" className="h-12 flex-1 bg-transparent text-lg outline-none" /></div>
            <Command.List className="max-h-[55vh] overflow-y-auto p-1.5">
              <Command.Empty className="px-3 py-6 text-ink-2">{models.isFetching ? "Searching…" : "Nothing matches."}</Command.Empty>
              {NAV.some((n) => match(n.label)) && <Command.Group heading="Pages" className={group}>{NAV.filter((n) => match(n.label)).map((n) => <Command.Item key={n.href} value={n.href} onSelect={() => go(n.href)} className={item}><n.icon aria-hidden />{n.label}</Command.Item>)}</Command.Group>}
              {search.length > 1 && !!models.data?.items.length && <Command.Group heading="Models" className={group}>{models.data.items.map((m) => <Command.Item key={m.id} value={m.id} onSelect={() => go(`/models/${m.id}`)} className={item}><Cpu aria-hidden /><span className="truncate">{m.name}</span><span className="ml-auto shrink-0 text-sm text-ink-2">{m.provider.name}</span></Command.Item>)}</Command.Group>}
              {search && harnesses.data?.some((h) => match(h.name)) && <Command.Group heading="Harnesses" className={group}>{harnesses.data.filter((h) => match([h.name, ...h.formerNames].join(" "))).map((h) => <Command.Item key={h.id} value={`h-${h.id}`} onSelect={() => go(`/harnesses/${h.id}`)} className={item}><Cable aria-hidden />{h.name}</Command.Item>)}</Command.Group>}
              {search && DOCS.some((d) => match(d.title)) && <Command.Group heading="Documentation" className={group}>{DOCS.filter((d) => match(d.title)).map((d) => <Command.Item key={d.slug} value={`d-${d.slug}`} onSelect={() => go(`/docs/${d.slug}`)} className={item}><BookOpen aria-hidden />{d.title}</Command.Item>)}</Command.Group>}
            </Command.List>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function CompareTray() {
  const { items, toggle, clear } = useCompare();
  const path = usePathname();
  if (!items.length || path === "/compare" || path === "/connect" || path === "/playground") return null;
  return (
    <section aria-label="Models to compare" className="pop sticky bottom-3 z-30 mx-3 mb-3 flex flex-wrap items-center gap-2 self-center rounded-lg border bg-raised px-3 py-2 shadow-lg shadow-black/10">
      <ul className="flex flex-wrap gap-1.5">{items.map((m) => <li key={m.id} className="flex items-center gap-1 rounded border bg-bg pl-2 text-sm"><span className="max-w-40 truncate">{m.name}</span><button className="grid size-6 place-items-center text-ink-2 hover:text-ink" aria-label={`Remove ${m.name} from comparison`} onClick={() => toggle(m)}><X className="size-3.5" /></button></li>)}</ul>
      <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>
      {items.length > 1 ? <Button asChild size="sm" variant="primary"><Link href={`/compare?ids=${items.map((m) => m.id).join(",")}`}>Compare {items.length} models</Link></Button> : <span className="text-sm text-ink-2">Choose one more to compare</span>}
    </section>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const session = useApi<SessionDto>("/api/session");
  const router = useRouter(), path = usePathname(), params = useSearchParams(), client = useQueryClient();
  const [menu, setMenu] = useState(false), [command, setCommand] = useState(false);
  const user = session.data?.user ?? null;
  useEffect(() => {
    if (!session.data || user) return;
    const here = `${path}${params.size ? `?${params}` : ""}`;
    router.replace(session.data.setupRequired ? "/setup" : `/sign-in${here === "/" ? "" : `?next=${encodeURIComponent(here)}`}`);
  }, [session.data, user, router, path, params]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setCommand((v) => !v); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const signOut = async () => { await api("POST", "/api/auth/sign-out", {}).catch(() => undefined); client.clear(); window.location.assign("/sign-in"); };
  const brand = <Link href="/" className="flex items-center gap-2 rounded text-lg font-semibold tracking-tight"><Mark />RouteDock</Link>;
  if (!user) return <main className="mx-auto max-w-6xl p-8">{session.error ? <Problem error={session.error} retry={() => void session.refetch()} /> : <Rows n={4} />}</main>;
  return (
    <UserContext value={user}>
      <a href="#main" className="sr-only z-50 rounded bg-accent px-3 py-2 text-on-accent focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
      <div className="flex min-h-dvh max-lg:flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b bg-bg px-2 lg:hidden">
          <Button variant="ghost" size="icon" aria-label="Open menu" onClick={() => setMenu(true)}><MenuIcon /></Button>{brand}
          <Button variant="ghost" size="icon" aria-label="Search" className="ml-auto" onClick={() => setCommand(true)}><Search /></Button>
        </header>
        <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r bg-rail p-3 lg:flex">
          <div className="mb-4 px-2 pt-1.5">{brand}</div>
          <button onClick={() => setCommand(true)} className="mb-3 flex h-8 items-center gap-2 rounded-md border border-line bg-bg px-2.5 text-sm text-ink-2 hover:text-ink"><Search aria-hidden className="size-3.5" />Go to<kbd className="ml-auto font-sans text-xs"><span aria-label="Command or Control and K">⌘K</span></kbd></button>
          <Nav />
          <div className="mt-auto"><Account user={user} signOut={signOut} /></div>
        </aside>
        <Sheet open={menu} onOpenChange={setMenu} title="Menu"><Nav onPick={() => setMenu(false)} /><div className="mt-6 border-t pt-3"><Account user={user} signOut={signOut} /></div></Sheet>
        <div className="flex min-w-0 flex-1 flex-col"><main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">{children}</main><CompareTray /></div>
      </div>
      <CommandMenu open={command} setOpen={setCommand} />
    </UserContext>
  );
}
function Account({ user, signOut }: { user: User; signOut: () => void }) {
  return (
    <Menu align="start" trigger={<button className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-hover"><span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft font-medium text-accent">{user.name.slice(0, 1).toUpperCase()}</span><span className="min-w-0"><span className="block truncate font-medium leading-tight">{user.name}</span><span className="block truncate text-sm leading-tight text-ink-2">{user.email}</span></span></button>}>
      <MenuItem onSelect={() => setTheme("system")}><Monitor aria-hidden />System theme</MenuItem><MenuItem onSelect={() => setTheme("light")}><Sun aria-hidden />Light theme</MenuItem><MenuItem onSelect={() => setTheme("dark")}><Moon aria-hidden />Dark theme</MenuItem>
      <MenuLine /><MenuItem asChild><Link href="/settings"><Settings aria-hidden />Settings</Link></MenuItem><MenuItem onSelect={signOut}><LogOut aria-hidden />Sign out</MenuItem>
    </Menu>
  );
}
export const Shell = ({ children }: { children: ReactNode }) => <Suspense>{<ShellInner>{children}</ShellInner>}</Suspense>;
