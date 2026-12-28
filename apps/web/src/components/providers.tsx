"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Tooltip } from "radix-ui";
import { useState } from "react";
import type { ReactNode } from "react";
import type { ApiFail } from "@/lib/api";
import { Toaster } from "./toast";

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => { const s = (e as unknown as ApiFail).status; return n < 2 && (s === 0 || s >= 502); } } },
  }));
  return <QueryClientProvider client={client}><Tooltip.Provider delayDuration={250}>{children}<Toaster /></Tooltip.Provider></QueryClientProvider>;
}
