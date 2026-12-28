import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

export const EMAIL = "ada@example.com", PASSWORD = "correct horse battery";
/** Accepted by the mock providers only. */
export const MOCK_KEY = "test-key-1234567890";
export const GATEWAY = "http://localhost:4199";

/** Fails on any browser error, including a blocked script. A 4xx answer that a test provokes can be allowed. */
export function watch(page: Page, allow: RegExp = /$^/) {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !allow.test(m.text())) problems.push(m.text()); });
  page.on("pageerror", (e) => problems.push(e.message));
  return () => expect(problems).toEqual([]);
}
export async function accessible(page: Page, name: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${name}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.html.slice(0, 140)).join(" | ")}`)).toEqual([]);
}
export async function connectProvider(page: Page, id: string, key = MOCK_KEY) {
  await page.goto(`/providers?connect=${id}`);
  if (id === "ollama") await page.getByLabel("Address").fill("http://127.0.0.1:4298/ollama"); else await page.getByLabel("API key", { exact: true }).fill(key);
  await page.getByRole("button", { name: "Connect and test" }).click();
}
