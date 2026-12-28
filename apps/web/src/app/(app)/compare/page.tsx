import type { Metadata } from "next";
import { CompareView } from "@/views/compare";
export const metadata: Metadata = { title: "Compare" };
export default function Page() { return <CompareView />; }
