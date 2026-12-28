import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

export class ApiFault extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) { super(message); }
}
export const notFound = (what: string) => new ApiFault(404, "not_found", `${what} was not found.`);
export const conflict = (message: string) => new ApiFault(409, "conflict", message);

export interface SessionUser { id: string; name: string; email: string; role: "user" | "admin" }
export type Access = "public" | "user" | "admin";

interface RouteSpec<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType> {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  summary: string;
  tag: string;
  access?: Access;
  params?: P;
  query?: Q;
  body?: B;
  handler: (c: { user: SessionUser; params: z.infer<P>; query: z.infer<Q>; body: z.infer<B>; req: FastifyRequest; reply: FastifyReply }) => unknown;
}
type Collected = { method: string; path: string; summary: string; tag: string; access: Access; params?: z.ZodType; query?: z.ZodType; body?: z.ZodType };

const KINDS: Record<string, string> = { string: "text", number: "a number", int: "a whole number", boolean: "true or false", array: "a list", object: "a set of values" };
/** Plain words for a failed check. A schema's own message takes precedence over these. */
function explain(i: z.core.$ZodRawIssue): string | undefined {
  if (i.code === "too_small" || i.code === "too_big") {
    const small = i.code === "too_small", limit = String(small ? i.minimum : i.maximum), word = small ? "at least" : "at most";
    if (i.origin === "string") return small && limit === "1" ? "Enter a value" : `Use ${word} ${limit} characters`;
    if (i.origin === "array" || i.origin === "set") return `Choose ${word} ${limit}`;
    return `Must be ${i.inclusive === false ? (small ? "more than" : "less than") : word} ${limit}`;
  }
  if (i.code === "invalid_type") return i.input === undefined ? "This is needed" : `Must be ${KINDS[i.expected] ?? i.expected}`;
  if (i.code === "invalid_value") return `Must be ${i.values.length > 1 ? "one of " : ""}${i.values.map(String).join(", ")}`;
  if (i.code === "invalid_format") return i.format === "url" ? "Must be a full web address, such as http://localhost:11434" : i.format === "uuid" ? "Not a valid ID" : i.format === "email" ? "Not a valid email address" : undefined;
  return undefined;
}
const words = (path: string) => path.replace(/\.\d+/g, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
/** PostgreSQL cannot store this character, and no real input contains it. */
const hasNull = (v: unknown): boolean => (typeof v === "string" ? v.includes("\0") : typeof v === "object" && v !== null && Object.values(v).some(hasNull));

export function parse<T extends z.ZodType>(schema: T | undefined, value: unknown): z.infer<T> {
  if (!schema) return undefined as z.infer<T>;
  if (hasNull(value)) throw new ApiFault(400, "invalid_input", "The input contains a character that is not allowed.");
  const r = schema.safeParse(value ?? {}, { error: explain });
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[i.path.join(".") || "body"] ??= i.message;
  throw new ApiFault(400, "invalid_input", `Check these values. ${[...new Set(Object.entries(fields).map(([k, v]) => `${words(k)}: ${v}`))].join(". ")}.`, fields);
}

/** Registers a route, checks access and input, and collects the OpenAPI description from the same schemas. */
export class Api {
  private readonly routes: Collected[] = [];
  constructor(private readonly app: FastifyInstance, private readonly currentUser: (req: FastifyRequest) => Promise<SessionUser | null>) {}

  route<P extends z.ZodType = z.ZodUndefined, Q extends z.ZodType = z.ZodUndefined, B extends z.ZodType = z.ZodUndefined>(spec: RouteSpec<P, Q, B>) {
    const access = spec.access ?? "user";
    this.routes.push({ ...spec, access });
    this.app.route({
      method: spec.method, url: spec.path,
      handler: async (req, reply) => {
        let user: SessionUser | null = null;
        if (access !== "public") {
          user = await this.currentUser(req);
          if (!user) throw new ApiFault(401, "signed_out", "Sign in to continue.");
          if (access === "admin" && user.role !== "admin") throw new ApiFault(403, "admin_only", "Only administrators can do this.");
        }
        const result = await spec.handler({
          user: user as SessionUser, params: parse(spec.params, req.params), query: parse(spec.query, req.query), body: parse(spec.body, req.body), req, reply,
        });
        if (reply.sent || reply.raw.headersSent) return reply;
        return result === undefined ? reply.code(204).send() : result;
      },
    });
  }

  openapi(version: string) {
    const json = (s: z.ZodType, io: "input" | "output" = "input") => { const { $schema: _, ...rest } = z.toJSONSchema(s, { io, unrepresentable: "any" }) as Record<string, unknown>; return rest; };
    const paths: Record<string, Record<string, unknown>> = {};
    for (const r of this.routes) {
      const props = (s: z.ZodType | undefined, where: "path" | "query") => {
        const schema = s ? (json(s) as { properties?: Record<string, unknown>; required?: string[] }) : {};
        return Object.entries(schema.properties ?? {}).map(([name, sch]) => ({ name, in: where, required: where === "path" || (schema.required?.includes(name) ?? false), schema: sch }));
      };
      (paths[r.path.replace(/:(\w+)/g, "{$1}")] ??= {})[r.method.toLowerCase()] = {
        summary: r.summary, tags: [r.tag], ...(r.access === "public" ? { security: [] } : {}),
        parameters: [...props(r.params, "path"), ...props(r.query, "query")],
        ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: json(r.body) } } } } : {}),
        responses: { 200: { description: "Success" }, 400: { description: "Invalid input" }, 401: { description: "Signed out" } },
      };
    }
    return {
      openapi: "3.1.0", info: { title: "RouteDock control API", version, description: "Used by the RouteDock web interface. Internal until 1.0." },
      components: { securitySchemes: { session: { type: "apiKey", in: "cookie", name: "routedock.session_token" } } }, security: [{ session: [] }], paths,
    };
  }
}
