import { createHash } from "node:crypto";
import type { z } from "zod";
import type { resolveReviewSchema, ReviewDto, SourceTier, SyncRunDto } from "@routedock/contracts";
import { blendedPrice, formatDecimal, parseDecimal } from "@routedock/core";
import { createToken } from "@routedock/crypto";
import { Prisma } from "@routedock/db";
import type { FieldProvenance } from "@routedock/registry";
import { trust } from "@routedock/registry";
import type { Auth } from "../auth";
import { createUser } from "../auth";
import { ApiFault, notFound } from "../api";
import type { Ctx } from "../app-context";
import { audit } from "./settings";

const text = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function listReviews(ctx: Ctx): Promise<ReviewDto[]> {
  const rows = await ctx.db.modelReview.findMany({ where: { status: "open" }, include: { model: true }, orderBy: { createdAt: "desc" }, take: 200 });
  return rows.map((r) => ({
    id: r.id, model: r.model ? { id: r.model.id, name: r.model.name, provider: r.model.providerId, modelId: r.model.providerModelId } : null, provider: r.providerId, field: r.field, reason: r.reason,
    currentValue: text(r.currentValue), proposedValue: text(r.proposedValue), source: r.source, createdAt: r.createdAt.toISOString(),
  }));
}

export async function resolveReview(ctx: Ctx, userId: string, id: string, input: z.infer<typeof resolveReviewSchema>): Promise<void> {
  const r = await ctx.db.modelReview.findFirst({ where: { id, status: "open" }, include: { model: true } });
  if (!r) throw notFound("This review");
  const now = new Date();
  if (input.action !== "reject") {
    if (r.field === "catalog") {
      if (input.action === "override") throw new ApiFault(400, "invalid_input", "This change can only be accepted or rejected.");
      const remaining = Number(r.proposedValue) || 0;
      const key = `allow-shrink:${r.source === "aggregator" ? `models.dev:${r.providerId}` : `catalog:${r.providerId}`}`;
      await ctx.db.setting.upsert({ where: { key }, create: { key, value: { remaining } }, update: { value: { remaining } } });
    } else if (r.model) {
      const manual = input.action === "override";
      const value = manual ? input.value : r.proposedValue;
      const field = r.field.startsWith("price.") ? "price" : r.field;
      const before = r.model.provenance as unknown as Record<string, FieldProvenance>;
      const tier: SourceTier = manual ? "official_docs" : (r.source as SourceTier);
      const url = manual ? input.sourceUrl : r.sourceUrl;
      const current = before[field];
      // Accepting a less trusted source has to be pinned, or the next sync would undo it.
      const pinned = manual || (current ? trust(tier) > trust(current.source) : false);
      const provenance = { ...before, [field]: { source: tier, sourceUrl: url, verifiedAt: now.toISOString(), ...(pinned ? { pinned: true } : {}) } } as unknown as Prisma.InputJsonValue;
      if (field === "price") {
        const component = r.field.slice(6);
        let amount: string;
        try { amount = formatDecimal(parseDecimal(String(value))); } catch { throw new ApiFault(400, "invalid_input", "Enter the price as a number in US dollars per million tokens.", { value: "Not a number" }); }
        if (amount.startsWith("-")) throw new ApiFault(400, "invalid_input", "A price cannot be negative.", { value: "Negative" });
        const main = { modelId: r.model.id, component, unit: "per_1m_tokens", effectiveTo: null, conditions: { equals: Prisma.AnyNull } };
        const input_ = component === "input" ? amount : r.model.inputPrice?.toFixed() ?? null, output = component === "output" ? amount : r.model.outputPrice?.toFixed() ?? null;
        await ctx.db.$transaction([
          ctx.db.modelPricing.updateMany({ where: main, data: { effectiveTo: now } }),
          ctx.db.modelPricing.create({ data: { modelId: r.model.id, component, unit: "per_1m_tokens", amountUsd: amount, effectiveFrom: now, source: tier, sourceUrl: url, verifiedAt: now } }),
          ctx.db.model.update({ where: { id: r.model.id }, data: { inputPrice: input_, outputPrice: output, blendedPrice: blendedPrice(input_, output), provenance } }),
        ]);
      } else {
        const number = Number(value);
        if (!Number.isInteger(number) || number <= 0) throw new ApiFault(400, "invalid_input", "Enter a whole number of tokens.", { value: "Not a whole number" });
        await ctx.db.model.update({ where: { id: r.model.id }, data: { [field]: number, provenance } });
      }
    }
  }
  await ctx.db.modelReview.update({ where: { id }, data: { status: input.action === "reject" ? "rejected" : "accepted", resolvedAt: now, resolvedBy: userId } });
  await audit(ctx, userId, `review.${input.action}`, id, { field: r.field });
}

export async function listSyncRuns(ctx: Ctx): Promise<SyncRunDto[]> {
  const rows = await ctx.db.syncRun.findMany({ where: { source: { not: { startsWith: "account:" } } }, orderBy: { startedAt: "desc" }, take: 40 });
  return rows.map((r) => ({ ...r, status: r.status as SyncRunDto["status"], startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null }));
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
export async function createInvite(ctx: Ctx, adminId: string, input: { email: string; role: "user" | "admin" }): Promise<{ url: string; expiresAt: string }> {
  const email = input.email.toLowerCase();
  if (await ctx.db.user.findUnique({ where: { email } })) throw new ApiFault(409, "conflict", "This person already has an account.");
  const token = createToken();
  const expiresAt = new Date(Date.now() + 7 * 86_400_000);
  await ctx.db.invite.deleteMany({ where: { email, usedAt: null } });
  await ctx.db.invite.create({ data: { email, role: input.role, tokenHash: hash(token), expiresAt } });
  await audit(ctx, adminId, "invite.create", null, { role: input.role });
  return { url: `${ctx.config.ROUTEDOCK_PUBLIC_URL}/invite?token=${token}`, expiresAt: expiresAt.toISOString() };
}
export async function acceptInvite(ctx: Ctx, auth: Auth, input: { token: string; name: string; password: string }): Promise<{ email: string }> {
  // Claimed first, so two requests cannot use the same invitation.
  const claimed = await ctx.db.invite.updateMany({ where: { tokenHash: hash(input.token), usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  if (!claimed.count) throw new ApiFault(400, "invalid_input", "This invitation is not valid any more. Ask an administrator for a new one.");
  const invite = await ctx.db.invite.findUniqueOrThrow({ where: { tokenHash: hash(input.token) } });
  await createUser(auth, { name: input.name, email: invite.email, password: input.password, role: invite.role === "admin" ? "admin" : "user" });
  return { email: invite.email };
}
export async function listUsers(ctx: Ctx) {
  const [users, invites] = await Promise.all([
    ctx.db.user.findMany({ select: { id: true, name: true, email: true, role: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    ctx.db.invite.findMany({ where: { usedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, email: true, role: true, expiresAt: true } }),
  ]);
  return { users: users.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })), invites: invites.map((i) => ({ ...i, expiresAt: i.expiresAt.toISOString() })) };
}
export async function deleteUser(ctx: Ctx, adminId: string, id: string): Promise<void> {
  if (id === adminId) throw new ApiFault(409, "conflict", "You cannot delete your own account.");
  if (!(await ctx.db.user.deleteMany({ where: { id } })).count) throw notFound("This user");
  await ctx.db.model.deleteMany({ where: { scope: id } });
  await audit(ctx, adminId, "user.delete", id);
}
