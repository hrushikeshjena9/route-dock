import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { GatewayError } from "@routedock/core";
import { redact, Vault } from "@routedock/crypto";
import { createDb } from "@routedock/db";
import { syncProviders } from "@routedock/registry";
import { ApiFault } from "./api";
import type { Ctx } from "./app-context";
import { createAuth, mountAuth, SetupToken } from "./auth";
import type { Auth } from "./auth";
import type { Config } from "./config";
import { HttpClient } from "./net";
import { controlRoutes } from "./routes/control";
import { gatewayRoutes, unknownRoute } from "./routes/gateway";
import { syncHarnesses } from "./services/harnesses";
import { Worker } from "./worker";

export interface Server { app: FastifyInstance; ctx: Ctx; auth: Auth; setup: SetupToken; worker: Worker; close(): Promise<void> }

export async function buildServer(config: Config, options: { writeLog?: (line: string) => void } = {}): Promise<Server> {
  const vault = new Vault(config.ROUTEDOCK_MASTER_KEY, config.ROUTEDOCK_MASTER_KEY_PREVIOUS);
  const db = createDb(config.DATABASE_URL, { max: 15 });
  const http = new HttpClient(config.ROUTEDOCK_ALLOWED_PRIVATE_HOSTS);
  const write = options.writeLog ?? ((line: string) => { process.stdout.write(line); });
  const app = Fastify({
    logger: {
      level: config.ROUTEDOCK_LOG_LEVEL, stream: { write: (line: string) => write(redact(line)) }, redact: { paths: ["*.credential", "*.password", "*.secret", "*.token", "*.authorization", "*.cookie"], censor: "[redacted]" },
      // No headers and no query string: both can hold secrets.
      serializers: { req: (r: { method: string; url: string }) => ({ method: r.method, path: r.url.split("?")[0] }) },
    },
    genReqId: () => randomUUID(), bodyLimit: 32 * 1024 * 1024, trustProxy: config.ROUTEDOCK_TRUST_PROXY, forceCloseConnections: "idle", routerOptions: { maxParamLength: 500 },
  });
  const ctx: Ctx = { config, db, vault, http, log: app.log };
  const auth = createAuth(ctx);
  const setup = new SetupToken(ctx);
  const worker = new Worker(ctx, config.ROUTEDOCK_SYNC_ON_START);
  const role = config.ROUTEDOCK_ROLE;

  app.setErrorHandler((e: Error & { statusCode?: number }, req, reply) => {
    if (e instanceof ApiFault) return reply.code(e.status).send({ error: { code: e.code, message: redact(e.message), ...(e.fields ? { fields: e.fields } : {}) } });
    if (e instanceof GatewayError) return reply.code(e.status === 401 ? 502 : e.status).send(e.toBody(req.id));
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: { code: "invalid_input", message: redact(e.message) } });
    req.log.error({ reason: redact(e.stack ?? e.message) }, "request failed");
    return reply.code(500).send({ error: { code: "internal_error", message: "Something went wrong. The server log has the details." } });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send(req.url.startsWith("/v1") ? unknownRoute(req) : { error: { code: "not_found", message: "Not found." } }));

  app.addHook("onSend", async (_req, reply) => { reply.header("x-content-type-options", "nosniff"); });
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_req, reply) => {
    try {
      // Fails until the newest table exists, so traffic waits for migrations.
      await db.setting.findFirst({ select: { key: true } });
      return { ok: true };
    } catch { return reply.code(503).send({ ok: false }); }
  });

  if (role === "all" || role === "gateway") await app.register((scope) => gatewayRoutes(scope, ctx));
  if (role === "all" || role === "api") {
    const origin = new URL(config.ROUTEDOCK_PUBLIC_URL).origin;
    await app.register(async (scope) => {
      scope.addHook("onRequest", async (req, reply) => {
        reply.header("cache-control", "no-store");
        // Cookies are sent automatically, so a change must come from RouteDock's own pages.
        if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin !== origin) throw new ApiFault(403, "wrong_origin", `This request did not come from ${origin}. Open RouteDock at that address, or correct ROUTEDOCK_PUBLIC_URL.`);
      });
      mountAuth(scope, auth);
      controlRoutes(scope, ctx, auth, setup);
    });
  }
  await syncProviders(db);
  await syncHarnesses(ctx);
  return {
    app, ctx, auth, setup, worker,
    async close() {
      // The port is free at once, also while a catalog update finishes.
      await Promise.race([Promise.all([app.close(), worker.stop()]), new Promise((r) => setTimeout(r, 30_000).unref())]);
      await http.close().catch(() => undefined);
      await db.$disconnect();
    },
  };
}
