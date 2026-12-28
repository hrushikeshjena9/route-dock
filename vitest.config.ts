import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["packages/*/test/**/*.test.ts", "apps/server/test/unit/**/*.test.ts", "tests/**/*.test.ts"], environment: "node" } },
      { test: { name: "integration", include: ["apps/server/test/integration/**/*.test.ts"], environment: "node", globalSetup: ["apps/server/test/integration/global-setup.ts"], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 } },
      { test: { name: "live", include: ["apps/server/test/live/**/*.test.ts"], environment: "node", globalSetup: ["apps/server/test/integration/global-setup.ts"], fileParallelism: false, testTimeout: 900_000, hookTimeout: 60_000 } },
    ],
  },
});
