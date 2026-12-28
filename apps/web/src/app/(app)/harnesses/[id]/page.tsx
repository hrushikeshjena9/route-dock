import type { Metadata } from "next";
import { HarnessView } from "@/views/harnesses";
export const metadata: Metadata = { title: "Harness" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <HarnessView id={(await params).id} />; }
