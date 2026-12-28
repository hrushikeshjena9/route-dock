import type { FastifyBaseLogger } from "fastify";
import type { ProviderId } from "@routedock/contracts";
import type { Vault } from "@routedock/crypto";
import type { Db } from "@routedock/db";
import { PROVIDERS } from "@routedock/providers";
import type { Config } from "./config";
import type { HttpClient } from "./net";

export interface Ctx {
  config: Config;
  db: Db;
  vault: Vault;
  http: HttpClient;
  log: Pick<FastifyBaseLogger, "info" | "warn" | "error" | "debug">;
}

/** Only Ollama accepts an address from a user. Every other provider has a fixed one. */
export function baseUrlOf(ctx: Ctx, providerId: ProviderId, accountUrl: string | null): string {
  const url = providerId === "ollama" && accountUrl ? accountUrl : (ctx.config.ROUTEDOCK_PROVIDER_BASE_URLS[providerId] ?? PROVIDERS[providerId].baseUrl);
  return url.replace(/\/+$/, "");
}
export const isUserAddress = (providerId: string) => providerId === "ollama";

export function openCredential(ctx: Ctx, a: { id: string; providerId: string; ciphertext: Uint8Array | null; nonce: Uint8Array | null; authTag: Uint8Array | null; keyVersion: string | null }): string | null {
  if (!a.ciphertext || !a.nonce || !a.authTag || !a.keyVersion) return null;
  return ctx.vault.open("credential", {
    ciphertext: new Uint8Array(a.ciphertext), nonce: new Uint8Array(a.nonce), authTag: new Uint8Array(a.authTag), keyVersion: a.keyVersion,
  }, `${a.id}:${a.providerId}`);
}
