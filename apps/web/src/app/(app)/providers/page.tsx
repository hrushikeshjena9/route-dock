import type { Metadata } from "next";
import { ProvidersView } from "@/views/providers";
export const metadata: Metadata = { title: "Providers" };
export default function Page() { return <ProvidersView />; }
