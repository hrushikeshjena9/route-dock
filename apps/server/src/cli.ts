import { Vault } from "@routedock/crypto";
import { createDb } from "@routedock/db";
import { PROVIDERS } from "@routedock/providers";
import { readReviewed, syncModelsDev, syncProviders, syncPublicCatalog, syncReviewed } from "@routedock/registry";
import { loadConfig } from "./config";
import { catalogFetch, HttpClient } from "./net";

const command = process.argv.slice(2).join(" ");

if (command === "catalog check") {
  const dir = process.env["ROUTEDOCK_CATALOG_DIR"] ?? new URL("../../../catalog/providers", import.meta.url).pathname;
  const files = readReviewed(decodeURIComponent(dir));
  console.log(`${files.length} reviewed files are valid.`);
} else if (command === "sync") {
  const config = loadConfig(process.env);
  const db = createDb(config.DATABASE_URL);
  const http = new HttpClient([]);
  const fetch = catalogFetch(http, true);
  const step = async (name: string, work: () => Promise<unknown>) => {
    const t = Date.now();
    try { const r = await work(); console.log(name, r === null ? "is being updated by the running RouteDock" : JSON.stringify(r), `${Date.now() - t} ms`); } catch (e) { console.error(name, "failed:", (e as Error).message); process.exitCode = 1; }
  };
  await syncProviders(db);
  await step("models.dev", () => syncModelsDev(db, fetch, { openrouter: config.ROUTEDOCK_CATALOG_OPENROUTER }));
  await step("cerebras", () => syncPublicCatalog(db, fetch, "cerebras", PROVIDERS.cerebras.baseUrl));
  if (config.ROUTEDOCK_CATALOG_OPENROUTER) await step("openrouter", () => syncPublicCatalog(db, fetch, "openrouter", PROVIDERS.openrouter.baseUrl));
  await step("reviewed", () => syncReviewed(db, config.ROUTEDOCK_CATALOG_DIR));
  await http.close();
  await db.$disconnect();
} else if (command === "keys rotate") {
  const config = loadConfig(process.env);
  const vault = new Vault(config.ROUTEDOCK_MASTER_KEY, config.ROUTEDOCK_MASTER_KEY_PREVIOUS);
  const db = createDb(config.DATABASE_URL);
  let count = 0;
  const failed: string[] = [];
  for (const a of await db.providerAccount.findMany({ where: { keyVersion: { not: vault.keyVersion }, ciphertext: { not: null } } })) {
    if (!a.ciphertext || !a.nonce || !a.authTag || !a.keyVersion) continue;
    const context = `${a.id}:${a.providerId}`;
    let plain: string;
    try {
      plain = vault.open("credential", { ciphertext: a.ciphertext, nonce: a.nonce, authTag: a.authTag, keyVersion: a.keyVersion }, context);
    } catch { failed.push(`${a.providerId} account ${a.id}`); continue; }
    // The server may be running. A key that its owner replaced a moment ago must not be overwritten with the old one.
    count += (await db.providerAccount.updateMany({ where: { id: a.id, nonce: a.nonce }, data: vault.seal("credential", plain, context) })).count;
  }
  await db.reasoningState.deleteMany({ where: { keyVersion: { not: vault.keyVersion } } });
  console.log(`Re-encrypted ${count} credentials. RouteDock API keys move to the new master key the next time each one is used; keep ROUTEDOCK_MASTER_KEY_PREVIOUS set until then. Everyone must sign in again.`);
  if (failed.length) {
    console.error(`These ${failed.length} could not be read with the current or the previous master key. Their owners have to enter the key again:\n  ${failed.join("\n  ")}`);
    process.exitCode = 1;
  }
  await db.$disconnect();
} else {
  console.error("Commands: sync | catalog check | keys rotate");
  process.exitCode = 1;
}
