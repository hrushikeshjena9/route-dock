import type {
  ApiFormat, Capability, Lifecycle, ModelDetailDto, ModelListDto, ModelQuery, ModelSummaryDto, PriceComponent, PriceConditions, PriceDto, PriceUnit, Provenance, ProviderId, ProviderStatusDto, SourceTier, Support,
} from "@routedock/contracts";
import { CAPABILITY_LABELS } from "@routedock/contracts";
import { formatDecimal, parseDecimal } from "@routedock/core";
import type { Prisma } from "@routedock/db";
import { PROVIDERS } from "@routedock/providers";
import { notFound } from "../api";
import type { Ctx } from "../app-context";
import { providerStatuses, UNKNOWN } from "./health";

type Where = Prisma.ModelWhereInput;
const includeFor = (userId: string) => ({
  provider: true, family: true, capabilities: true, prices: { where: { effectiveTo: null } },
  favorites: { where: { userId }, select: { userId: true } }, access: { where: { account: { userId } }, select: { accountId: true }, take: 1 },
}) satisfies Prisma.ModelInclude;
type Row = Prisma.ModelGetPayload<{ include: ReturnType<typeof includeFor> }>;

export const visibleTo = (userId: string): Where => ({ scope: { in: ["global", userId] } });
const money = (d: { toFixed(): string } | null) => (d === null ? null : formatDecimal(parseDecimal(d.toFixed())));

function tokenFilter(token: string): Where {
  const contains = { contains: token, mode: "insensitive" as const };
  const lower = token.toLowerCase();
  const providers = Object.values(PROVIDERS).filter((p) => p.name.toLowerCase().includes(lower) || p.id === lower).map((p) => p.id);
  const capabilities = lower.length < 4 ? [] : Object.entries(CAPABILITY_LABELS).filter(([id, label]) => label.toLowerCase().includes(lower) || id.includes(lower)).map(([id]) => id);
  return {
    OR: [
      { name: contains }, { providerModelId: contains }, { family: { key: contains } },
      ...(providers.length ? [{ providerId: { in: providers } }] : []),
      ...(capabilities.length ? [{ capabilities: { some: { capability: { in: capabilities }, support: "supported" } } }] : []),
      ...(["text", "image", "audio", "video", "embeddings"].includes(lower) ? [{ inputModalities: { has: lower } }, { outputModalities: { has: lower } }] : []),
    ],
  };
}

/** `strict` keeps only models known to match. Otherwise unknown values also pass, but known mismatches never do. */
export function buildWhere(q: ModelQuery, userId: string, strict: boolean, skip: { provider?: boolean; capability?: boolean } = {}): Where {
  const and: Where[] = [visibleTo(userId)];
  if (!q.includeInactive) and.push({ lifecycle: { notIn: ["delisted", "retired"] } });
  for (const t of (q.q ?? "").split(/\s+/).filter(Boolean).slice(0, 8)) and.push(tokenFilter(t));
  if (q.provider.length && !skip.provider) and.push({ providerId: { in: q.provider } });
  if (q.family) and.push({ family: { key: q.family } });
  if (q.inputModality) and.push(strict ? { inputModalities: { has: q.inputModality } } : { OR: [{ inputModalities: { has: q.inputModality } }, { inputModalities: { isEmpty: true } }] });
  if (q.outputModality) and.push(strict ? { outputModalities: { has: q.outputModality } } : { OR: [{ outputModalities: { has: q.outputModality } }, { outputModalities: { isEmpty: true } }] });
  // When sorting by best match, capabilities are wishes and not conditions.
  if (!skip.capability && q.sort !== "match") {
    for (const capability of q.capability) {
      and.push(strict ? { capabilities: { some: { capability, support: "supported" } } } : { capabilities: { none: { capability, support: "unsupported" } } });
    }
  }
  const known = (field: "inputPrice" | "outputPrice" | "contextWindow", condition: Where) => and.push(strict ? condition : { OR: [condition, { [field]: null }] });
  if (q.price === "local") and.push({ providerId: "ollama" });
  if (q.price === "free") and.push({ providerId: { not: "ollama" } }, strict ? { inputPrice: 0, outputPrice: 0 } : { OR: [{ inputPrice: 0, outputPrice: 0 }, { inputPrice: null }, { outputPrice: null }] });
  if (q.price === "paid") and.push({ providerId: { not: "ollama" } }, { OR: [{ inputPrice: { gt: 0 } }, { outputPrice: { gt: 0 } }, ...(strict ? [] : [{ inputPrice: null }])] });
  if (q.maxInputPrice !== undefined) known("inputPrice", { inputPrice: { lte: q.maxInputPrice } });
  if (q.maxOutputPrice !== undefined) known("outputPrice", { outputPrice: { lte: q.maxOutputPrice } });
  if (q.minContext !== undefined) known("contextWindow", { contextWindow: { gte: q.minContext } });
  if (q.favorites) and.push({ favorites: { some: { userId } } });
  if (q.connected) and.push({ access: { some: { account: { userId } } } });
  return { AND: and };
}

