import type { SettingsDto } from "@routedock/contracts";
import type { Ctx } from "../app-context";

export const VERSION = "0.1.0";
type Stored = Pick<SettingsDto, "healthCheckMinutes" | "catalogSyncHours" | "retentionDays">;
export const DEFAULTS: Stored = { healthCheckMinutes: 15, catalogSyncHours: 6, retentionDays: 30 };

export async function readSettings(ctx: Ctx): Promise<Stored> {
  const row = await ctx.db.setting.findUnique({ where: { key: "instance" } });
  return { ...DEFAULTS, ...((row?.value ?? {}) as Partial<Stored>) };
}
export async function writeSettings(ctx: Ctx, change: Partial<{ [K in keyof Stored]: Stored[K] | undefined }>): Promise<Stored> {
  const next = { ...(await readSettings(ctx)), ...Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)) } as Stored;
  await ctx.db.setting.upsert({ where: { key: "instance" }, create: { key: "instance", value: { ...next } }, update: { value: { ...next } } });
  return next;
}
export const settingsDto = (ctx: Ctx, s: Stored): SettingsDto => ({
  ...s, gatewayUrl: ctx.config.ROUTEDOCK_GATEWAY_URL, publicUrl: ctx.config.ROUTEDOCK_PUBLIC_URL, reasoningCache: ctx.config.ROUTEDOCK_REASONING_CACHE, version: VERSION,
});
export async function audit(ctx: Ctx, userId: string | null, action: string, target: string | null, detail?: Record<string, string | number | boolean | null>) {
  await ctx.db.auditLog.create({ data: { userId, action, target, ...(detail ? { detail } : {}) } });
}
