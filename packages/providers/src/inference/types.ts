import type { Capability, ProviderId, Support } from "@routedock/contracts";
import type { CanonicalEvent, CanonicalRequest, GatewayError, ProviderState } from "@routedock/core";

/** What the registry knows about the model being called. Missing values stay undefined. */
export interface ModelFacts {
  id: string;
  maxOutputTokens?: number;
  capabilities: Partial<Record<Capability, Support>>;
  /** Reasoning levels the model accepts, in order. */
  efforts?: string[];
  /** True when the model takes a token budget and not a named level. */
  thinkingBudget?: { min?: number; max?: number };
  temperature?: boolean;
  /** Ollama only: the context size to request. */
  contextLength?: number;
}

export interface BuiltRequest {
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  dropped: string[];
  warnings: string[];
  /** Whether opaque state from earlier turns was included. */
  usedState: boolean;
}

export interface UpstreamFailure { status: number; headers: Headers; body: string }

export interface InferenceAdapter {
  readonly providerId: ProviderId;
  /** Whether saved state may be reused by another model of the same provider. */
  readonly stateScope: "model" | "provider";
  authHeaders(credential: string | null): Record<string, string>;
  /** Pure function: no I/O. */
  buildRequest(req: CanonicalRequest, model: ModelFacts): BuiltRequest;
  parseStream(body: AsyncIterable<Uint8Array>): AsyncGenerator<CanonicalEvent>;
  mapError(res: UpstreamFailure): GatewayError;
  /** True when the provider refused saved state, so one attempt without it is worthwhile. */
  rejectedState?(res: UpstreamFailure): boolean;
}

export type { ProviderState };
