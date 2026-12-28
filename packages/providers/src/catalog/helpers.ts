import type { z } from "zod";
import type { Capability, Support } from "@routedock/contracts";
import type { CatalogContext, CatalogResult, DiscoveredModel } from "./types";
import { CatalogHttpError } from "./types";

export async function get(ctx: CatalogContext, url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await ctx.fetch(url, { headers: { accept: "application/json", ...headers } });
  if (res.status !== 200) throw new CatalogHttpError(res.status, url, res.json, res.headers);
  return res.json;
}
export const bearer = (ctx: CatalogContext): Record<string, string> => (ctx.credential ? { authorization: `Bearer ${ctx.credential}` } : {});

/** Validates each entry alone, so one malformed model does not fail the whole list. */
export function collect<T>(items: unknown, schema: z.ZodType<T>, map: (item: T) => DiscoveredModel | null): CatalogResult {
  if (!Array.isArray(items)) throw new Error("The catalog did not contain a list of models");
  const models: DiscoveredModel[] = [];
  let skipped = 0;
  for (const raw of items) {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) { skipped++; continue; }
    const m = map(parsed.data);
    if (m) models.push(m);
  }
  if (Array.isArray(items) && items.length > 0 && models.length === 0 && skipped === items.length) {
    throw new Error("No entry in the catalog had the expected shape");
  }
  return { models, skipped };
}
export const listOf = (v: unknown, key: string): unknown => (typeof v === "object" && v !== null ? (v as Record<string, unknown>)[key] : undefined);

export const yes = (b: boolean | null | undefined): Support => (b === true ? "supported" : b === false ? "unsupported" : "unknown");
export function known(caps: Partial<Record<Capability, Support>>): Partial<Record<Capability, Support>> {
  return Object.fromEntries(Object.entries(caps).filter(([, v]) => v !== "unknown"));
}
export function fromModalities(input?: string[] | null, output?: string[] | null): Partial<Record<Capability, Support>> {
  return {
    ...(input ? { vision: yes(input.includes("image")), audio_input: yes(input.includes("audio")) } : {}),
    ...(output ? { audio_output: yes(output.includes("audio") || output.includes("speech")), image_generation: yes(output.includes("image")) } : {}),
  };
}
export const positive = (n: number | null | undefined): number | undefined => (typeof n === "number" && n > 0 ? n : undefined);
/** Some catalogs use 0 for "unknown". */
export const fromUnix = (n: number | null | undefined): Date | undefined => (n && n > 0 ? new Date(n * 1000) : undefined);
export function toDate(s: string | null | undefined): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) || d.getTime() <= 0 ? undefined : d;
}
export function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
