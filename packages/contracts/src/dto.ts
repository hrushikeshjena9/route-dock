import type {
  ApiFormat, Availability, Capability, Lifecycle, PriceComponent, PriceUnit, SourceTier, Support,
} from "./enums";
import type { ConnectionMode, Platform } from "./requests";

export interface Provenance {
  source: SourceTier;
  sourceUrl: string | null;
  verifiedAt: string;
}

export interface PriceConditions {
  minInputTokens?: number;
  utcDays?: number[];
  utcStart?: string;
  utcEnd?: string;
  serviceTier?: string;
}

export interface PriceDto {
  component: PriceComponent;
  /** Decimal string. Null means the provider calls the price variable. */
  amountUsd: string | null;
  unit: PriceUnit;
  conditions: PriceConditions | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  provenance: Provenance;
}

export interface CapabilityDto {
  capability: Capability;
  support: Support;
  details: Record<string, unknown> | null;
  provenance: Provenance | null;
}

export interface ModelSummaryDto {
  id: string;
  provider: { id: string; name: string; gateway: boolean };
  modelId: string;
  gatewayId: string;
  name: string;
  description: string | null;
  family: string | null;
  contextWindow: number | null;
  servingContextLength: number | null;
  maxOutputTokens: number | null;
  inputModalities: string[];
  outputModalities: string[];
  lifecycle: Lifecycle;
  retiresAt: string | null;
  releasedAt: string | null;
  local: boolean;
  /** Decimal strings, USD per million tokens at default conditions. */
  inputPrice: string | null;
  outputPrice: string | null;
  priceVariable: boolean;
  hasConditionalPrice: boolean;
  priceProvenance: Provenance | null;
  capabilities: Partial<Record<Capability, Support>>;
  popularityRank: number | null;
  matchCount: number;
  favorite: boolean;
  /** Whether one of the signed-in user's own keys listed this model. */
  accessible: boolean;
  availability: Availability;
  updatedAt: string;
  provenance: Record<string, Provenance>;
}

export interface ModelDetailDto extends ModelSummaryDto {
  prices: PriceDto[];
  capabilityDetails: CapabilityDto[];
  aliases: string[];
  docsUrl: string | null;
  providerDocsUrl: string;
  siblings: { id: string; providerName: string; modelId: string; inputPrice: string | null; outputPrice: string | null }[];
  formats: ApiFormat[];
  status: ProviderStatusDto;
}

export interface ModelListDto {
  items: ModelSummaryDto[];
  total: number;
  hiddenUnknown: number;
  nextCursor: number | null;
  facets: { provider: Record<string, number>; capability: Record<string, number> };
  popularitySource: "openrouter" | "instance" | "none";
}

export interface ProviderStatusDto {
  status: Availability;
  checkedAt: string | null;
  lastSuccessAt: string | null;
  latencyMs: number | null;
  detail: string | null;
  method: string | null;
  rateLimitedAt: string | null;
}

export interface ProviderDto {
  id: string;
  name: string;
  docsUrl: string;
  keysUrl: string | null;
  statusUrl: string | null;
  gateway: boolean;
  local: boolean;
  modelCount: number;
  accountCount: number;
  status: ProviderStatusDto;
  lastSync: { at: string; ok: boolean; error: string | null } | null;
}

export type AccountStatus = "connected" | "needs_attention" | "not_tested";
export interface AccountDto {
  id: string;
  provider: { id: string; name: string; gateway: boolean };
  label: string;
  lastFour: string | null;
  baseUrl: string | null;
  contextLength: number | null;
  isDefault: boolean;
  status: AccountStatus;
  statusMessage: string | null;
  lastCheckedAt: string | null;
  latencyMs: number | null;
  assignedModels: { id: string; name: string }[];
  dependents: { connections: number; keys: number };
  createdAt: string;
}

export interface ApiKeyDto {
  id: string;
  name: string;
  prefix: string;
  allowedModels: string[];
  requestsPerMinute: number | null;
  monthlyBudgetUsd: number | null;
  spentThisMonthUsd: number;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  connection: { id: string; harnessName: string } | null;
}
export interface CreatedKeyDto { key: ApiKeyDto; secret: string }

