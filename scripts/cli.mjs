#!/usr/bin/env node
// The routedock command. It is the start of the npm package, and "npm start" uses the same parts.
const need = 24;
if (Number(process.versions.node.split(".")[0]) < need) {
  console.error(`RouteDock needs Node.js ${need} or newer. This is ${process.version}. Get it from https://nodejs.org`);
  process.exit(1);
}
const { spawnSync } = await import("node:child_process");
const { existsSync, readFileSync } = await import("node:fs");
const { join } = await import("node:path");
const { COMMANDS } = await import("./commands.mjs");
const { home, root, settings } = await import("./web-env.mjs");

const name = { "--version": "version", "-v": "version", "--help": "help", "-h": "help" }[process.argv[2]] ?? process.argv[2] ?? "help";
const run = (args, env = process.env) => spawnSync(process.execPath, args, { cwd: root, env, stdio: "inherit" }).status ?? 1;
const tool = (...args) => {
  if (!existsSync(join(home, ".env"))) { console.error("RouteDock was not started on this computer yet. Run: routedock start"); return 1; }
  return run([join(root, "apps/server/dist/cli.mjs"), ...args], settings());
};

if (name === "start") await import("./start.mjs");
else if (name === "stop") {
  const { stopRunning } = await import("./running.mjs");
  console.log((await stopRunning()) ? "RouteDock has stopped." : "RouteDock is not running.");
  if (existsSync(join(home, ".data", "postgres"))) process.exitCode = run([join(root, "scripts/dev-db.mjs"), "stop"]);
} else if (name === "sync") process.exitCode = tool("sync");
else if (name === "rotate-keys") process.exitCode = tool("keys", "rotate");
else if (name === "version") console.log(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
else {
  if (name !== "help") { console.error(`There is no command "${name}".\n`); process.exitCode = 1; }
  const wide = Math.max(...Object.keys(COMMANDS).map((c) => c.length));
  console.log(`Usage: routedock <command>\n\n${Object.entries(COMMANDS).map(([c, text]) => `  ${c.padEnd(wide)}  ${text}`).join("\n")}\n\nSettings and data: ${home}`);
}
