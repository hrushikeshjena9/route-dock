import type { FastifyInstance } from "fastify";
import { Readable } from "node:stream";
import { z } from "zod";
import {
  acceptInviteSchema, assignAccountSchema, compareQuerySchema, createAccountSchema, createConnectionSchema, createInviteSchema, createKeySchema, harnessSelectionSchema, modelQuerySchema, playgroundRunSchema, PROVIDER_IDS,
  requestsQuerySchema, resolveReviewSchema, settingsSchema, setupSchema, updateAccountSchema, updateKeySchema, usageQuerySchema,
} from "@routedock/contracts";
import type { SessionDto } from "@routedock/contracts";
import { parseChatRequest } from "@routedock/core";
import { PROVIDERS } from "@routedock/providers";
import type { Access } from "../api";
import { Api, ApiFault, notFound } from "../api";
import type { Ctx } from "../app-context";
import type { Auth, SetupToken } from "../auth";
import { createUser, currentUser } from "../auth";
import { startChat } from "../gateway/chat";
import type { RunSummary } from "../gateway/chat";
import { RateLimiter } from "../gateway/limits";
import * as accounts from "../services/accounts";
import * as activity from "../services/activity";
import * as admin from "../services/admin";
import * as harnesses from "../services/harnesses";
import { runHealthChecks } from "../services/health";
import * as keys from "../services/keys";
import * as models from "../services/models";
import { audit, readSettings, settingsDto, VERSION, writeSettings } from "../services/settings";
import { syncCatalogs } from "../worker";
import { clientSignal, sseHeaders } from "./gateway";

const id = z.object({ id: z.uuid() });
const harnessId = z.object({ id: z.string().max(60) });
const adminOnly: Access = "admin";

