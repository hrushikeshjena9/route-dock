"use client";
import type { AccountStatus, Availability, Capability, ConnectionDto, HarnessDto, ModelSummaryDto, Provenance, ProviderStatusDto } from "@routedock/contracts";
import { CAPABILITY_LABELS } from "@routedock/contracts";
import { AudioLines, BadgeCheck, Braces, Brain, CircleCheck, CircleDashed, CircleX, Code, Eye, ImagePlus, LockOpen, Mic, Radio, Scale, Star, TriangleAlert, Wrench } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { api, useChange } from "@/lib/api";
import { ago, day, isVerified, priceText, SOURCE_LABELS } from "@/lib/format";
import { useCompare } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { HoverInfo, Tip } from "./ui/overlay";
import { Badge } from "./ui/misc";

const STATUS: Record<Availability, { label: string; icon: LucideIcon; ink: string }> = {
  operational: { label: "Operational", icon: CircleCheck, ink: "text-ok" }, degraded: { label: "Degraded", icon: TriangleAlert, ink: "text-warn" },
  unavailable: { label: "Unavailable", icon: CircleX, ink: "text-bad" }, unknown: { label: "Unknown", icon: CircleDashed, ink: "text-ink-2" },
};
export function StatusLabel({ status, text, className }: { status: Availability; text?: string; className?: string }) {
  const s = STATUS[status];
  return <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}><s.icon aria-hidden className={cn("size-3.5", s.ink)} />{text ?? s.label}</span>;
}
export const StatusIcon = ({ status }: { status: Availability }) => { const s = STATUS[status]; return <Tip text={status === "unknown" ? "Status unknown: no recent check" : s.label}><span role="img" aria-label={s.label}><s.icon aria-hidden className={cn("size-4", s.ink)} /></span></Tip>; };
export const Status = ({ status }: { status: ProviderStatusDto }) => (
  <HoverInfo label="Status" hint="Show how this was checked" className="underline decoration-dotted decoration-line-strong underline-offset-4" content={
    <div className="space-y-1.5"><p className="font-medium">{STATUS[status.status].label}</p><p>{status.detail ?? "There has been no recent check, so RouteDock does not claim a status."}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-ink-2"><dt>Checked</dt><dd>{ago(status.checkedAt)}</dd><dt>Last success</dt><dd>{ago(status.lastSuccessAt)}</dd>{status.latencyMs !== null && <><dt>Response time</dt><dd>{status.latencyMs} ms</dd></>}{status.rateLimitedAt && <><dt>Rate limited</dt><dd>{ago(status.rateLimitedAt)}</dd></>}</dl></div>
  }><StatusLabel status={status.status} /></HoverInfo>
);

