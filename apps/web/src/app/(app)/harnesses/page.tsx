import type { Metadata } from "next";
import { HarnessesView } from "@/views/harnesses";
export const metadata: Metadata = { title: "Harness Hub" };
export default function Page() { return <HarnessesView />; }
