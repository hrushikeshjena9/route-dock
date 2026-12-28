"use client";
import { CircleAlert, Check, X } from "lucide-react";
import { useEffect, useState } from "react";

interface Item { id: number; text: string; kind: "done" | "error" }
let next = 0;
/** Tells the person what just happened, visibly and to screen readers. */
export function toast(text: string, kind: Item["kind"] = "done") { window.dispatchEvent(new CustomEvent<Item>("routedock:toast", { detail: { id: next++, text, kind } })); }

export function Toaster() {
  const [items, setItems] = useState<Item[]>([]);
  useEffect(() => {
    const add = (e: Event) => {
      const item = (e as CustomEvent<Item>).detail;
      setItems((s) => [...s.slice(-2), item]);
      setTimeout(() => setItems((s) => s.filter((x) => x.id !== item.id)), item.kind === "error" ? 9000 : 4000);
    };
    window.addEventListener("routedock:toast", add);
    return () => window.removeEventListener("routedock:toast", add);
  }, []);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex flex-col items-center gap-2 sm:left-auto sm:right-4 sm:items-end">
      {items.map((t) => (
        <div key={t.id} className="pop pointer-events-auto flex max-w-md items-start gap-2.5 rounded-md border bg-raised px-3 py-2.5 shadow-lg shadow-black/10">
          {t.kind === "error" ? <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" /> : <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />}
          <p className="min-w-0 break-words">{t.text}</p>
          <button aria-label="Dismiss" className="-mr-1 rounded p-0.5 text-ink-2 hover:text-ink" onClick={() => setItems((s) => s.filter((x) => x.id !== t.id))}><X className="size-4" /></button>
        </div>
      ))}
    </div>
  );
}
