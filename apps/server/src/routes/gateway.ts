import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Readable } from "node:stream";
import type { ProviderId } from "@routedock/contracts";
import { GatewayError, parseChatRequest } from "@routedock/core";
import { redact } from "@routedock/crypto";
import type { Ctx } from "../app-context";
import { authenticate } from "../gateway/auth";
import { startChat } from "../gateway/chat";
import { RateLimiter } from "../gateway/limits";
import { gatewayModels } from "../gateway/list";
import { passThrough, routeError } from "../gateway/passthrough";

/** Aborts when the client goes away before the answer is finished. */
export function clientSignal(reply: FastifyReply): AbortSignal {
  const c = new AbortController();
  reply.raw.once("close", () => { if (!reply.raw.writableFinished) c.abort(new Error("client closed")); });
  return c.signal;
}
export const sseHeaders = { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" };

const providerOf = (req: FastifyRequest): ProviderId => (req.url.startsWith("/v1/messages") ? "anthropic" : "openai");
export const unknownRoute = (req: FastifyRequest) => routeError(providerOf(req), new GatewayError("invalid_request", `${req.method} ${req.url.split("?")[0]} is not part of this API.`), req.id);

export async function gatewayRoutes(app: FastifyInstance, ctx: Ctx) {
  const limiter = new RateLimiter();
  // Bodies are kept as bytes, because the pass-through routes must forward them unchanged.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  app.addHook("onRequest", async (req, reply) => { reply.header("x-request-id", req.id); });
  app.setErrorHandler((e: Error & { statusCode?: number }, req, reply) => {
    const error = e instanceof GatewayError ? e
      : e.statusCode && e.statusCode < 500 ? new GatewayError("invalid_request", e.statusCode === 413 ? "The request is larger than 32 MB." : e.message)
        : new GatewayError("internal_error", "Something went wrong inside RouteDock. The server log has the details.");
    if (error.code === "internal_error") ctx.log.error({ requestId: req.id, reason: redact(e.stack ?? e.message) }, "gateway failure");
    if (error.details.retryAfter) reply.header("retry-after", error.details.retryAfter);
    return reply.code(e.statusCode === 413 ? 413 : error.status).send(routeError(providerOf(req), error, req.id));
  });

  app.post("/v1/chat/completions", async (req, reply) => {
    const caller = await authenticate(ctx, limiter, req.headers);
    let body: unknown;
    try { body = JSON.parse((req.body as Buffer | undefined)?.toString("utf8") ?? ""); } catch { throw new GatewayError("invalid_request", "The request body is not valid JSON."); }
    const chat = parseChatRequest(body);
    const run = await startChat(ctx, caller, chat, { signal: clientSignal(reply), route: "/v1/chat/completions", requestId: req.id });
    reply.headers(run.headers);
    if (!chat.stream) return reply.send(await run.complete());
    return reply.headers(sseHeaders).send(Readable.from(run.stream()));
  });
  const pass = (path: string, provider: "openai" | "anthropic", upstream: string, logged: boolean) => app.post(path, async (req, reply) => {
    const caller = await authenticate(ctx, limiter, req.headers, logged);
    return passThrough(ctx, req, reply, caller, { provider, path: upstream, logged }, clientSignal(reply));
  });
  pass("/v1/responses", "openai", "/responses", true);
  pass("/v1/messages", "anthropic", "/messages", true);
  pass("/v1/messages/count_tokens", "anthropic", "/messages/count_tokens", false);
  app.get("/v1/models", async (req) => gatewayModels(ctx, await authenticate(ctx, limiter, req.headers, false)));
  app.get("/v1/models/*", async (req) => gatewayModels(ctx, await authenticate(ctx, limiter, req.headers, false), (req.params as Record<string, string>)["*"] ?? ""));
}
