// Runs the server and the web application together: "dev" with reload, or "start" with the production build.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { home, root, settings, webEnv } from "./web-env.mjs";

const mode = process.argv[2] === "start" ? "start" : "dev";
if (!existsSync(join(home, ".env"))) {
  console.error("There is no .env file yet. Run: npm run setup");
  process.exit(1);
}
const web = { ...process.env, ...webEnv() };
const parts = mode === "start"
  ? [[process.execPath, ["--enable-source-maps", "apps/server/dist/main.mjs"], settings()], [process.execPath, ["scripts/start-web.mjs"], web]]
  : [["npm", ["run", "--silent", "dev:server"], process.env], ["npm", ["run", "--silent", "dev:web"], web]];
const children = parts.map(([command, args, env]) => spawn(command, args, { cwd: root, stdio: "inherit", detached: true, env }));
const running = (c) => { try { process.kill(-c.pid, 0); return true; } catch { return false; } };
const send = (signal) => { for (const c of children) try { process.kill(-c.pid, signal); } catch { /* already gone */ } };
let stopping = false;
/** Ends when both have ended, so that the next start finds the ports free. After ten seconds, or a second Ctrl+C, they are ended at once. */
const stop = async (code = 0) => {
  if (stopping) return;
  stopping = true;
  send("SIGTERM");
  for (let i = 0; i < 100 && children.some(running); i++) await new Promise((r) => setTimeout(r, 100));
  send("SIGKILL");
  process.exit(code);
};
const interrupt = () => { if (stopping) { send("SIGKILL"); process.exit(1); } void stop(); };
for (const c of children) c.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
