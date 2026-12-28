"use client";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

export function useDebounced<T>(value: T, wait: number): T {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), wait); return () => clearTimeout(t); }, [value, wait]);
  return v;
}
/** Keeps a page's choices in its address, so it can be shared, bookmarked and reached with the back button. */
export function useUrl() {
  const params = useSearchParams();
  const set = useCallback((changes: Record<string, string | null>, push = false) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(changes)) if (v === null || v === "") next.delete(k); else next.set(k, v);
    // The history API changes the address at once. The router would do it after a delay, and a second change made in between would start from the old address.
    window.history[push ? "pushState" : "replaceState"](null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
  }, []);
  return { params, get: (k: string) => params.get(k) ?? "", set };
}
/** A text box whose value also lives in the address. Typing updates the address after a pause, and every other change of the address updates the box. */
export function useUrlText(name: string, wait: number, valid: (v: string) => boolean = () => true) {
  const { get, set } = useUrl();
  const inUrl = get(name), [text, setText] = useState(inUrl), written = useRef(inUrl);
  const settled = useDebounced(text, wait);
  useEffect(() => {
    const v = settled.trim();
    if (v === written.current || !valid(v)) return;
    written.current = v;
    set({ [name]: v });
  }, [settled]);
  useEffect(() => { if (inUrl !== written.current) { written.current = inUrl; setText(inUrl); } }, [inUrl]);
  return [text, setText] as const;
}
export type Theme = "system" | "light" | "dark";
export function setTheme(theme: Theme) {
  document.cookie = `theme=${theme}; path=/; max-age=31536000; samesite=lax`;
  if (theme === "system") delete document.documentElement.dataset["theme"]; else document.documentElement.dataset["theme"] = theme;
}
export const readTheme = (): Theme => (document.documentElement.dataset["theme"] as Theme | undefined) ?? "system";
