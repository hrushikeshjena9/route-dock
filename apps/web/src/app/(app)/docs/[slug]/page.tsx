import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DOCS } from "@/content/docs";
import { DocView } from "@/views/doc";
type Props = { params: Promise<{ slug: string }> };
const find = async (p: Props["params"]) => { const { slug } = await p; return DOCS.find((d) => d.slug === slug); };
export async function generateMetadata({ params }: Props): Promise<Metadata> { return { title: (await find(params))?.title ?? "Documentation" }; }
export default async function Page({ params }: Props) { const d = await find(params); if (!d) notFound(); return <DocView slug={d.slug} />; }
