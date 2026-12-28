import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createToken, safeEqual } from "@routedock/crypto";
import type { SessionUser } from "./api";
import { ApiFault } from "./api";
import type { Ctx } from "./app-context";
import { RateLimiter } from "./gateway/limits";

/** Everything else Better Auth offers is unreachable, sign-up included. */
const ALLOWED = new Set(["POST /sign-in/email", "POST /sign-out", "POST /change-password", "POST /update-user", "POST /revoke-other-sessions"]);

export function createAuth(ctx: Ctx) {
  const secure = ctx.config.ROUTEDOCK_PUBLIC_URL.startsWith("https:");
  return betterAuth({
    appName: "RouteDock", baseURL: ctx.config.ROUTEDOCK_PUBLIC_URL, basePath: "/api/auth", secret: ctx.vault.sessionSecret(),
    database: prismaAdapter(ctx.db, { provider: "postgresql" }), trustedOrigins: [new URL(ctx.config.ROUTEDOCK_PUBLIC_URL).origin],
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12, maxPasswordLength: 128 },
    user: { additionalFields: { role: { type: "string", required: false, input: false, defaultValue: "user" } } },
    session: { expiresIn: 30 * 86_400, updateAge: 86_400 },
    advanced: { useSecureCookies: secure, cookiePrefix: "routedock", database: { generateId: false }, defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure } },
    rateLimit: { enabled: false }, // RouteDock's own limiter below also covers repeated guesses for one address.
    telemetry: { enabled: false }, logger: { level: "error" },
  });
}
export type Auth = ReturnType<typeof createAuth>;

export function webHeaders(req: FastifyRequest): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !k.startsWith(":")) h.set(k, Array.isArray(v) ? v.join(", ") : v);
  return h;
}

export async function currentUser(auth: Auth, req: FastifyRequest): Promise<SessionUser | null> {
  if (!req.headers.cookie) return null;
  const s = await auth.api.getSession({ headers: webHeaders(req) });
  if (!s) return null;
  const u = s.user as typeof s.user & { role?: string };
  return { id: u.id, name: u.name, email: u.email, role: u.role === "admin" ? "admin" : "user" };
}

export async function createUser(auth: Auth, input: { name: string; email: string; password: string; role: "user" | "admin" }): Promise<string> {
  const c = await auth.$context;
  const email = input.email.toLowerCase();
  if (await c.internalAdapter.findUserByEmail(email)) throw new ApiFault(409, "conflict", "An account with this email address already exists.");
  const user = await c.internalAdapter.createUser({ email, name: input.name, emailVerified: false, role: input.role }, { method: "admin" });
  await c.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: await c.password.hash(input.password) });
  return user.id;
}

export function mountAuth(app: FastifyInstance, auth: Auth) {
  const attempts = new RateLimiter();
  app.route({
    method: ["GET", "POST"], url: "/api/auth/*",
    handler: async (req, reply) => {
      const path = `/${(req.params as Record<string, string>)["*"] ?? ""}`;
      if (!ALLOWED.has(`${req.method} ${path}`)) throw new ApiFault(404, "not_found", "Not found.");
      if (path === "/sign-in/email") {
        const email = String((req.body as { email?: unknown } | undefined)?.email ?? "").toLowerCase().slice(0, 254);
        const wait = attempts.take(`email:${email}`, 10) || attempts.take("all", 120);
        if (wait) return reply.code(429).header("retry-after", String(wait)).send({ error: { code: "rate_limited", message: `Too many attempts. Try again in ${wait} seconds.` } });
      }
      const url = new URL(req.url, "http://internal");
      const res = await auth.handler(new Request(url, { method: req.method, headers: webHeaders(req), ...(req.body ? { body: JSON.stringify(req.body) } : {}) }));
      reply.code(res.status);
      for (const [k, v] of res.headers) if (k !== "set-cookie" && k !== "content-length") reply.header(k, v);
      for (const c of res.headers.getSetCookie()) reply.header("set-cookie", c);
      const text = await res.text();
      if (res.status >= 400) {
        const said = (() => { try { return (JSON.parse(text) as { message?: string }).message; } catch { return undefined; } })();
        return reply.send({ error: { code: res.status === 401 ? "wrong_login" : "auth_error", message: res.status === 401 && path === "/sign-in/email" ? "The email address or password is not correct." : (said ?? "The request was refused.") } });
      }
      return reply.send(text);
    },
  });
}

/** Proves that whoever creates the first account can read the server's log. */
export class SetupToken {
  private token: string | null = null;
  constructor(private readonly ctx: Ctx) {}
  async required(): Promise<boolean> { return (await this.ctx.db.user.count()) === 0; }
  async announce(): Promise<void> {
    if (!(await this.required())) return;
    this.token ??= createToken();
    // Printed directly, because the logger would redact it.
    process.stdout.write(`\nRouteDock has no users yet. Create the first administrator here:\n  ${this.ctx.config.ROUTEDOCK_PUBLIC_URL}/setup?token=${this.token}\n\n`);
  }
  get value() { return this.token; }
  matches(candidate: string) { return this.token !== null && safeEqual(candidate, this.token); }
  clear() { this.token = null; }
}