export type SupportLevel = "full" | "guided" | "limited" | "legacy" | "unsupported";
export type HarnessLifecycle = "active" | "low_activity" | "legacy" | "discontinued";
export interface HarnessDto {
  id: string;
  name: string;
  formerNames: string[];
  kind: "coding" | "framework";
  summary: string;
  lifecycle: HarnessLifecycle;
  statusNote: string | null;
  support: SupportLevel;
  platforms: string[];
  configMethod: string;
  apiFormats: ApiFormat[];
  endpoint: { custom: boolean; includesV1: boolean; reachableFrom: "local" | "public_https" };
  modelIdNotes: string;
  apiKey: { method: string; variable: string | null; notes: string };
  files: { format: string; path: Record<Platform, string>; scope: "user" | "project" }[];
  docs: { label: string; url: string; checkedAt: string }[];
  installUrl: string | null;
  limitations: string[];
  testedVersions: string[];
  docsStale: boolean;
}

export interface CompatibilityIssue {
  level: "blocked" | "warning" | "info";
  check: "format" | "endpoint" | "auth" | "model_name" | "streaming" | "tools" | "structured_output"
    | "reasoning" | "context" | "lifecycle" | "evidence" | "account";
  title: string;
  detail: string;
}
export interface CompatibilityResult { ok: boolean; format: ApiFormat | null; issues: CompatibilityIssue[] }

export interface GeneratedFile {
  path: string;
  language: "json" | "yaml" | "toml" | "dotenv" | "python" | "typescript" | "bash" | "text";
  content: string;
  mode: "create" | "merge";
  downloadable: boolean;
  filename: string;
  commitWarning: boolean;
}
export interface SetupStep { title: string; body: string; command?: string }
export interface GeneratedSetup {
  files: GeneratedFile[];
  environment: { name: string; purpose: string }[];
  fields: { label: string; value: string }[];
  steps: SetupStep[];
  verify: SetupStep[];
}
export interface GenerateDto { compatibility: CompatibilityResult; setup: GeneratedSetup | null }

export interface ConnectionDto {
  id: string;
  harness: { id: string; name: string };
  model: { id: string; name: string; gatewayId: string };
  mode: ConnectionMode;
  platform: Platform;
  status: "waiting" | "working" | "key_revoked" | "direct";
  firstRequestAt: string | null;
  lastRequestAt: string | null;
  keyPrefix: string | null;
  createdAt: string;
}

export interface RequestLogDto {
  id: string;
  createdAt: string;
  route: string;
  model: string;
  modelId: string | null;
  provider: string;
  keyName: string | null;
  status: number;
  errorCode: string | null;
  latencyMs: number;
  firstTokenMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: string | null;
}

export interface UsageDto {
  totals: { requests: number; errors: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string; unpricedRequests: number };
  rows: { key: string; label: string; requests: number; inputTokens: number; outputTokens: number; estimatedCostUsd: string }[];
}

export interface DashboardDto {
  accounts: AccountDto[];
  favorites: ModelSummaryDto[];
  recent: ModelSummaryDto[];
  recommended: { rule: string; items: ModelSummaryDto[] };
  usage: UsageDto;
  connections: ConnectionDto[];
  requests: RequestLogDto[];
  modelCount: number;
}

export interface SessionDto {
  setupRequired: boolean;
  user: { id: string; name: string; email: string; role: "user" | "admin" } | null;
}

export interface ReviewDto {
  id: string;
  model: { id: string; name: string; provider: string; modelId: string } | null;
  provider: string;
  field: string;
  reason: string;
  currentValue: string | null;
  proposedValue: string | null;
  source: string;
  createdAt: string;
}
export interface SyncRunDto {
  id: string;
  source: string;
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "ok" | "failed" | "held";
  discovered: number;
  created: number;
  updated: number;
  queued: number;
  skipped: number;
  error: string | null;
}
export interface SettingsDto {
  healthCheckMinutes: number;
  catalogSyncHours: number;
  retentionDays: number;
  gatewayUrl: string;
  publicUrl: string;
  reasoningCache: boolean;
  version: string;
}
export interface ApiError { error: { message: string; code: string; fields?: Record<string, string> } }
