import type { Metadata } from "next";
import { PlaygroundView } from "@/views/playground";
export const metadata: Metadata = { title: "Playground" };
export default function Page() { return <PlaygroundView />; }
