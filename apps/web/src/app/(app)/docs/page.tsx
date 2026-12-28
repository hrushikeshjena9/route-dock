import type { Metadata } from "next";
import Link from "next/link";
import { Page as Frame } from "@/components/ui/misc";
import { DOCS } from "@/content/docs";
export const metadata: Metadata = { title: "Documentation" };
export default function Page() {
  return <Frame title="Documentation" description="Written for the version you are running."><ul className="max-w-3xl border-t">{DOCS.map((d) => <li key={d.slug} className="relative border-b py-4"><Link href={`/docs/${d.slug}`} className="font-medium after:absolute after:inset-0 hover:text-accent">{d.title}</Link><p className="text-ink-2">{d.summary}</p></li>)}</ul></Frame>;
}
