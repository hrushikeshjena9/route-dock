import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e", outputDir: "test-results/browser", fullyParallel: false, timeout: 60_000, expect: { timeout: 10_000 }, workers: 1, retries: process.env["CI"] ? 1 : 0, reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: "http://localhost:3199", trace: "retain-on-failure" },
  projects: [
    { name: "setup", testMatch: /setup\.ts/ },
    { name: "desktop", testMatch: /.*\.spec\.ts/, dependencies: ["setup"], use: { ...devices["Desktop Chrome"], storageState: "test-results/.session.json" } },
  ],
  webServer: [
    { command: "node --import tsx e2e/stack.ts", url: "http://localhost:4199/readyz", reuseExistingServer: false, gracefulShutdown: { signal: "SIGTERM", timeout: 5000 }, timeout: 90_000 },
    { command: "node e2e/web.mjs", url: "http://localhost:3199/icon.svg", reuseExistingServer: false, timeout: 60_000 },
  ],
});
