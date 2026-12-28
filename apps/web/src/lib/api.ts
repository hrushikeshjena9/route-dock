"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/toast";
import { ApiFail, failure } from "./failure";

export { ApiFail };
export async function api<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ...(signal ? { signal } : {}) });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiFail(0, "offline", "RouteDock could not be reached. Check that it is running and try again.");
  }
  if (!res.ok) throw await failure(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** The first part of the key is the path without its query, so one call refreshes every variant of a list. */
const keyOf = (path: string) => [path.split("?")[0], path];
export function useApi<T>(path: string | null, options: { refetchInterval?: number; keep?: boolean } = {}) {
  return useQuery<T, ApiFail>({
    queryKey: path ? keyOf(path) : ["none"], queryFn: ({ signal }) => api<T>("GET", path as string, undefined, signal), enabled: path !== null,
    ...(options.refetchInterval ? { refetchInterval: options.refetchInterval } : {}), ...(options.keep ? { placeholderData: keepPreviousData } : {}),
  });
}
export function useRefresh() {
  const client = useQueryClient();
  return (...prefixes: string[]) => client.invalidateQueries({ predicate: (q) => prefixes.some((p) => String(q.queryKey[0]).startsWith(p)) });
}
/** Runs a change, refreshes what it affects and says what happened. */
export function useChange<In, Out = unknown>(run: (input: In) => Promise<Out>, options: { refresh?: string[]; done?: string | ((out: Out) => string | null); quiet?: boolean; onDone?: (out: Out) => void } = {}) {
  const refresh = useRefresh();
  return useMutation<Out, ApiFail, In>({
    mutationFn: run,
    onSuccess: async (out) => {
      if (options.refresh) await refresh(...options.refresh);
      const text = typeof options.done === "function" ? options.done(out) : options.done;
      if (text) toast(text);
      options.onDone?.(out);
    },
    onError: (e) => { if (!options.quiet) toast(e.message, "error"); },
  });
}
