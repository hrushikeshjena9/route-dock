import type { Metadata } from "next";
import { KeysView } from "@/views/keys";
export const metadata: Metadata = { title: "API Keys" };
export default function Page() { return <KeysView />; }
