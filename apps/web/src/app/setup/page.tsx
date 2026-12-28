import type { Metadata } from "next";
import { SetupView } from "@/views/auth";
export const metadata: Metadata = { title: "Setup" };
export default function Page() { return <SetupView />; }
