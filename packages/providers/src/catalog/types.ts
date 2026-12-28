import type { Capability, Lifecycle, PriceComponent, PriceConditions, PriceUnit, ProviderId, SourceTier, Support } from "@routedock/contracts";

export interface DiscoveredPrice {
  component: PriceComponent;
  /** Decimal string, or null when the source calls the price variable. */
  amountUsd: string | null;
  unit: PriceUnit;
  conditions?: PriceConditions;
}

/** A field is left out when the source does not state it. */
export interface DiscoveredModel {
  providerModelId: string;
  name?: string;
  description?: string;
  contextWindow?: number;
  servingContextLength?: number;
  maxOutputTokens?: number;
  inputModalities?: string[];
  outputModalities?: string[];
  lifecycle?: Lifecycle;
  retiresAt?: Date;
  releasedAt?: Date;
  /** Explicit identifier that groups the same model across providers. */
  familyKey?: string;
  aliases?: string[];
  capabilities?: Partial<Record<Capability, Support>>;
  /** Facts the gateway needs, such as accepted reasoning levels. */
  apiFacts?: { efforts?: string[]; thinkingBudget?: { min?: number; max?: number }; temperature?: boolean };
  /** Left out when the source has no prices. An empty list means "no prices found". */
  prices?: DiscoveredPrice[];
  /** Position in a popularity ranking, starting at 1. */
  popularityRank?: number;
  /** Belongs to one customer, for example a fine-tuned model. */
  private?: boolean;
}

export interface HttpResult { status: number; headers: Headers; json: unknown }
export type CatalogFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<HttpResult>;
export interface CatalogContext { baseUrl: string; credential: string | null; fetch: CatalogFetch }

export interface CatalogResult { models: DiscoveredModel[]; skipped: number }

export interface CatalogAdapter {
  readonly providerId: ProviderId;
  readonly auth: "none" | "optional" | "required";
  readonly tier: SourceTier;
  readonly sourceUrl: string;
  listModels(ctx: CatalogContext): Promise<CatalogResult>;
  /** Cheap call that needs a valid key and uses no tokens. */
  testCredential(ctx: CatalogContext): Promise<void>;
}

export class CatalogHttpError extends Error {
  constructor(readonly status: number, readonly url: string, readonly body: unknown, readonly headers: Headers) {
    super(`HTTP ${status} from ${new URL(url).host}`);
  }
}
