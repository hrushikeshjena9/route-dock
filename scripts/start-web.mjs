// Runs the production build of the web application, in the same layout as the Docker image.
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { startCommand, webEnv } from "./web-env.mjs";
const web = join(import.meta.dirname, "../apps/web"), out = join(web, ".next/standalone/apps/web");
if (!existsSync(join(out, "server.js"))) { console.error(`RouteDock is not prepared yet. Run: ${startCommand}`); process.exit(1); }
// The npm package already has these files in place.
if (existsSync(join(web, ".next/static"))) cpSync(join(web, ".next/static"), join(out, ".next/static"), { recursive: true });
Object.assign(process.env, webEnv());
process.env.NODE_ENV = "production";
process.env.PORT = process.env.ROUTEDOCK_WEB_PORT ?? "3100";
process.env.HOSTNAME = process.env.ROUTEDOCK_WEB_HOST ?? "127.0.0.1";
await import(join(out, "server.js"));
