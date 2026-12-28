import type {
  ApiFormat, Capability, CompatibilityIssue, ConnectionMode, GeneratedFile, GeneratedSetup, HarnessLifecycle, Platform, ProviderId, SetupStep, Support, SupportLevel,
} from "@routedock/contracts";

export interface HarnessManifest {
  id: string;
  name: string;
  formerNames: string[];
  kind: "coding" | "framework";
  summary: string;
  lifecycle: HarnessLifecycle;
  statusNote: string | null;
  support: SupportLevel;
  platforms: string[];
  configMethod: "file" | "environment" | "ui" | "code" | "none";
  /** Formats this adapter can configure, best first. */
  apiFormats: ApiFormat[];
  endpoint: { custom: boolean; includesV1: boolean; reachableFrom: "local" | "public_https" };
  modelId: { prefix?: string; forbidden?: string[]; notes: string };
  apiKey: { method: "env" | "env_reference" | "ui" | "derived_env" | "none"; variable: string | null; notes: string };
  files: { format: string; path: Record<Platform, string>; scope: "user" | "project" }[];
  docs: { label: string; url: string; checkedAt: string }[];
  installUrl: string | null;
  limitations: string[];
  /** Versions someone has really run. Empty means the configuration follows the documentation only. */
  testedVersions: string[];
  requires: { streaming: boolean; tools: "required" | "optional" };
}

/** Everything a generator may know. There is deliberately no field for a secret. */
export interface HarnessInput {
  mode: ConnectionMode;
  platform: Platform;
  /** RouteDock's address without /v1. */
  origin: string;
  /** Formats and addresses that reach this model, including /v1 where the format uses it. */
  endpoints: { format: ApiFormat; baseUrl: string }[];
  /** Variable that holds the provider's own key, used in direct mode. */
  providerKeyVariable: string | null;
  reasoningCache: boolean;
  model: {
    /** The identifier to send: "<provider>/<model>" through the gateway, the provider's own ID when direct. */
    id: string;
    providerModelId: string;
    providerId: ProviderId;
    providerName: string;
    name: string;
    contextWindow: number | null;
    maxOutputTokens: number | null;
    capabilities: Partial<Record<Capability, Support>>;
    inputModalities: string[];
    lifecycle: string;
  };
}
/** The input after checks, with one format chosen. */
export interface ReadyInput extends HarnessInput {
  format: ApiFormat;
  baseUrl: string;
  keyVariable: string;
  /** Name for the connection inside configuration files. */
  connectionId: string;
  connectionName: string;
}

export interface HarnessAdapter {
  readonly manifest: HarnessManifest;
  check?(input: HarnessInput): CompatibilityIssue[];
  /** Pure function. Missing on harnesses that cannot be configured. */
  generate?(input: ReadyInput): GeneratedSetup;
}
export type { CompatibilityIssue, GeneratedFile, GeneratedSetup, SetupStep };