/** A value with its source and date. Verified values have a solid line, community values a dotted one. */
export function Sourced({ p, children, label, mark }: { p: Provenance | null | undefined; children: ReactNode; label: string; mark?: boolean }) {
  if (!p) return <span className="text-ink-2">{children}</span>;
  const ok = isVerified(p.source);
  return (
    <HoverInfo label={label} hint="Show source" className={cn("underline underline-offset-4", ok ? "decoration-line-strong" : "decoration-line-strong decoration-dotted")} content={
      <div className="space-y-1.5">
        <p className="flex items-center gap-1.5 font-medium">{ok ? <BadgeCheck aria-hidden className="size-4 text-ok" /> : <CircleDashed aria-hidden className="size-4 text-ink-2" />}{ok ? "Verified" : "Community data"}</p>
        <p>{SOURCE_LABELS[p.source]}</p><p className="text-ink-2">Last confirmed {day(p.verifiedAt)}</p>
        {p.sourceUrl && <a href={p.sourceUrl} target="_blank" rel="noreferrer noopener" className="block break-all text-accent underline underline-offset-2">{p.sourceUrl.replace(/^https:\/\//, "")}</a>}
      </div>
    }>{children}{mark && (ok ? <BadgeCheck aria-hidden className="ml-1 inline size-3.5 -translate-y-px text-ok" /> : <CircleDashed aria-hidden className="ml-1 inline size-3.5 -translate-y-px text-ink-2" />)}</HoverInfo>
  );
}
export const Price = ({ m, which, mark }: { m: ModelSummaryDto; which: "inputPrice" | "outputPrice"; mark?: boolean }) => {
  const text = priceText(m, m[which]);
  if (m[which] === null) return <span className="text-ink-2">{text}</span>;
  return <Sourced p={m.priceProvenance} label={which === "inputPrice" ? "Input price" : "Output price"} mark={mark ?? false}>{text}{m.hasConditionalPrice && <Tip text="The price depends on conditions such as prompt length or time of day. Open the model to see them."><sup className="ml-0.5 text-ink-2">*</sup></Tip>}</Sourced>;
};

export const CAPABILITY_ICONS: Record<Capability, LucideIcon> = { tools: Wrench, structured_output: Braces, streaming: Radio, reasoning: Brain, vision: Eye, audio_input: Mic, audio_output: AudioLines, image_generation: ImagePlus, open_weights: LockOpen, coding: Code };
export function CapabilityIcons({ m }: { m: ModelSummaryDto }) {
  const has = (Object.keys(CAPABILITY_ICONS) as Capability[]).filter((c) => c !== "streaming" && m.capabilities[c] === "supported");
  if (!has.length) return <span className="text-ink-2">{Object.keys(m.capabilities).length ? "None listed" : "Unknown"}</span>;
  return <ul className="flex flex-wrap gap-x-1.5 gap-y-1 text-ink-2">{has.map((c) => { const Icon = CAPABILITY_ICONS[c]; return <li key={c}><Tip text={CAPABILITY_LABELS[c]}><span role="img" aria-label={CAPABILITY_LABELS[c]} className="block"><Icon aria-hidden className="size-4" /></span></Tip></li>; })}</ul>;
}
export const SupportValue = ({ value }: { value: "supported" | "unsupported" | "unknown" | undefined }) =>
  value === "supported" ? <span className="inline-flex items-center gap-1.5"><CircleCheck aria-hidden className="size-4 text-ok" />Yes</span>
    : value === "unsupported" ? <span className="inline-flex items-center gap-1.5"><CircleX aria-hidden className="size-4 text-ink-2" />No</span> : <span className="inline-flex items-center gap-1.5 text-ink-2"><CircleDashed aria-hidden className="size-4" />Unknown</span>;

export function FavoriteButton({ m, size = "icon" }: { m: { id: string; name: string; favorite: boolean }; size?: "icon" | "md" }) {
  const change = useChange(() => api(m.favorite ? "DELETE" : "PUT", `/api/favorites/${m.id}`), { refresh: ["/api/models", "/api/dashboard"] });
  const on = change.isPending ? !m.favorite : m.favorite;
  return <Button variant={size === "icon" ? "ghost" : "outline"} size={size} aria-pressed={on} {...(size === "icon" ? { "aria-label": `Favourite ${m.name}` } : {})} onClick={() => change.mutate(undefined)}><Star className={on ? "fill-current text-warn" : ""} />{size !== "icon" && "Favourite"}</Button>;
}
export function CompareButton({ m }: { m: { id: string; name: string } }) {
  const compare = useCompare();
  const on = compare.has(m.id);
  return <Button aria-pressed={on} onClick={() => compare.toggle(m)}><Scale />{on ? "Remove from comparison" : "Add to comparison"}</Button>;
}
export const LifecycleBadge = ({ m }: { m: Pick<ModelSummaryDto, "lifecycle" | "retiresAt"> }) =>
  m.lifecycle === "active" ? null : <Badge tone={m.lifecycle === "preview" ? "plain" : "warn"}>{{ preview: "Preview", deprecated: m.retiresAt ? `Retires ${day(m.retiresAt)}` : "Deprecated", retired: "Retired", delisted: "No longer listed", active: "" }[m.lifecycle]}</Badge>;

export const ACCOUNT_STATUS: Record<AccountStatus, { label: string; status: Availability }> = { connected: { label: "Connected", status: "operational" }, needs_attention: { label: "Needs attention", status: "degraded" }, not_tested: { label: "Not tested", status: "unknown" } };
export function AccountState({ status }: { status: AccountStatus }) {
  const s = STATUS[ACCOUNT_STATUS[status].status];
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><s.icon aria-hidden className={cn("size-3.5", s.ink)} />{ACCOUNT_STATUS[status].label}</span>;
}
export const SUPPORT_LEVELS: Record<HarnessDto["support"], { label: string; tone: "ok" | "accent" | "warn" | "plain" | "bad"; text: string }> = {
  full: { label: "Full setup", tone: "accent", text: "RouteDock writes the complete configuration." }, guided: { label: "Guided setup", tone: "accent", text: "RouteDock lists the values to enter in the tool's own settings." },
  limited: { label: "Limited", tone: "warn", text: "Works only under the conditions listed below." }, legacy: { label: "Legacy", tone: "warn", text: "The configuration still works, but the project is no longer developed." }, unsupported: { label: "Not supported", tone: "plain", text: "This tool cannot be connected." },
};
export const CONNECTION_STATUS: Record<ConnectionDto["status"], { label: string; status: Availability; text: string }> = {
  working: { label: "Working", status: "operational", text: "A request from this harness has arrived." }, waiting: { label: "Waiting for first request", status: "unknown", text: "RouteDock has not seen a request with this key yet." },
  key_revoked: { label: "Key revoked", status: "unavailable", text: "The key of this connection no longer works." }, direct: { label: "Direct, not monitored", status: "unknown", text: "Requests go straight to the provider, so RouteDock cannot see them." },
};
