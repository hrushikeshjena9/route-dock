import type { Metadata } from "next";
import { SignInView } from "@/views/auth";
export const metadata: Metadata = { title: "Sign in" };
export default function Page() { return <SignInView />; }
