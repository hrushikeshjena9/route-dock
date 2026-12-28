"use client";
import { Check, CircleAlert, Copy, Download, TriangleAlert, Info } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { toast } from "../toast";
import { Button } from "./button";

export function Badge({ children, tone = "plain", className }: { children: ReactNode; tone?: "plain" | "accent" | "ok" | "warn" | "bad"; className?: string }) {
  const tones = { plain: "border-line text-ink-2", accent: "border-transparent bg-accent-soft text-accent", ok: "border-current/35 text-ok", warn: "border-current/35 text-warn", bad: "border-current/35 text-bad" };
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 text-xs font-medium leading-5", tones[tone], className)}>{children}</span>;
}
export function Page({ title, description, actions, children, wide }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("mx-auto w-full px-4 py-6 sm:px-6 lg:px-8", wide ? "max-w-[1500px]" : "max-w-6xl")}>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0"><h1 className="text-2xl font-semibold leading-tight tracking-tight">{title}</h1>{description && <div className="mt-1 max-w-[84ch] text-ink-2">{description}</div>}</div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}
export const Section = ({ title, action, children, className, note }: { title: string; action?: ReactNode; children: ReactNode; className?: string; note?: ReactNode }) => (
  <section className={cn("min-w-0", className)}>
    <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3"><h2 className="font-semibold">{title}</h2>{action}</div>
    {note && <p className="-mt-1.5 mb-3 text-sm text-ink-2">{note}</p>}{children}
  </section>
);
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line px-5 py-8"><p className="font-medium">{title}</p>{children && <div className="mt-1 max-w-[60ch] text-ink-2">{children}</div>}{action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}</div>;
}
export function Problem({ error, retry }: { error: { message: string }; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-bad/40 bg-bad-soft px-4 py-3">
      <CircleAlert aria-hidden className="size-4 shrink-0 text-bad" /><p className="min-w-0 flex-1 break-words">{error.message}</p>{retry && <Button size="sm" onClick={retry}>Try again</Button>}
    </div>
  );
}
export function Notice({ tone = "info", children, action }: { tone?: "info" | "warn" | "bad"; children: ReactNode; action?: ReactNode }) {
  const [Icon, cls, ink] = tone === "info" ? [Info, "bg-rail", "text-ink-2"] : tone === "warn" ? [TriangleAlert, "border-warn/35 bg-warn-soft", "text-warn"] : [CircleAlert, "border-bad/35 bg-bad-soft", "text-bad"];
  return <div className={cn("flex items-start gap-2.5 rounded-md border px-3.5 py-2.5", cls)}><Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", ink)} /><div className="min-w-0 flex-1 break-words">{children}</div>{action}</div>;
}
export const Rows = ({ n = 5, h = "h-10" }: { n?: number; h?: string }) => <div aria-busy="true" aria-label="Loading" role="status" className="space-y-2">{Array.from({ length: n }, (_, i) => <div key={i} className={cn("skeleton", h)} />)}</div>;

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { toast("The browser did not allow copying. Select the text and copy it by hand.", "error"); return false; }
}
export function CopyButton({ text, label = "Copy", size = "sm", variant = "outline", iconOnly }: { text: string; label?: string; size?: "sm" | "md"; variant?: "outline" | "primary" | "ghost"; iconOnly?: boolean }) {
  const [done, setDone] = useState(false);
  const copy = async () => { if (await copyText(text)) { setDone(true); setTimeout(() => setDone(false), 1600); } };
  if (iconOnly) return <Button variant="ghost" size="icon" aria-label={done ? "Copied" : label} onClick={copy}>{done ? <Check className="text-ok" /> : <Copy />}</Button>;
  return <Button size={size} variant={variant} onClick={copy}>{done ? <Check /> : <Copy />}<span aria-live="polite">{done ? "Copied" : label}</span></Button>;
}
export function CodeBlock({ code, title, filename, copyLabel }: { code: string; title?: ReactNode; filename?: string; copyLabel?: string }) {
  const save = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([code], { type: "text/plain" }));
    a.download = filename as string;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="overflow-hidden rounded-md border bg-rail">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b px-3 py-1"><div className="min-w-0 break-all font-mono text-sm text-ink-2">{title}</div>
        <div className="flex gap-1.5">{filename && <Button size="sm" variant="ghost" onClick={save}><Download />Download</Button>}<CopyButton text={code} variant="ghost" {...(copyLabel ? { label: copyLabel } : {})} /></div></div>
      <pre tabIndex={0} className="overflow-x-auto p-3 font-mono text-sm leading-relaxed"><code>{code}</code></pre>
    </div>
  );
}
export const Mono = ({ children, className }: { children: ReactNode; className?: string }) => <code className={cn("break-all font-mono text-[0.93em]", className)}>{children}</code>;
/** Two letters in a neutral square. Logos are used only where a brand allows it, so none are bundled. */
export function Monogram({ name, className }: { name: string; className?: string }) {
  const words = name.replace(/\(.*\)/, "").trim().split(/[\s-]+/);
  return <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded border bg-rail text-xs font-semibold text-ink-2", className)}>{((words[0]?.[0] ?? "") + (words[1]?.[0] ?? words[0]?.[1] ?? "")).toUpperCase()}</span>;
}
