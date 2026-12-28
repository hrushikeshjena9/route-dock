import type { Metadata } from "next";
import { InviteView } from "@/views/auth";
export const metadata: Metadata = { title: "Invitation" };
export default function Page() { return <InviteView />; }
