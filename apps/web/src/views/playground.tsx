"use client";
import type { AccountDto, ModelDetailDto } from "@routedock/contracts";
import { Plus, Send, Settings2, Square, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Markdown } from "@/components/markdown";
import { ModelDialog } from "@/components/model-picker";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Switch, Textarea } from "@/components/ui/form";
import { CopyButton, Empty, Notice, Page, Problem, Rows } from "@/components/ui/misc";
import { Popover } from "@/components/ui/overlay";
import { useApi, useRefresh } from "@/lib/api";
import type { RunState, Turn } from "@/lib/chat";
import { newRun, runModel } from "@/lib/chat";
import { count, idsIn, money, ms } from "@/lib/format";
import { useUrl } from "@/lib/hooks";
import { cn } from "@/lib/utils";

interface Exchange { prompt: string; runs: Record<string, RunState> }
const WARNINGS: Record<string, string> = { reasoning_state_missing: "Earlier reasoning could not be sent back to the model.", max_tokens_clamped: "The output limit was lowered to the model's maximum.", model_not_in_catalog: "This model is not in the catalog, so limits and cost are unknown." };

function Answer({ r, raw }: { r: RunState; raw: boolean }) {
  const busy = r.phase === "waiting" || r.phase === "streaming";
  return (
    <div className="space-y-3">
      {r.reasoning && <details className="rounded-md border px-3 py-2"><summary className="text-sm text-ink-2">Reasoning</summary><p className="mt-2 whitespace-pre-wrap break-words text-sm text-ink-2">{r.reasoning}</p></details>}
      {r.text ? raw ? <pre className="whitespace-pre-wrap break-words font-mono text-sm">{r.text}</pre> : <Markdown>{r.text}</Markdown> : busy ? <p className="flex items-center gap-2 text-ink-2"><span className="skeleton size-2 rounded-full!" />{r.reasoning ? "Reasoning" : "Waiting for the first token"}</p> : r.phase === "done" ? <p className="text-ink-2">The model returned no text.</p> : null}
      {r.phase === "error" && <Problem error={{ message: r.error ?? "Unknown error" }} />}{r.phase === "stopped" && <p className="text-sm text-ink-2">Stopped. The provider may still charge for what it generated.</p>}
      {(r.dropped.length > 0 || r.warnings.length > 0) && <p className="text-sm text-warn">{r.dropped.length > 0 && `Not supported by this model and left out: ${r.dropped.join(", ")}. `}{r.warnings.map((w) => WARNINGS[w] ?? w).join(" ")}</p>}
      {!busy && <div className="flex items-end justify-between gap-2 border-t pt-2"><dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
        {([["First token", ms(r.firstTokenMs)], ["Total", ms(r.latencyMs)], ["Input", r.inputTokens === null ? "Unknown" : count(r.inputTokens)], ["Output", r.outputTokens === null ? "Unknown" : count(r.outputTokens)], ["Est. cost", r.costUsd === null ? "Unknown" : money(r.costUsd)]] as const).map(([k, v]) => <div key={k} className="flex gap-1.5"><dt className="text-ink-2">{k}</dt><dd>{v}</dd></div>)}
      </dl>{r.text && <CopyButton iconOnly label="Copy answer" text={r.text} />}</div>}
    </div>
  );
}

