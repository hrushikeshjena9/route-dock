import type { Availability } from "@routedock/contracts";
import type { ProviderDefinition } from "../definitions";
import type { CatalogFetch } from "./types";

export interface StatusReport { status: Availability; detail: string | null }

export function readStatuspage(json: unknown): StatusReport {
  const s = (json as { status?: { indicator?: string; description?: string } }).status;
  const status = ({ none: "operational", minor: "degraded", major: "unavailable", critical: "unavailable", maintenance: "degraded" } as const)[s?.indicator as "none"];
  return { status: status ?? "unknown", detail: s?.description ?? null };
}
export function readJsonApi(json: unknown): StatusReport {
  const state = (json as { data?: { attributes?: { aggregate_state?: string } } }).data?.attributes?.aggregate_state;
  const status = ({ operational: "operational", degraded: "degraded", downtime: "unavailable", maintenance: "degraded" } as const)[state as "operational"];
  return { status: status ?? "unknown", detail: state ? `Status page reports "${state}"` : null };
}
export async function fetchStatus(p: ProviderDefinition, fetch: CatalogFetch): Promise<StatusReport | null> {
  if (!p.statusApi) return null;
  const res = await fetch(p.statusApi.url);
  if (res.status !== 200) return { status: "unknown", detail: `The status page answered HTTP ${res.status}` };
  return p.statusApi.kind === "statuspage" ? readStatuspage(res.json) : readJsonApi(res.json);
}
