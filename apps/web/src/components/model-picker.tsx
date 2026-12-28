"use client";
import type { ModelListDto, ModelSummaryDto } from "@routedock/contracts";
import { Search } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { useApi } from "@/lib/api";
import { priceText, tokens } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { CheckRow, Input } from "./ui/form";
import { Dialog } from "./ui/overlay";
import { Problem, Rows } from "./ui/misc";

/** Search box and results. "notes" adds a reason to models that will not work. */
export function ModelSearch({ onPick, selected = [], connectedDefault = true, extra = "", notes, autoFocus }: { onPick: (m: ModelSummaryDto) => void; selected?: string[]; connectedDefault?: boolean; extra?: string; notes?: (ids: string[]) => string | null; autoFocus?: boolean }) {
  const [q, setQ] = useState(""), [connected, setConnected] = useState<boolean | null>(null);
  const search = useDebounced(q.trim(), 200);
  const anyConnected = useApi<ModelListDto>(connectedDefault ? "/api/models?connected=true&limit=1" : null);
  const only = connected ?? (connectedDefault && (anyConnected.data?.total ?? 0) > 0);
  const list = useApi<ModelListDto>(connectedDefault && anyConnected.isPending ? null : `/api/models?limit=30${extra}${only ? "&connected=true" : ""}${search ? `&q=${encodeURIComponent(search)}` : ""}`, { keep: true });
  const ids = list.data?.items.map((m) => m.id) ?? [];
  const path = notes?.(ids) ?? null;
  const checks = useApi<Record<string, { ok: boolean; reason: string | null }>>(path);
  return (
    <div>
      <div className="relative"><Search aria-hidden className="absolute left-3 top-2.5 size-4 text-ink-2" /><Input type="search" aria-label="Search models" placeholder="Search by name, provider or capability" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" autoFocus={autoFocus} /></div>
      <div className="my-1.5"><CheckRow label="Only models my connected accounts can use" checked={only} onChange={setConnected} /></div>
      {list.error ? <Problem error={list.error} retry={() => void list.refetch()} /> : !list.data ? <Rows n={6} h="h-11" /> : !list.data.items.length ? <p className="py-6 text-ink-2">No model matches.{only && " Try including models from providers you have not connected."}</p> : (
        <ul className="-mx-2 max-h-[46vh] overflow-y-auto" aria-label="Models">
          {list.data.items.map((m) => {
            const check = checks.data?.[m.id];
            return (
              <li key={m.id}><button type="button" onClick={() => onPick(m)} disabled={selected.includes(m.id)} aria-pressed={selected.includes(m.id)} className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-hover disabled:opacity-55">
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{m.name}</span><span className={cn("block truncate text-sm text-ink-2", check && !check.ok && "text-warn")}>{check && !check.ok ? check.reason : `${m.provider.name}, ${tokens(m.contextWindow) ?? "unknown"} context`}</span></span>
                <span className="shrink-0 text-right text-sm text-ink-2">{priceText(m, m.inputPrice)}<br />{m.outputPrice !== null && priceText(m, m.outputPrice)}</span>
              </button></li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
export function ModelDialog({ trigger, title, onPick, ...rest }: { trigger: (open: () => void) => ReactNode; title: string; onPick: (m: ModelSummaryDto) => void; selected?: string[]; connectedDefault?: boolean; extra?: string }) {
  const [open, setOpen] = useState(false);
  return <>{trigger(() => setOpen(true))}<Dialog open={open} onOpenChange={setOpen} title={title}><ModelSearch {...rest} autoFocus onPick={(m) => { onPick(m); setOpen(false); }} /></Dialog></>;
}
