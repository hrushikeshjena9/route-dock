// "routedock start", and "npm start" in the source code: prepares whatever is still missing, then runs RouteDock.
// Everything it creates stays in one folder: the source folder, or .routedock in the home folder.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { findRunning, noteRunning } from "./running.mjs";
import { home, packaged, root, settings, startCommand } from "./web-env.mjs";

const at = (...p) => join(root, ...p);
const fail = (message) => { console.error(`\n${message}`); process.exit(1); };
if (Number(process.versions.node.split(".")[0]) < 24) fail(`RouteDock needs Node.js 24 or newer. This is ${process.version}. Get it from https://nodejs.org`);

/** Runs one step quietly. Its output appears only when it fails. */
function step(label, command, args) {
  const began = Date.now();
  process.stdout.write(`${label} ... `);
  const r = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" && command === "npm" });
  if (r.status === 0) { console.log(`done (${Math.max(1, Math.round((Date.now() - began) / 1000))} s)`); return; }
  console.log("failed");
  fail([r.stdout, r.stderr, r.error?.message].filter(Boolean).join("\n").trim());
}

const open = (host, port) => new Promise((done) => {
  const s = connect({ host, port: Number(port) }), end = (v) => { s.destroy(); done(v); };
  s.setTimeout(1500, () => end(false)); s.once("connect", () => end(true)); s.once("error", () => end(false));
});

// 1. Settings. An existing file is never changed.
if (!existsSync(join(home, ".env"))) {
  step("Creating your settings", process.execPath, ["scripts/setup-env.mjs"]);
  console.log(`  Keep a copy of ROUTEDOCK_MASTER_KEY from the file ${packaged ? join(home, ".env") : ".env"}. Saved provider keys cannot be read without it.`);
}
const env = settings(), port = env.ROUTEDOCK_PORT ?? "4100", webPort = env.ROUTEDOCK_WEB_PORT ?? "3100";

// 2. Is it running already? This comes before the steps that replace files a running copy uses.
if (await open("127.0.0.1", port)) {
  const ours = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) }).then(async (r) => r.ok && (await r.json()).ok === true).catch(() => false);
  if (ours && findRunning()) { console.log(`RouteDock is already running: ${env.ROUTEDOCK_PUBLIC_URL}\nTo restart it, press Ctrl+C in the terminal where it runs, then run ${startCommand} again.`); process.exit(0); }
  fail(`Port ${port} is used by another ${ours ? "copy of RouteDock. Stop that one first, or change" : "program. Change"} ROUTEDOCK_PORT, ROUTEDOCK_SERVER_URL and ROUTEDOCK_GATEWAY_URL in ${join(home, ".env")}.`);
}
if (await open("127.0.0.1", webPort)) fail(`Port ${webPort} is used by another program. Change ROUTEDOCK_WEB_PORT and ROUTEDOCK_PUBLIC_URL in ${join(home, ".env")}.`);

// 3. The npm package is complete. In the source code, packages: normally "npm i" did this already. Otherwise it happens here.
const digest = (files) => { const h = createHash("sha256"); for (const f of files) h.update(f).update("\0").update(readFileSync(at(f))).update("\0"); return h.digest("hex"); };
const note = (name) => at(".data", name), known = (name) => (existsSync(note(name)) ? readFileSync(note(name), "utf8") : "");
const remember = (name, value) => { mkdirSync(at(".data"), { recursive: true, mode: 0o700 }); writeFileSync(note(name), value); };
const installed = at("node_modules/.package-lock.json"), lock = packaged ? "" : digest(["package-lock.json"]);
if (!packaged && (!existsSync(installed) || (known("installed") ? known("installed") !== lock : statSync(installed).mtimeMs < statSync(at("package-lock.json")).mtimeMs))) {
  step("Installing the packages", "npm", ["i", "--no-audit", "--no-fund"]);
}
if (!packaged) remember("installed", digest(["package-lock.json"]));

// 4. The private database next to the settings, unless .env names another one.
const db = URL.canParse(env.DATABASE_URL ?? "") ? new URL(env.DATABASE_URL) : null;
if (!db) fail("DATABASE_URL in .env is missing or is not an address.");
if (["127.0.0.1", "localhost"].includes(db.hostname) && db.port === (env.ROUTEDOCK_DEV_DB_PORT ?? "54329")) step("Starting the database", process.execPath, ["scripts/dev-db.mjs", "start"]);

// 5. The app itself, when it was never built or its files changed since.
const sources = (dir) => readdirSync(at(dir)).sort().flatMap((n) => { const p = `${dir}/${n}`; return ["node_modules", "dist", ".next", "generated", ".DS_Store", "next-env.d.ts"].includes(n) || n.endsWith(".tsbuildinfo") ? [] : statSync(at(p)).isDirectory() ? sources(p) : [p]; });
const code = packaged ? "" : digest(["package-lock.json", "package.json", ...sources("apps"), ...sources("packages"), ...sources("catalog")]);
if (!packaged && (!existsSync(at("apps/server/dist/main.mjs")) || !existsSync(at("apps/web/.next/standalone/apps/web/server.js")) || known("built") !== code)) {
  step("Preparing RouteDock", "npm", ["run", "build"]);
  remember("built", code);
}
if (packaged) step("Checking your data", process.execPath, ["scripts/migrate.mjs"]); else step("Checking your data", "npm", ["run", "db:migrate"]);

// 6. Run it. The server prints the link for the first account by itself.
console.log("Starting RouteDock ...\n");
noteRunning();
process.argv[2] = "start";
await import("./dev.mjs");
for (let i = 0; i < 120; i++) {
  if (await open("127.0.0.1", webPort) && await open("127.0.0.1", port)) { console.log(`\nRouteDock is running: ${env.ROUTEDOCK_PUBLIC_URL}\nPress Ctrl+C to stop it.\n`); break; }
  await new Promise((r) => setTimeout(r, 500));
}
