import { join } from "node:path";
import type { NextConfig } from "next";

const root = join(import.meta.dirname, "../..");
export default {
  transpilePackages: ["@routedock/contracts"],
  output: "standalone",
  outputFileTracingRoot: root,
  turbopack: { root },
  poweredByHeader: false,
  headers: async () => [{
    source: "/:path*",
    headers: [
      { key: "X-Content-Type-Options", value: "nosniff" }, { key: "X-Frame-Options", value: "DENY" }, { key: "Referrer-Policy", value: "same-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }, { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    ],
  }],
} satisfies NextConfig;
