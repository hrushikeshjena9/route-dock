import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = { title: { default: "RouteDock", template: "%s | RouteDock" }, description: "Every AI model. Every harness. One connection.", robots: { index: false } };
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#ffffff" }, { media: "(prefers-color-scheme: dark)", color: "#171b1d" }] };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The theme is a cookie, so the first paint already has the right colours.
  const theme = (await cookies()).get("theme")?.value;
  return (
    <html lang="en" {...(theme === "light" || theme === "dark" ? { "data-theme": theme } : {})}>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
