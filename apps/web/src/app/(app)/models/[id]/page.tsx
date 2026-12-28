import type { Metadata } from "next";
import { ModelView } from "@/views/model";
export const metadata: Metadata = { title: "Model" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <ModelView id={(await params).id} />; }
