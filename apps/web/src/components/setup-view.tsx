"use client";
import type { CompatibilityResult, GenerateDto, SetupStep } from "@routedock/contracts";
import { CircleCheck, CircleX, Info, TriangleAlert } from "lucide-react";
import { CodeBlock, CopyButton, Mono, Notice } from "./ui/misc";

const LEVEL = { blocked: { icon: CircleX, ink: "text-bad", label: "Blocked" }, warning: { icon: TriangleAlert, ink: "text-warn", label: "Warning" }, info: { icon: Info, ink: "text-ink-2", label: "Note" } };
export function Compatibility({ r }: { r: CompatibilityResult }) {
  const warnings = r.issues.filter((i) => i.level === "warning").length;
  return (
    <div>
      <p className="mb-2 flex items-center gap-2 font-medium">{r.ok ? <CircleCheck aria-hidden className="size-4 text-ok" /> : <CircleX aria-hidden className="size-4 text-bad" />}{r.ok ? (warnings ? "This combination should work, with limits" : "This combination should work") : "This combination does not work"}</p>
      <ul className="divide-y divide-line border-y">{r.issues.map((i, n) => { const l = LEVEL[i.level]; return <li key={n} className="flex gap-2.5 py-2.5"><l.icon role="img" aria-label={l.label} className={`mt-0.5 size-4 shrink-0 ${l.ink}`} /><div><p className="font-medium">{i.title}</p><p className="text-ink-2">{i.detail}</p></div></li>; })}</ul>
    </div>
  );
}
export function Steps({ steps, start = 1 }: { steps: SetupStep[]; start?: number }) {
  return <ol start={start} className="space-y-4">{steps.map((s, i) => <li key={i} className="flex gap-3"><span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full border text-sm text-ink-2">{start + i}</span><div className="min-w-0 flex-1 space-y-2"><p className="font-medium leading-6">{s.title}</p><p className="text-ink-2">{s.body}</p>{s.command && <CodeBlock code={s.command} title="Terminal" />}</div></li>)}</ol>;
}
export function Files({ data }: { data: GenerateDto }) {
  const g = data.setup;
  if (!g) return null;
  return (
    <div className="space-y-4">
      {g.fields.length > 0 && <dl className="rounded-md border">{g.fields.map((f) => <div key={f.label} className="flex flex-wrap items-center gap-x-4 border-b px-3 py-1.5 last:border-b-0"><dt className="w-40 text-ink-2">{f.label}</dt><dd className="min-w-0 flex-1"><Mono>{f.value}</Mono></dd><CopyButton iconOnly label={`Copy ${f.label}`} text={f.value} /></div>)}</dl>}
      {g.files.map((f) => <div key={f.path} className="space-y-2">{f.mode === "merge" && <p className="text-sm text-ink-2">If this file already exists, add these settings to it instead of replacing it.</p>}<CodeBlock code={f.content} title={f.path} {...(f.downloadable ? { filename: f.filename } : {})} />{f.commitWarning && <Notice tone="warn">Do not commit this file. It is meant to hold a secret once you fill it in.</Notice>}</div>)}
      {g.environment.length > 0 && <p className="text-sm text-ink-2">Reads the secret from {g.environment.map((e, i) => <span key={e.name}>{i > 0 && " and "}<Mono>{e.name}</Mono> ({e.purpose.charAt(0).toLowerCase() + e.purpose.slice(1).replace(/\.$/, "")})</span>)}. The configuration never contains the key itself.</p>}
    </div>
  );
}
export const SetupView = ({ data }: { data: GenerateDto }) => <div className="space-y-6"><Compatibility r={data.compatibility} />{data.setup && <><Files data={data} /><Steps steps={data.setup.steps} /></>}</div>;