const last = { nulls: "last" } as const;
const ORDER: Record<ModelQuery["sort"], Prisma.ModelOrderByWithRelationInput[]> = {
  popular: [{ family: { popularityRank: { sort: "asc", ...last } } }, { popularityRank: { sort: "asc", ...last } }],
  price: [{ blendedPrice: { sort: "asc", ...last } }], context: [{ contextWindow: { sort: "desc", ...last } }], updated: [{ releasedAt: { sort: "desc", ...last } }], match: [], name: [],
};

export async function listModels(ctx: Ctx, userId: string, q: ModelQuery): Promise<ModelListDto> {
  const { db } = ctx;
  const where = buildWhere(q, userId, !q.includeUnknown);
  const include = includeFor(userId);
  const tail: Prisma.ModelOrderByWithRelationInput[] = [{ name: "asc" }, { id: "asc" }];
  const page = async (): Promise<Row[]> => {
    if (q.sort !== "match") return db.model.findMany({ where, include, orderBy: [...ORDER[q.sort], ...tail], skip: q.cursor, take: q.limit });
    const light = await db.model.findMany({ where, select: { id: true, name: true, blendedPrice: true, capabilities: { where: { capability: { in: q.capability }, support: "supported" }, select: { id: true } } } });
    const price = (m: (typeof light)[number]) => (m.blendedPrice === null ? Infinity : Number(m.blendedPrice));
    light.sort((a, b) => b.capabilities.length - a.capabilities.length || (price(a) === price(b) ? 0 : price(a) - price(b)) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
    const ids = light.slice(q.cursor, q.cursor + q.limit).map((m) => m.id);
    const rows = new Map((await db.model.findMany({ where: { id: { in: ids } }, include })).map((r) => [r.id, r]));
    return ids.flatMap((id) => rows.get(id) ?? []);
  };
  const [rows, total, loose, byProvider, byCapability, ranked, statuses] = await Promise.all([
    page(), db.model.count({ where }), q.includeUnknown ? null : db.model.count({ where: buildWhere(q, userId, false) }),
    db.model.groupBy({ by: ["providerId"], where: buildWhere(q, userId, !q.includeUnknown, { provider: true }), _count: { _all: true } }),
    db.modelCapability.groupBy({ by: ["capability"], where: { support: "supported", model: buildWhere(q, userId, !q.includeUnknown, { capability: true }) }, _count: { _all: true } }),
    db.modelFamily.findFirst({ where: { popularityRank: { not: null } }, select: { id: true } }), providerStatuses(ctx, userId),
  ]);
  return {
    items: rows.map((r) => summary(r, statuses, q.capability)), total, hiddenUnknown: loose === null ? 0 : Math.max(0, loose - total),
    nextCursor: q.cursor + rows.length < total ? q.cursor + rows.length : null,
    facets: { provider: Object.fromEntries(byProvider.map((p) => [p.providerId, p._count._all])), capability: Object.fromEntries(byCapability.map((c) => [c.capability, c._count._all])) },
    popularitySource: ranked ? "openrouter" : "none",
  };
}

export function summary(m: Row, statuses: Map<string, ProviderStatusDto>, wanted: Capability[] = []): ModelSummaryDto {
  const p = PROVIDERS[m.providerId as ProviderId];
  const capabilities = Object.fromEntries(m.capabilities.map((c) => [c.capability, c.support])) as Partial<Record<Capability, Support>>;
  const main = m.prices.find((x) => x.component === "input" && !x.conditions) ?? m.prices[0];
  const status = statuses.get(m.providerId) ?? UNKNOWN;
  const { apiFacts: _a, price: _p, listing, ...provenance } = m.provenance as unknown as Record<string, Provenance>;
  return {
    id: m.id, provider: { id: m.providerId, name: p.name, gateway: p.gateway }, modelId: m.providerModelId, gatewayId: `${m.providerId}/${m.providerModelId}`,
    name: m.name, description: m.description, family: m.family?.key ?? null, contextWindow: m.contextWindow, servingContextLength: m.servingContextLength, maxOutputTokens: m.maxOutputTokens,
    inputModalities: m.inputModalities, outputModalities: m.outputModalities, lifecycle: m.lifecycle as Lifecycle, retiresAt: m.retiresAt?.toISOString() ?? null, releasedAt: m.releasedAt?.toISOString() ?? null,
    local: p.local, inputPrice: money(m.inputPrice), outputPrice: money(m.outputPrice),
    priceVariable: m.prices.some((x) => x.component === "input" && x.amountUsd === null), hasConditionalPrice: m.prices.some((x) => x.conditions !== null),
    priceProvenance: main ? { source: main.source as SourceTier, sourceUrl: main.sourceUrl, verifiedAt: main.verifiedAt.toISOString() } : null,
    capabilities, popularityRank: m.popularityRank ?? m.family?.popularityRank ?? null, matchCount: wanted.filter((c) => capabilities[c] === "supported").length,
    favorite: m.favorites.length > 0, accessible: m.access.length > 0,
    // Being listed says nothing about being up, so the provider's status is used, and only while it is fresh.
    availability: m.lifecycle === "retired" || m.lifecycle === "delisted" ? "unavailable" : status.status,
    updatedAt: listing?.verifiedAt ?? m.lastSeenAt.toISOString(), provenance,
  };
}

const priceDto = (x: Row["prices"][number]): PriceDto => ({
  component: x.component as PriceComponent, amountUsd: money(x.amountUsd), unit: x.unit as PriceUnit, conditions: x.conditions as PriceConditions | null,
  effectiveFrom: x.effectiveFrom.toISOString(), effectiveTo: x.effectiveTo?.toISOString() ?? null,
  provenance: { source: x.source as SourceTier, sourceUrl: x.sourceUrl, verifiedAt: x.verifiedAt.toISOString() },
});

export function gatewayFormats(providerId: string): ApiFormat[] {
  if (!PROVIDERS[providerId as ProviderId]?.gateway) return [];
  return ["chat_completions", ...(providerId === "openai" ? ["responses" as const] : []), ...(providerId === "anthropic" ? ["messages" as const] : [])];
}

export async function modelDetails(ctx: Ctx, userId: string, ids: string[]): Promise<ModelDetailDto[]> {
  const rows = await ctx.db.model.findMany({ where: { AND: [visibleTo(userId), { id: { in: ids } }] }, include: { ...includeFor(userId), aliases: true } });
  const statuses = await providerStatuses(ctx, userId);
  const familyIds = rows.flatMap((r) => (r.familyId ? [r.familyId] : []));
  const siblings = familyIds.length ? await ctx.db.model.findMany({ where: { AND: [visibleTo(userId), { familyId: { in: familyIds }, lifecycle: { notIn: ["delisted", "retired"] } }] }, orderBy: { blendedPrice: { sort: "asc", nulls: "last" } } }) : [];
  return ids.flatMap((id) => {
    const m = rows.find((r) => r.id === id);
    if (!m) return [];
    return [{
      ...summary(m, statuses), prices: m.prices.map(priceDto).sort((a, b) => a.component.localeCompare(b.component)),
      capabilityDetails: m.capabilities.map((c) => ({ capability: c.capability as Capability, support: c.support as Support, details: c.details as Record<string, unknown> | null, provenance: { source: c.source as SourceTier, sourceUrl: c.sourceUrl, verifiedAt: c.verifiedAt.toISOString() } })),
      aliases: m.aliases.map((a) => a.alias), docsUrl: null, providerDocsUrl: PROVIDERS[m.providerId as ProviderId].docsUrl,
      siblings: siblings.filter((s) => s.familyId === m.familyId && s.id !== m.id).slice(0, 12).map((s) => ({ id: s.id, providerName: PROVIDERS[s.providerId as ProviderId].name, modelId: s.providerModelId, inputPrice: money(s.inputPrice), outputPrice: money(s.outputPrice) })),
      formats: gatewayFormats(m.providerId), status: statuses.get(m.providerId) ?? UNKNOWN,
    }];
  });
}

export async function modelDetail(ctx: Ctx, userId: string, id: string): Promise<ModelDetailDto> {
  const [m] = await modelDetails(ctx, userId, [id]);
  if (!m) throw notFound("This model");
  await ctx.db.recentModel.upsert({ where: { userId_modelId: { userId, modelId: id } }, create: { userId, modelId: id }, update: { viewedAt: new Date() } });
  return m;
}

export async function priceHistory(ctx: Ctx, userId: string, id: string): Promise<PriceDto[]> {
  if (!(await ctx.db.model.findFirst({ where: { AND: [visibleTo(userId), { id }] }, select: { id: true } }))) throw notFound("This model");
  return (await ctx.db.modelPricing.findMany({ where: { modelId: id }, orderBy: { effectiveFrom: "desc" }, take: 200 })).map(priceDto);
}

export async function modelsByIds(ctx: Ctx, userId: string, ids: string[]): Promise<ModelSummaryDto[]> {
  const rows = await ctx.db.model.findMany({ where: { AND: [visibleTo(userId), { id: { in: ids } }] }, include: includeFor(userId) });
  const statuses = await providerStatuses(ctx, userId);
  return ids.flatMap((id) => { const r = rows.find((x) => x.id === id); return r ? [summary(r, statuses)] : []; });
}

export async function setFavorite(ctx: Ctx, userId: string, modelId: string, on: boolean) {
  if (!on) { await ctx.db.favorite.deleteMany({ where: { userId, modelId } }); return; }
  if (!(await ctx.db.model.findFirst({ where: { AND: [visibleTo(userId), { id: modelId }] }, select: { id: true } }))) throw notFound("This model");
  await ctx.db.favorite.upsert({ where: { userId_modelId: { userId, modelId } }, create: { userId, modelId }, update: {} });
}
