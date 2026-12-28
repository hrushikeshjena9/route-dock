"use client";
import type { SettingsDto } from "@routedock/contracts";
import Link from "next/link";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/ui/misc";
import { DOCS } from "@/content/docs";
import { useApi } from "@/lib/api";

export function DocView({ slug }: { slug: string }) {
  const s = useApi<SettingsDto>("/api/settings"), d = DOCS.find((x) => x.slug === slug);
  if (!d) return null;
  return (
    <Page title={d.title} description={d.summary}><div className="flex gap-12"><div className="min-w-0 flex-1"><Markdown>{d.body.replaceAll("{{GATEWAY_URL}}", s.data?.gatewayUrl ?? "").replaceAll("{{PUBLIC_URL}}", s.data?.publicUrl ?? "")}</Markdown></div>
      <nav aria-label="Documentation pages" className="hidden w-56 shrink-0 lg:block"><ul className="sticky top-8 space-y-1 text-sm">{DOCS.map((x) => <li key={x.slug}><Link href={`/docs/${x.slug}`} aria-current={x.slug === slug ? "page" : undefined} className="block py-1 text-ink-2 hover:text-ink aria-[current=page]:font-medium aria-[current=page]:text-ink">{x.title}</Link></li>)}</ul></nav></div></Page>
  );
}
