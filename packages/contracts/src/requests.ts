import { z } from "zod";
import { CAPABILITIES, PROVIDER_IDS } from "./enums";

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (v) => (v === undefined || v === "" ? [] : Array.isArray(v) ? v : String(v).split(",").filter(Boolean)),
    z.array(z.enum(values)),
  );
const flag = z.preprocess((v) => v === true || v === "true" || v === "1", z.boolean());
const optionalNumber = z.preprocess(
  (v) => (v === undefined || v === "" ? undefined : Number(v)),
  z.number().nonnegative().optional(),
);

export const MODEL_SORTS = ["popular", "price", "context", "updated", "match", "name"] as const;

export const modelQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  provider: csv(PROVIDER_IDS),
  capability: csv(CAPABILITIES),
  family: z.string().max(200).optional(),
  inputModality: z.string().max(40).optional(),
  outputModality: z.string().max(40).optional(),
  price: z.enum(["free", "paid", "local"]).optional().catch(undefined),
  maxInputPrice: optionalNumber,
  maxOutputPrice: optionalNumber,
  minContext: optionalNumber,
  favorites: flag,
  connected: flag,
  includeUnknown: flag,
  includeInactive: flag,
  sort: z.enum(MODEL_SORTS).default("popular").catch("popular"),
  cursor: z.coerce.number().int().min(0).default(0).catch(0),
  limit: z.coerce.number().int().min(1).max(100).default(50).catch(50),
});
export type ModelQuery = z.infer<typeof modelQuerySchema>;

export const compareQuerySchema = z.object({
  ids: z.string().transform((s) => [...new Set(s.split(",").filter(Boolean))]).pipe(z.array(z.uuid()).min(1).max(4)),
});

const label = z.string().trim().min(1).max(80);
const credential = z.string().trim().min(1).max(4096).regex(/^[\x21-\x7e]+$/, "The key contains spaces or unusual characters");

export const createAccountSchema = z.object({
  provider: z.enum(PROVIDER_IDS),
  label,
  credential: credential.optional(),
  baseUrl: z.url({ protocol: /^https?$/ }).max(500).optional(),
  contextLength: z.number().int().min(1024).max(10_000_000).optional(),
  isDefault: z.boolean().optional(),
});
export const updateAccountSchema = z.object({
  label: label.optional(),
  credential: credential.optional(),
  baseUrl: z.url({ protocol: /^https?$/ }).max(500).optional(),
  contextLength: z.number().int().min(1024).max(10_000_000).nullable().optional(),
});
export const assignAccountSchema = z.object({ accountId: z.uuid() });

export const createKeySchema = z.object({
  name: label,
  allowedModels: z.array(z.string().min(3).max(300)).max(200).default([]),
  providerAccountId: z.uuid().optional(),
  requestsPerMinute: z.number().int().min(1).max(100_000).nullable().default(null),
  monthlyBudgetUsd: z.number().positive().max(1_000_000).nullable().default(null),
  expiresAt: z.iso.datetime().nullable().default(null),
});
export const updateKeySchema = z.object({
  name: label.optional(),
  allowedModels: z.array(z.string().min(3).max(300)).max(200).optional(),
  requestsPerMinute: z.number().int().min(1).max(100_000).nullable().optional(),
  monthlyBudgetUsd: z.number().positive().max(1_000_000).nullable().optional(),
  expiresAt: z.iso.datetime().nullable().optional(),
  revoked: z.literal(true).optional(),
});

export const PLATFORMS = ["macos", "linux", "windows"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const CONNECTION_MODES = ["gateway", "direct"] as const;
export type ConnectionMode = (typeof CONNECTION_MODES)[number];

export const harnessSelectionSchema = z.object({
  modelId: z.uuid(),
  providerAccountId: z.uuid().optional(),
  mode: z.enum(CONNECTION_MODES).default("gateway"),
  platform: z.enum(PLATFORMS).default("macos"),
});
export const createConnectionSchema = harnessSelectionSchema.extend({
  harnessId: z.string().min(1).max(60),
  createKey: z.boolean().default(true),
});

export const playgroundRunSchema = z.object({
  modelId: z.uuid(),
  providerAccountId: z.uuid().optional(),
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(400_000),
    provider_state: z.string().max(2_000_000).optional(),
  })).min(1).max(200),
  system: z.string().max(100_000).optional(),
  maxTokens: z.number().int().min(1).max(1_000_000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  reasoningEffort: z.string().max(20).optional(),
});

export const settingsSchema = z.object({
  healthCheckMinutes: z.number().int().min(5).max(1440).optional(),
  catalogSyncHours: z.number().int().min(1).max(168).optional(),
  retentionDays: z.number().int().min(1).max(365).optional(),
});

export const setupSchema = z.object({
  token: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  password: z.string().min(12, "Use at least 12 characters").max(128),
});
export const createInviteSchema = z.object({ email: z.email().max(254), role: z.enum(["user", "admin"]).default("user") });
export const acceptInviteSchema = z.object({
  token: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(12, "Use at least 12 characters").max(128),
});

export const resolveReviewSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept") }),
  z.object({ action: z.literal("reject") }),
  z.object({ action: z.literal("override"), value: z.union([z.number(), z.string()]), sourceUrl: z.url({ protocol: /^https$/ }) }),
]);

export const usageQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30).catch(30),
  groupBy: z.enum(["day", "model", "key"]).default("day").catch("day"),
});
export const requestsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50).catch(50),
  before: z.iso.datetime().optional().catch(undefined),
});
