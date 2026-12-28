import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";

/** Where the program is. */
export const root = resolve(import.meta.dirname, "..");
/** The npm package contains the finished app. A copy of the source code has a lock file and builds the app itself. */
export const packaged = !existsSync(join(root, "package-lock.json"));
/** Where settings and data are: the source folder itself, or a folder that stays when the npm package is updated or removed. */
export const home = process.env.ROUTEDOCK_HOME ? resolve(process.env.ROUTEDOCK_HOME) : packaged ? join(homedir(), ".routedock") : root;
export const startCommand = packaged ? "routedock start" : "npm start";

/** What .env and the environment say. Files from before the project was renamed use MODELDOCK_ names, which keep working. */
export function settings() {
  const file = join(home, ".env"), all = { ...(existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {}), ...process.env };
  return { ...Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith("MODELDOCK_")).map(([k, v]) => [k.replace("MODELDOCK_", "ROUTEDOCK_"), v])), ...all };
}

/** The web application gets only what it needs from .env. The master key and the database address stay with the server. */
export function webEnv() {
  const all = settings(), keys = ["ROUTEDOCK_SERVER_URL", "ROUTEDOCK_WEB_HOST", "ROUTEDOCK_WEB_PORT"];
  return Object.fromEntries(keys.flatMap((k) => (all[k] ? [[k, all[k]]] : [])));
}
