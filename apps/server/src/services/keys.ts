import type { z } from "zod";
import type { ApiKeyDto, CreatedKeyDto, createKeySchema, updateKeySchema } from "@routedock/contracts";
import { createApiKey } from "@routedock/crypto";
import type { Prisma } from "@routedock/db";
import { ApiFault, notFound } from "../api";
import type { Ctx } from "../app-context";
import { monthStart } from "../gateway/auth";
import { audit } from "./settings";

const include = { connection: { select: { id: true, harness: { select: { name: true } } } } } satisfies Prisma.APIKeyInclude;
type Row = Prisma.APIKeyGetPayload<{ include: typeof include }>;

const dto = (k: Row, spent: number): ApiKeyDto => ({
  id: k.id, name: k.name, prefix: k.prefix, allowedModels: k.allowedModels, requestsPerMinute: k.requestsPerMinute, monthlyBudgetUsd: k.monthlyBudgetUsd ? Number(k.monthlyBudgetUsd) : null, spentThisMonthUsd: spent,
  expiresAt: k.expiresAt?.toISOString() ?? null, revokedAt: k.revokedAt?.toISOString() ?? null, lastUsedAt: k.lastUsedAt?.toISOString() ?? null, createdAt: k.createdAt.toISOString(),
  connection: k.connection ? { id: k.connection.id, harnessName: k.connection.harness.name } : null,
});

export async function listKeys(ctx: Ctx, userId: string): Promise<ApiKeyDto[]> {
  const [keys, spent] = await Promise.all([
    ctx.db.aPIKey.findMany({ where: { userId }, include, orderBy: { createdAt: "desc" } }),
    ctx.db.usageRecord.groupBy({ by: ["keyRef"], where: { userId, day: { gte: monthStart() } }, _sum: { estimatedCostUsd: true } }),
  ]);
  return keys.map((k) => dto(k, Number(spent.find((s) => s.keyRef === k.id)?._sum.estimatedCostUsd ?? 0)));
}

export async function createKey(ctx: Ctx, userId: string, input: z.infer<typeof createKeySchema>): Promise<CreatedKeyDto> {
  if (input.providerAccountId && !(await ctx.db.providerAccount.findFirst({ where: { id: input.providerAccountId, userId } }))) throw notFound("This account");
  if (input.expiresAt && new Date(input.expiresAt) <= new Date()) throw new ApiFault(400, "invalid_input", "The expiry date is in the past.", { expiresAt: "Choose a date in the future" });
  const { secret, prefix } = createApiKey();
  const k = await ctx.db.aPIKey.create({
    data: {
      userId, name: input.name, prefix, digest: ctx.vault.apiKeyDigests(secret)[0] as string, allowedModels: input.allowedModels, providerAccountId: input.providerAccountId ?? null,
      requestsPerMinute: input.requestsPerMinute, monthlyBudgetUsd: input.monthlyBudgetUsd, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    }, include,
  });
  await audit(ctx, userId, "key.create", k.id);
  return { key: dto(k, 0), secret };
}

async function own(ctx: Ctx, userId: string, id: string) {
  const k = await ctx.db.aPIKey.findFirst({ where: { id, userId } });
  if (!k) throw notFound("This key");
  return k;
}
export async function updateKey(ctx: Ctx, userId: string, id: string, input: z.infer<typeof updateKeySchema>): Promise<ApiKeyDto> {
  const before = await own(ctx, userId, id);
  if (before.revokedAt) throw new ApiFault(409, "conflict", "This key was revoked and cannot be changed.");
  await ctx.db.aPIKey.update({
    where: { id },
    data: {
      ...(input.name ? { name: input.name } : {}), ...(input.allowedModels ? { allowedModels: input.allowedModels } : {}),
      ...(input.requestsPerMinute !== undefined ? { requestsPerMinute: input.requestsPerMinute } : {}), ...(input.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: input.monthlyBudgetUsd } : {}),
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt ? new Date(input.expiresAt) : null } : {}), ...(input.revoked ? { revokedAt: new Date() } : {}),
    },
  });
  if (input.revoked) {
    await ctx.db.reasoningState.deleteMany({ where: { apiKeyId: id } });
    await audit(ctx, userId, "key.revoke", id);
  }
  return (await listKeys(ctx, userId)).find((k) => k.id === id) as ApiKeyDto;
}
export async function deleteKey(ctx: Ctx, userId: string, id: string): Promise<void> {
  await own(ctx, userId, id);
  await ctx.db.aPIKey.delete({ where: { id } });
  await audit(ctx, userId, "key.delete", id);
}
