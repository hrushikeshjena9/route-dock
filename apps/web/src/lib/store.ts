"use client";
import { useSyncExternalStore } from "react";
import { toast } from "@/components/toast";

const KEY = "routedock.compare", EVENT = "routedock:compare";
const EMPTY: { id: string; name: string }[] = [];
let raw: string | null = null, parsed = EMPTY;
function read() {
  const now = localStorage.getItem(KEY);
  if (now !== raw) {
    raw = now;
    try { const v: unknown = JSON.parse(now ?? "[]"); parsed = Array.isArray(v) ? (v as typeof EMPTY).slice(0, 4) : EMPTY; } catch { parsed = EMPTY; }
  }
  return parsed;
}
const write = (items: typeof EMPTY) => { localStorage.setItem(KEY, JSON.stringify(items)); window.dispatchEvent(new Event(EVENT)); };
const subscribe = (f: () => void) => { window.addEventListener(EVENT, f); window.addEventListener("storage", f); return () => { window.removeEventListener(EVENT, f); window.removeEventListener("storage", f); }; };

/** Up to four models chosen for comparison, kept in this browser. */
export function useCompare() {
  const items = useSyncExternalStore(subscribe, read, () => EMPTY);
  return {
    items, has: (id: string) => items.some((m) => m.id === id), clear: () => write([]),
    toggle: (m: { id: string; name: string }) => {
      if (items.some((x) => x.id === m.id)) write(items.filter((x) => x.id !== m.id));
      else if (items.length >= 4) toast("You can compare up to four models. Remove one first.", "error");
      else write([...items, { id: m.id, name: m.name }]);
    },
  };
}
