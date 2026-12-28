import { join, resolve } from "node:path";
import { z } from "zod";
import { PROVIDER_IDS } from "@routedock/contracts";
import type { ProviderId } from "@routedock/contracts";

const origin = z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, ""));
const onOff = z.enum(["on", "off", "true", "false"]).transform((v) => v === "on" || v === "true");

const schema = z.object({
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgresql://"),
  ROUTEDOCK_MASTER_KEY: z.string().min(1),
  ROUTEDOCK_MASTER_KEY_PREVIOUS: z.string().optional().transform((v) => v || undefined),
  ROUTEDOCK_PUBLIC_URL: origin,
  ROUTEDOCK_GATEWAY_URL: origin.refine((u) => !u.endsWith("/v1"), "must not end in /v1"),
  ROUTEDOCK_HOST: z.string().default("127.0.0.1"),
  ROUTEDOCK_PORT: z.coerce.number().int().min(1).max(65_535).default(4100),
  ROUTEDOCK_ROLE: z.enum(["all", "api", "gateway", "worker"]).default("all"),
  ROUTEDOCK_ALLOWED_PRIVATE_HOSTS: z.string().default("").transform((s) => s.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)),
  ROUTEDOCK_REASONING_CACHE: onOff.default(true),
  ROUTEDOCK_CATALOG_OPENROUTER: onOff.default(true),
  ROUTEDOCK_SYNC_ON_START: onOff.default(true),
  ROUTEDOCK_LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "silent"]).default("info"),
  ROUTEDOCK_CATALOG_DIR: z.string().default(join(resolve(import.meta.dirname, "../../.."), "catalog", "providers")),
  ROUTEDOCK_TRUST_PROXY: onOff.default(false),
  /** JSON object of provider id to address, for regional endpoints and tests. */
  ROUTEDOCK_PROVIDER_BASE_URLS: z.string().default("{}").transform((s, ctx) => {
    try {
      return z.partialRecord(z.enum(PROVIDER_IDS), origin).parse(JSON.parse(s)) as Partial<Record<ProviderId, string>>;
    } catch {
      ctx.addIssue({ code: "custom", message: "must be a JSON object of provider id to URL" });
      return z.NEVER;
    }
  }),
});
export type Config = z.infer<typeof schema>;

/** Settings files from before the project was renamed use MODELDOCK_ names. They keep working, and a new name wins over an old one. */
const withOldNames = (env: Record<string, string | undefined>) => ({ ...Object.fromEntries(Object.entries(env).flatMap(([k, v]) => (k.startsWith("MODELDOCK_") ? [[k.replace("MODELDOCK_", "ROUTEDOCK_"), v]] : []))), ...env });

export function loadConfig(given: Record<string, string | undefined>): Config {
  const env = withOldNames(given);
  const parsed = schema.safeParse(env);
  if (parsed.success) return parsed.data;
  const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${env[String(i.path[0])] === undefined ? "is not set" : i.message}`);
  throw new Error(`The configuration is not valid:\n${lines.join("\n")}\nSee .env.example.`);
}