export function controlRoutes(app: FastifyInstance, ctx: Ctx, auth: Auth, setup: SetupToken) {
  const api = new Api(app, (req) => currentUser(auth, req));
  const limiter = new RateLimiter();
  const limit = (what: string, userId: string, perMinute: number) => {
    const wait = limiter.take(`${what}:${userId}`, perMinute);
    if (wait) throw new ApiFault(429, "rate_limited", `That was a lot of requests. Try again in ${wait} seconds.`);
  };
  const r = api.route.bind(api) as Api["route"];

  // Session and first start
  r({ method: "GET", path: "/api/session", tag: "Session", summary: "Current user, and whether the first account still has to be created", access: "public", handler: async ({ req }): Promise<SessionDto> => {
    const user = await currentUser(auth, req);
    return { user, setupRequired: user ? false : await setup.required() };
  } });
  r({ method: "POST", path: "/api/setup", tag: "Session", summary: "Create the first administrator", access: "public", body: setupSchema, handler: async ({ body }) => {
    limit("setup", "all", 10);
    if (!(await setup.required())) throw new ApiFault(409, "conflict", "Setup is already finished. Sign in instead.");
    if (!setup.matches(body.token)) throw new ApiFault(403, "wrong_token", "The setup token is not correct. It is printed in the server's log at startup.", { token: "Not correct" });
    setup.clear();
    try { await createUser(auth, { ...body, role: "admin" }); } catch (e) { await setup.announce(); throw e; }
    await audit(ctx, null, "setup", null);
  } });
  r({ method: "POST", path: "/api/invites/accept", tag: "Session", summary: "Create an account from an invitation", access: "public", body: acceptInviteSchema, handler: ({ body }) => { limit("invite", "all", 20); return admin.acceptInvite(ctx, auth, body); } });

  // Models
  r({ method: "GET", path: "/api/models", tag: "Models", summary: "Search, filter and sort models", query: modelQuerySchema, handler: ({ user, query }) => models.listModels(ctx, user.id, query) });
  r({ method: "GET", path: "/api/models/:id", tag: "Models", summary: "One model with the source of every value", params: id, handler: ({ user, params }) => models.modelDetail(ctx, user.id, params.id) });
  r({ method: "GET", path: "/api/models/:id/price-history", tag: "Models", summary: "Current and earlier prices", params: id, handler: ({ user, params }) => models.priceHistory(ctx, user.id, params.id) });
  r({ method: "GET", path: "/api/compare", tag: "Models", summary: "Up to four models side by side", query: compareQuerySchema, handler: ({ user, query }) => models.modelDetails(ctx, user.id, query.ids) });
  r({ method: "PUT", path: "/api/favorites/:id", tag: "Models", summary: "Add a favourite", params: id, handler: async ({ user, params }) => { await models.setFavorite(ctx, user.id, params.id, true); } });
  r({ method: "DELETE", path: "/api/favorites/:id", tag: "Models", summary: "Remove a favourite", params: id, handler: async ({ user, params }) => { await models.setFavorite(ctx, user.id, params.id, false); } });
  r({ method: "PUT", path: "/api/models/:id/account", tag: "Models", summary: "Always use one account for this model", params: id, body: assignAccountSchema, handler: async ({ user, params, body }) => { await accounts.assignModel(ctx, user.id, params.id, body.accountId); } });
  r({ method: "DELETE", path: "/api/models/:id/account", tag: "Models", summary: "Go back to the default account", params: id, handler: async ({ user, params }) => { await accounts.assignModel(ctx, user.id, params.id, null); } });

  // Providers
  r({ method: "GET", path: "/api/providers", tag: "Providers", summary: "Providers with their status", handler: ({ user }) => accounts.listProviders(ctx, user.id) });
  r({ method: "POST", path: "/api/providers/:id/check", tag: "Providers", summary: "Check a provider's status now", params: z.object({ id: z.enum(PROVIDER_IDS) }), handler: async ({ user, params }) => {
    limit("health", user.id, 10);
    if (PROVIDERS[params.id].local) throw new ApiFault(400, "invalid_input", "Test the Ollama connection instead.");
    if (!(await ctx.db.providerAccount.findFirst({ where: { userId: user.id, providerId: params.id } }))) throw new ApiFault(409, "conflict", "Connect an account for this provider first.");
    await runHealthChecks(ctx, params.id);
    return (await accounts.listProviders(ctx, user.id)).find((p) => p.id === params.id);
  } });
  r({ method: "GET", path: "/api/provider-accounts", tag: "Providers", summary: "Connected accounts, without their credentials", handler: ({ user }) => accounts.listAccounts(ctx, user.id) });
  r({ method: "POST", path: "/api/provider-accounts", tag: "Providers", summary: "Connect an account and test it", body: createAccountSchema, handler: ({ user, body }) => { limit("test", user.id, 20); return accounts.createAccount(ctx, user.id, body); } });
  r({ method: "PATCH", path: "/api/provider-accounts/:id", tag: "Providers", summary: "Rename an account or replace its credential", params: id, body: updateAccountSchema, handler: ({ user, params, body }) => { limit("test", user.id, 20); return accounts.updateAccount(ctx, user.id, params.id, body); } });
  r({ method: "DELETE", path: "/api/provider-accounts/:id", tag: "Providers", summary: "Delete an account and its credential", params: id, handler: async ({ user, params }) => { await accounts.deleteAccount(ctx, user.id, params.id); } });
  r({ method: "POST", path: "/api/provider-accounts/:id/test", tag: "Providers", summary: "Test a connection without using tokens", params: id, handler: ({ user, params }) => { limit("test", user.id, 20); return accounts.testAccount(ctx, user.id, params.id); } });
  r({ method: "PUT", path: "/api/provider-accounts/:id/default", tag: "Providers", summary: "Use this account by default", params: id, handler: ({ user, params }) => accounts.setDefaultAccount(ctx, user.id, params.id) });

  // Keys
  r({ method: "GET", path: "/api/keys", tag: "Keys", summary: "API keys, without their secrets", handler: ({ user }) => keys.listKeys(ctx, user.id) });
  r({ method: "POST", path: "/api/keys", tag: "Keys", summary: "Create a key. The full key is returned only here", body: createKeySchema, handler: ({ user, body }) => { limit("keys", user.id, 30); return keys.createKey(ctx, user.id, body); } });
  r({ method: "PATCH", path: "/api/keys/:id", tag: "Keys", summary: "Change limits, or revoke", params: id, body: updateKeySchema, handler: ({ user, params, body }) => keys.updateKey(ctx, user.id, params.id, body) });
  r({ method: "DELETE", path: "/api/keys/:id", tag: "Keys", summary: "Delete a key", params: id, handler: async ({ user, params }) => { await keys.deleteKey(ctx, user.id, params.id); } });

  // Harnesses
  r({ method: "GET", path: "/api/harnesses", tag: "Harnesses", summary: "Coding tools and agent frameworks", handler: () => harnesses.listHarnesses() });
  r({ method: "GET", path: "/api/harnesses/:id", tag: "Harnesses", summary: "One harness", params: harnessId, handler: ({ params }) => harnesses.harnessDto(harnesses.getHarness(params.id)) });
  r({ method: "POST", path: "/api/harnesses/:id/check", tag: "Harnesses", summary: "Compatibility of a harness, model and account", params: harnessId, body: harnessSelectionSchema, handler: ({ user, params, body }) => harnesses.check(ctx, user.id, params.id, body) });
  r({ method: "GET", path: "/api/harnesses/:id/check-models", tag: "Harnesses", summary: "Which of these models can work", params: harnessId, query: z.object({ ids: z.string().transform((v) => v.split(",").filter(Boolean)).pipe(z.array(z.uuid()).max(50)) }), handler: ({ user, params, query }) => harnesses.checkModels(ctx, user.id, params.id, query.ids) });
  r({ method: "POST", path: "/api/harnesses/:id/generate", tag: "Harnesses", summary: "Configuration and steps. Never contains a secret", params: harnessId, body: harnessSelectionSchema, handler: ({ user, params, body }) => harnesses.generate(ctx, user.id, params.id, body) });
  r({ method: "GET", path: "/api/harness-connections", tag: "Harnesses", summary: "Saved connections", handler: ({ user }) => harnesses.listConnections(ctx, user.id) });
  r({ method: "POST", path: "/api/harness-connections", tag: "Harnesses", summary: "Save a connection, with its own key", body: createConnectionSchema, handler: ({ user, body }) => { limit("keys", user.id, 30); return harnesses.createConnection(ctx, user.id, body); } });
  r({ method: "GET", path: "/api/harness-connections/:id", tag: "Harnesses", summary: "One connection", params: id, handler: ({ user, params }) => harnesses.getConnection(ctx, user.id, params.id) });
  r({ method: "GET", path: "/api/harness-connections/:id/setup", tag: "Harnesses", summary: "Generate a saved connection's configuration again", params: id, handler: ({ user, params }) => harnesses.connectionSetup(ctx, user.id, params.id) });
  r({ method: "DELETE", path: "/api/harness-connections/:id", tag: "Harnesses", summary: "Delete a connection, and optionally revoke its key", params: id, query: z.object({ revokeKey: z.enum(["true", "false"]).default("false") }), handler: async ({ user, params, query }) => { await harnesses.deleteConnection(ctx, user.id, params.id, query.revokeKey === "true"); } });
  r({ method: "POST", path: "/api/harness-connections/:id/route-check", tag: "Harnesses", summary: "Send one small request along the same route. Uses a few tokens", params: id, handler: ({ user, params, reply }) => { limit("play", user.id, 60); return harnesses.routeCheck(ctx, user.id, params.id, clientSignal(reply)); } });
  r({ method: "GET", path: "/api/harness-connections/:id/events", tag: "Harnesses", summary: "Server-sent events that report the first request", params: id, handler: async ({ user, params, reply }) => {
    let last = JSON.stringify(await harnesses.getConnection(ctx, user.id, params.id));
    const signal = clientSignal(reply);
    async function* events() {
      yield `data: ${last}\n\n`;
      // Reads the database, so it also works when another process served the request.
      for (let i = 1; i < 900 && !signal.aborted; i++) {
        await new Promise((res) => setTimeout(res, 2000));
        const now = JSON.stringify(await harnesses.getConnection(ctx, user.id, params.id).catch(() => null));
        if (now === "null") return;
        if (now !== last) { last = now; yield `data: ${now}\n\n`; } else if (i % 7 === 0) yield ": keep-alive\n\n";
      }
    }
    return reply.headers(sseHeaders).send(Readable.from(events()));
  } });

  // Activity
  r({ method: "GET", path: "/api/dashboard", tag: "Activity", summary: "Everything on the Overview page", handler: ({ user }) => activity.dashboard(ctx, user.id) });
  r({ method: "GET", path: "/api/usage", tag: "Activity", summary: "Requests, tokens and estimated cost", query: usageQuerySchema, handler: ({ user, query }) => activity.usage(ctx, user.id, query) });
  r({ method: "GET", path: "/api/requests", tag: "Activity", summary: "Recent requests. Never contains prompts or answers", query: requestsQuerySchema, handler: ({ user, query }) => activity.recentRequests(ctx, user.id, query.limit, query.before) });
  r({ method: "POST", path: "/api/playground/run", tag: "Activity", summary: "Stream one answer with the user's own account", body: playgroundRunSchema, handler: async ({ user, body, reply }) => {
    limit("play", user.id, 60);
    const m = await ctx.db.model.findFirst({ where: { AND: [models.visibleTo(user.id), { id: body.modelId }] } });
    if (!m) throw notFound("This model");
    let summary: RunSummary | null = null;
    const chat = parseChatRequest({
      model: `${m.providerId}/${m.providerModelId}`, stream: true, stream_options: { include_usage: true },
      messages: [...(body.system ? [{ role: "system", content: body.system }] : []), ...body.messages.map((x) => ({ role: x.role, content: x.content, ...(x.provider_state ? { routedock: { provider_state: x.provider_state } } : {}) }))],
      max_completion_tokens: body.maxTokens ?? null, temperature: body.temperature ?? null, reasoning_effort: body.reasoningEffort ?? null,
    });
    const run = await startChat(ctx, { userId: user.id, apiKeyId: null, allowedModels: [], pinnedAccountId: null }, chat, { signal: clientSignal(reply), route: "playground", onSummary: (s) => { summary = s; }, ...(body.providerAccountId ? { accountId: body.providerAccountId } : {}) });
    async function* events() {
      yield `event: start\ndata: ${JSON.stringify({ requestId: run.requestId, account: run.target.account.label, dropped: run.dropped, warnings: run.warnings })}\n\n`;
      yield* run.stream();
      if (summary) yield `event: summary\ndata: ${JSON.stringify({ latencyMs: summary.latencyMs, firstTokenMs: summary.firstTokenMs, estimatedCostUsd: summary.estimatedCostUsd, usage: summary.message.usage })}\n\n`;
    }
    return reply.headers(sseHeaders).send(Readable.from(events()));
  } });

  // Settings and administration
  r({ method: "GET", path: "/api/settings", tag: "Settings", summary: "Instance settings", handler: async () => settingsDto(ctx, await readSettings(ctx)) });
  r({ method: "PATCH", path: "/api/settings", tag: "Settings", summary: "Change instance settings", access: adminOnly, body: settingsSchema, handler: async ({ user, body }) => { const s = await writeSettings(ctx, body); await audit(ctx, user.id, "settings.update", null); return settingsDto(ctx, s); } });
  r({ method: "GET", path: "/api/admin/users", tag: "Settings", summary: "Users and open invitations", access: adminOnly, handler: () => admin.listUsers(ctx) });
  r({ method: "DELETE", path: "/api/admin/users/:id", tag: "Settings", summary: "Delete a user and everything they own", access: adminOnly, params: id, handler: async ({ user, params }) => { await admin.deleteUser(ctx, user.id, params.id); } });
  r({ method: "POST", path: "/api/admin/invites", tag: "Settings", summary: "Create an invitation link", access: adminOnly, body: createInviteSchema, handler: ({ user, body }) => admin.createInvite(ctx, user.id, body) });
  r({ method: "GET", path: "/api/admin/reviews", tag: "Settings", summary: "Catalog changes waiting for a decision", access: adminOnly, handler: () => admin.listReviews(ctx) });
  r({ method: "POST", path: "/api/admin/reviews/:id/resolve", tag: "Settings", summary: "Accept, reject or override a change", access: adminOnly, params: id, body: resolveReviewSchema, handler: async ({ user, params, body }) => { await admin.resolveReview(ctx, user.id, params.id, body); } });
  r({ method: "GET", path: "/api/admin/sync", tag: "Settings", summary: "Recent catalog updates", access: adminOnly, handler: () => admin.listSyncRuns(ctx) });
  r({ method: "POST", path: "/api/admin/sync", tag: "Settings", summary: "Update the catalog now", access: adminOnly, handler: async ({ user, reply }) => {
    limit("sync", user.id, 3);
    void syncCatalogs(ctx).catch((e: Error) => ctx.log.error({ reason: e.message }, "catalog sync failed"));
    return reply.code(202).send({ started: true });
  } });
  app.get("/api/openapi.json", async () => api.openapi(VERSION));
}
