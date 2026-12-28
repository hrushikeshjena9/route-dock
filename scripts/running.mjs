// Remembers which process runs RouteDock, so that "routedock stop" ends exactly that one.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home } from "./web-env.mjs";

const file = join(home, ".data", "running");
/** The start time tells apart a later process that got the same number. */
const started = (pid) => spawnSync("ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).stdout?.trim() ?? "";

export function noteRunning() {
  mkdirSync(join(home, ".data"), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${process.pid}\n${started(process.pid)}`);
  process.on("exit", () => rmSync(file, { force: true }));
}
/** The process that runs RouteDock with these settings, or null. */
export function findRunning() {
  if (!existsSync(file)) return null;
  const [pid, since] = readFileSync(file, "utf8").split("\n");
  return /^\d+$/.test(pid) && since && started(pid) === since ? { pid, since } : null;
}
export async function stopRunning() {
  const { pid, since } = findRunning() ?? {};
  if (!pid) return false;
  process.kill(Number(pid), "SIGTERM");
  for (let i = 0; i < 150 && started(pid) === since; i++) await new Promise((r) => setTimeout(r, 100));
  return started(pid) !== since;
}