export function PlaygroundView() {
  const { get, set } = useUrl(), refresh = useRefresh();
  const inUrl = get("models"), ids = idsIn(inUrl).slice(0, 4);
  // The address changes at once, and this page follows a moment later. What was just picked is only in the address until then.
  const picked = () => new URLSearchParams(window.location.search).get("models") ?? "";
  const models = useApi<ModelDetailDto[]>(ids.length ? `/api/compare?ids=${ids.join(",")}` : null, { keep: true }), accounts = useApi<AccountDto[]>("/api/provider-accounts");
  const [chosen, setChosen] = useState<Record<string, string>>({}), [history, setHistory] = useState<Exchange[]>([]), [prompt, setPrompt] = useState(""), [raw, setRaw] = useState(false);
  const [system, setSystem] = useState(""), [temperature, setTemperature] = useState(""), [maxTokens, setMaxTokens] = useState(""), [effort, setEffort] = useState("default");
  const control = useRef<AbortController | null>(null), end = useRef<HTMLDivElement>(null);
  const list = ids.length ? (models.data?.filter((m) => ids.includes(m.id)) ?? []) : [];
  const last = history.at(-1), busy = !!last && Object.values(last.runs).some((r) => r.phase === "waiting" || r.phase === "streaming");
  useEffect(() => () => control.current?.abort(), []);
  const missing = list.filter((m) => accounts.data && !accounts.data.some((a) => a.provider.id === m.provider.id)), unsupported = list.filter((m) => !m.provider.gateway);
  const usable = list.filter((m) => !missing.includes(m) && !unsupported.includes(m));

  const pending = models.isPlaceholderData || (!accounts.data && !accounts.error);
  const [queued, setQueued] = useState(false);
  useEffect(() => { if (queued && !pending && picked() === inUrl) { setQueued(false); void send(); } }, [queued, pending, inUrl]);

  const send = async () => {
    const text = prompt.trim();
    // A model that was just added is still loading. Sending now would leave it out without a word.
    if (text && (pending || picked() !== inUrl)) { setQueued(true); return; }
    if (!text || busy || !usable.length) return;
    const c = new AbortController(), index = history.length;
    control.current = c;
    setPrompt("");
    setHistory((h) => [...h, { prompt: text, runs: Object.fromEntries(usable.map((m) => [m.id, newRun()])) }]);
    setTimeout(() => end.current?.scrollIntoView({ block: "end", behavior: "smooth" }), 50);
    await Promise.all(usable.map((m) => {
      // Each model continues its own conversation. Failed turns are left out, so they do not break the next one.
      const turns: Turn[] = history.flatMap((x) => { const r = x.runs[m.id]; return r?.phase === "done" && r.text ? [{ role: "user" as const, content: x.prompt }, { role: "assistant" as const, content: r.text, ...(r.providerState ? { provider_state: r.providerState } : {}) }] : []; });
      return runModel({
        modelId: m.id, ...(chosen[m.id] && chosen[m.id] !== "default" ? { providerAccountId: chosen[m.id] } : {}), messages: [...turns, { role: "user", content: text }],
        ...(system.trim() ? { system } : {}), ...(temperature !== "" ? { temperature: Number(temperature) } : {}), ...(maxTokens ? { maxTokens: Number(maxTokens) } : {}), ...(effort !== "default" ? { reasoningEffort: effort } : {}),
      }, c.signal, (r) => setHistory((h) => h.map((x, i) => (i === index ? { ...x, runs: { ...x.runs, [m.id]: r } } : x))));
    }));
    void refresh("/api/dashboard", "/api/usage", "/api/requests");
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } };
  const add = (label: string, variant: "primary" | "outline") => <ModelDialog title="Add a model" selected={ids} extra="&outputModality=text&includeUnknown=true" onPick={(m) => set({ models: [...idsIn(picked()).slice(0, 3), m.id].join(",") })} trigger={(open) => <Button variant={variant} onClick={open} disabled={ids.length >= 4 || busy}><Plus />{label}</Button>} />;
  const cols = cn("grid gap-x-6 gap-y-8", list.length === 2 && "md:grid-cols-2", list.length === 3 && "md:grid-cols-2 xl:grid-cols-3", list.length === 4 && "md:grid-cols-2 2xl:grid-cols-4");
  const settingsOn = [system, temperature, maxTokens, effort === "default" ? "" : effort].filter(Boolean).length;

  return (
    <Page wide title="Playground" description="Send one prompt to up to four models and compare the answers. Conversations stay in this tab and are not saved." actions={<>
      {history.length > 0 && <Button disabled={busy} onClick={() => setHistory([])}><Trash2 />Clear</Button>}
      <Popover align="end" trigger={<Button><Settings2 />Options{settingsOn > 0 && ` (${settingsOn})`}</Button>}><div className="space-y-3.5">
        <Field label="System prompt"><Textarea value={system} onChange={(e) => setSystem(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Temperature"><Input type="number" min={0} max={2} step={0.1} placeholder="Default" value={temperature} onChange={(e) => setTemperature(e.target.value)} /></Field><Field label="Max. output tokens"><Input type="number" min={1} placeholder="Default" value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} /></Field></div>
        <Field label="Reasoning effort" help="Models that do not support an option ignore it, and the answer says so."><Select value={effort} onChange={setEffort} options={["default", "low", "medium", "high"].map((v) => ({ value: v, label: v === "default" ? "Model default" : v[0]?.toUpperCase() + v.slice(1) }))} /></Field>
        <label className="flex items-center justify-between gap-3">Show answers as plain text<Switch checked={raw} onCheckedChange={setRaw} /></label></div></Popover>
      {ids.length > 0 && add("Add model", "outline")}</>}>
      {models.error ? <Problem error={models.error} retry={() => void models.refetch()} /> : !ids.length ? <Empty title="Choose a model to test" action={add("Add model", "primary")}>Requests go to your own provider accounts, and the providers charge you for them.</Empty> : !models.data ? <Rows n={3} /> : (
        <div className="flex min-h-[calc(100dvh-9.5rem)] flex-col">
          <div className={cn(cols, "mb-5")}>{list.map((m) => { const mine = accounts.data?.filter((a) => a.provider.id === m.provider.id) ?? []; return (
            <div key={m.id} className="min-w-0 rounded-lg border px-3 py-2.5"><div className="flex items-center gap-2"><Link href={`/models/${m.id}`} className="min-w-0 flex-1 truncate font-medium hover:text-accent">{m.name}</Link><Button size="icon" variant="ghost" disabled={busy} aria-label={`Remove ${m.name}`} onClick={() => set({ models: ids.filter((x) => x !== m.id).join(",") })}><X /></Button></div>
              {!m.provider.gateway ? <p className="text-sm text-warn">The gateway does not support {m.provider.name} yet.</p> : accounts.data && !mine.length ? <p className="text-sm text-warn"><Link href={`/providers?connect=${m.provider.id}`} className="underline underline-offset-2">Connect {m.provider.name}</Link> to use this model.</p>
                : mine.length > 1 ? <Select aria-label={`Account for ${m.name}`} className="h-8" value={chosen[m.id] ?? "default"} onChange={(v) => setChosen({ ...chosen, [m.id]: v })} options={[{ value: "default", label: "Default account" }, ...mine.map((a) => ({ value: a.id, label: a.label }))]} /> : <p className="text-sm text-ink-2">{m.provider.name}{mine[0] && `, ${mine[0].label}`}</p>}</div>
          ); })}</div>
          <div className="flex-1 space-y-8" aria-live="polite" aria-busy={busy}>
            {!history.length && usable.length > 0 && <Notice>{usable.every((m) => m.local) ? "These models run on your own Ollama server, so no provider charges you." : "Requests use your own provider account, and the provider charges you for them."}</Notice>}
            {history.map((x, i) => (
              <article key={i} className="space-y-4"><p className="max-w-[72ch] whitespace-pre-wrap break-words rounded-md bg-hover px-3.5 py-2.5"><span className="sr-only">You: </span>{x.prompt}</p>
                <div className={cols}>{list.map((m) => { const r = x.runs[m.id]; return <section key={m.id} aria-label={`Answer from ${m.name}`} className="min-w-0">{list.length > 1 && <h2 className="mb-2 truncate text-sm font-medium text-ink-2">{m.name}</h2>}{r ? <Answer r={r} raw={raw} /> : <p className="text-sm text-ink-2">Not asked</p>}</section>; })}</div></article>
            ))}
            <div ref={end} />
          </div>
          <form className="sticky bottom-0 mt-6 bg-bg pb-4 pt-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <div className="flex items-end gap-2 rounded-lg border border-line-strong bg-bg p-2 focus-within:border-accent">
              <textarea aria-label="Prompt" placeholder={usable.length ? `Ask ${usable.length === 1 ? usable[0]?.name : `${usable.length} models`}` : "Connect a provider first"} disabled={!usable.length} rows={Math.min(8, Math.max(1, prompt.split("\n").length))} value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={onKey} className="min-h-9 flex-1 resize-none bg-transparent px-1.5 py-1.5 outline-none max-sm:text-lg" />
              {busy ? <Button onClick={() => control.current?.abort()}><Square />Stop</Button> : <Button type="submit" variant="primary" disabled={!prompt.trim() || !usable.length}><Send />Send</Button>}
            </div>
          </form>
        </div>
      )}
    </Page>
  );
}
