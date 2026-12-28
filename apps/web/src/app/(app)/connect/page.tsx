import type { Metadata } from "next";
import { ConnectView } from "@/views/connect";
export const metadata: Metadata = { title: "Connect a harness" };
export default function Page() { return <ConnectView />; }
