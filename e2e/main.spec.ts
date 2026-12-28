import { expect, test } from "@playwright/test";
import { accessible, connectProvider, EMAIL, GATEWAY, MOCK_KEY, PASSWORD, watch } from "./helpers";

// One worker runs these in order. The first test connects the providers that later ones use.

test("providers: a wrong key is explained and can be replaced, and is never shown", async ({ page }) => {
  const clean = watch(page);
  await connectProvider(page, "openai", "wrong-key-987654");
  await expect(page.getByRole("dialog")).toContainText("OpenAI did not accept this key");
  await page.getByRole("button", { name: "Close" }).last().click();
  await expect(page.getByText("Needs attention")).toBeVisible();
  await page.getByRole("button", { name: "More actions for Personal" }).click();
  await page.getByRole("menuitem", { name: "Edit or replace key" }).click();
  await expect(page.getByLabel("New API key")).toHaveValue("");
  await page.getByLabel("New API key").fill(MOCK_KEY);
  await page.getByRole("button", { name: "Save and test" }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByText("Key ending in 7890")).toBeVisible();
  expect(await page.content()).not.toContain(MOCK_KEY);
  for (const p of ["anthropic", "deepseek", "ollama"]) { await connectProvider(page, p); await expect(page.getByRole("dialog")).toContainText("is connected"); }
  clean();
});

test("models: search, filter, unknown values, address and favourites", async ({ page }) => {
  const clean = watch(page);
  await page.goto("/models");
  const rows = page.getByRole("table").getByRole("row");
  await expect(rows.filter({ hasText: "Mock GPT" })).toBeVisible();
  await expect(rows.filter({ hasText: "Gemini Mock" })).toContainText("Unknown");
  await page.getByRole("checkbox", { name: "Tool calling" }).click();
  await expect(page).toHaveURL(/capability=tools/);
  await expect(page.getByText(/hidden because/)).toBeVisible();
  await expect(rows.filter({ hasText: "Gemini Mock" })).toHaveCount(0);
  await page.getByRole("button", { name: "Include them" }).click();
  await expect(rows.filter({ hasText: "Gemini Mock" })).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Tool calling" })).toBeChecked();
  await page.getByRole("button", { name: "Clear all filters" }).click();
  await page.getByRole("radio", { name: "Free" }).click();
  await expect(page, "a filter chosen right after clearing does not bring the old ones back").toHaveURL(/\/models\?price=free$/);
  await expect(page.getByText("No model matches")).toBeVisible();
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await page.getByLabel("Search models").fill("anthropic claude");
  await expect(rows.filter({ hasText: "Claude Mock" })).toBeVisible();
  await expect(rows.filter({ hasText: "Mock GPT" })).toHaveCount(0);
  await page.getByRole("button", { name: "Favourite Claude Mock" }).click();
  await expect(page.getByRole("button", { name: "Favourite Claude Mock" })).toHaveAttribute("aria-pressed", "true");
  clean();
});

test("models: every value names its source, by keyboard too", async ({ page }) => {
  await page.goto("/models?q=mock-gpt&provider=openai");
  const price = page.getByRole("row", { name: /Mock GPT/ }).getByRole("button", { name: /^Input price: \$2\b/ });
  await price.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("The provider's documentation, checked by a person")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "example.com/docs" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(price).toBeFocused();
});

test("comparison and cost", async ({ page }) => {
  const clean = watch(page);
  await page.goto("/models");
  for (const n of ["Mock GPT", "Claude Mock", "DeepSeek Mock"]) await page.getByRole("checkbox", { name: `Compare ${n}`, exact: true }).click();
  await page.getByRole("link", { name: "Compare 3 models" }).click();
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveCount(3);
  await expect(table.getByRole("row", { name: /Context window/ })).toContainText("1M");
  await expect(table.getByRole("row", { name: /Context window/ }).getByText("Best")).toHaveCount(1);
  // One of the prices depends on the time of day, so none may be called the best.
  await expect(table.getByRole("row", { name: /Input, per 1M/ }).getByText("Best")).toHaveCount(0);
  await page.getByLabel("Input tokens").fill("1000000");
  await page.getByLabel("Output tokens").fill("0");
  await expect(page.getByText("$0.15 to $0.30, depending on the time of day")).toBeVisible();
  await page.getByRole("button", { name: "Remove DeepSeek Mock" }).click();
  await expect(table.getByRole("row", { name: /Input, per 1M/ }).getByText("Best")).toHaveCount(1);
  clean();
});

test("harness: from model page to a confirmed connection, with no secret in the configuration", async ({ page, request }) => {
  const clean = watch(page);
  await page.goto("/models?q=mock-gpt&provider=openai");
  await page.getByRole("link", { name: "Mock GPT" }).click();
  await page.getByRole("link", { name: "Connect Model" }).first().click();
  await page.getByRole("button", { name: "Claude Code" }).click();
  await expect(page.getByText("This combination does not work")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create key and continue" })).toHaveCount(0);
  await page.getByRole("region", { name: "Harness" }).getByRole("button", { name: "Change" }).click();
  await expect(page.getByRole("button", { name: /Roo Code/ })).toBeDisabled();
  await page.getByRole("button", { name: "OpenCode" }).click();
  await expect(page.getByText("This combination should work")).toBeVisible();
  await page.getByRole("button", { name: "Create key and continue" }).click();
  const secret = await page.locator("code.select-all").innerText();
  expect(secret).toMatch(/^rdk_/);
  for (const block of await page.locator("pre").allInnerTexts()) expect(block).not.toContain(secret.slice(4, 16));
  await expect(page.getByText("Waiting for the first request from OpenCode")).toBeVisible();
  await page.getByRole("button", { name: "Check the route" }).click();
  await expect(page.getByText(/RouteDock reached Mock GPT/)).toBeVisible();
  await expect(page.getByText("Waiting for the first request from OpenCode")).toBeVisible();
  const r = await request.post(`${GATEWAY}/v1/chat/completions`, { headers: { authorization: `Bearer ${secret}` }, data: { model: "openai/mock-gpt", messages: [{ role: "user", content: "Hi" }] } });
  expect(r.status()).toBe(200);
  await expect(page.getByText("OpenCode is connected. Its first request has arrived.")).toBeVisible();
  await page.goto("/harnesses");
  await expect(page.getByText("Working", { exact: true })).toBeVisible();
  await page.goto("/keys");
  expect(await page.content()).not.toContain(secret);
  clean();
});

test("playground: two models at once, options that are left out, errors and stop", async ({ page }) => {
  const clean = watch(page, /status of (4\d\d|502)/);
  await page.goto("/playground");
  await page.getByRole("main").getByRole("button", { name: "Add model" }).last().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Mock GPT/ }).click();
  await page.getByRole("button", { name: "Add model" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /^Claude Mock/ })).toBeVisible();
  await page.keyboard.press("Escape");
  const prompt = page.getByLabel("Prompt");
  await prompt.fill("[[think]] Hello");
  await page.getByRole("button", { name: "Add model" }).click();
  // Sending in the same moment as adding a model must not leave the new model out.
  await page.getByRole("dialog").getByRole("button", { name: /^Claude Mock/ }).evaluate((b) => {
    interface Clickable { textContent: string; click(): void }
    const { document } = globalThis as unknown as { document: { querySelectorAll(s: string): Iterable<Clickable> } };
    const send = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Send");
    (b as unknown as Clickable).click();
    if (!send) throw new Error("no Send button"); send.click();
  });
  for (const n of ["Mock GPT", "Claude Mock"]) { const a = page.getByRole("region", { name: `Answer from ${n}` }); await expect(a).toContainText("Héllo 🌍 from the mock."); await expect(a).toContainText("Est. cost$"); }
  await prompt.fill("[[status:402]]");
  await prompt.press("Enter");
  await expect(page.getByRole("region", { name: "Answer from Mock GPT" }).last().getByRole("alert")).toBeVisible();
  await prompt.fill("[[slow]] go");
  await prompt.press("Enter");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText(/^Stopped\./).first()).toBeVisible();
  clean();
});

test("keys: shown once, then revoked", async ({ page, request }) => {
  const clean = watch(page);
  await page.goto("/keys");
  await page.getByRole("button", { name: "Create key" }).click();
  await page.getByLabel("Name").fill("Script");
  await page.getByLabel("Requests per minute").fill("5");
  await page.getByRole("dialog").getByRole("button", { name: "Create key" }).click();
  const secret = await page.locator("code.select-all").innerText();
  const models = () => request.get(`${GATEWAY}/v1/models`, { headers: { authorization: `Bearer ${secret}` } });
  expect((await models()).status()).toBe(200);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Actions for Script" }).click();
  await page.getByRole("menuitem", { name: "Revoke" }).click();
  await page.getByRole("button", { name: "Revoke key" }).click();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  expect((await models()).status()).toBe(401);
  clean();
});

test("command menu, documentation and theme", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("Find a page, model or harness").fill("codex");
  await page.getByRole("option", { name: "OpenAI Codex CLI" }).click();
  await expect(page.getByRole("heading", { name: /Codex/ })).toBeVisible();
  await page.goto("/docs/api");
  await expect(page.getByText(`${GATEWAY}/v1`).first()).toBeVisible();
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Dark" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("radio", { name: "Follow system" }).click();
});

test("an administrator invites someone, who sees none of the administrator's things", async ({ page, browser }) => {
  await page.goto("/settings?tab=people");
  await page.getByLabel("Email address").fill("ben@example.com");
  await page.getByRole("button", { name: "Create link" }).click();
  const link = await page.getByText(/\/invite\?token=/).innerText();
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } }), ben = await context.newPage();
  await ben.goto(link);
  await ben.getByLabel("Name").fill("Ben");
  await ben.getByLabel("Password").fill(PASSWORD);
  await ben.getByRole("button", { name: "Create account" }).click();
  await expect(ben.getByRole("heading", { name: "Overview" })).toBeVisible();
  await ben.goto("/providers");
  await expect(ben.getByText("No provider connected")).toBeVisible();
  await ben.goto("/settings?tab=people");
  await expect(ben.getByRole("tab")).toHaveCount(0);
  await ben.getByRole("button", { name: /Ben ben@example/ }).click();
  await ben.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(ben).toHaveURL(/sign-in/);
  await ben.goto("/keys");
  await expect(ben).toHaveURL(/sign-in\?next=%2Fkeys/);
  await ben.getByLabel("Email address").fill(EMAIL);
  await ben.getByLabel("Password").fill("not the password");
  await ben.getByRole("button", { name: "Sign in" }).click();
  await expect(ben.getByRole("alert").first()).toContainText("not correct");
  await ben.goto("/sign-in?next=//evil.example/");
  await ben.getByLabel("Email address").fill(EMAIL);
  await ben.getByLabel("Password").fill(PASSWORD);
  await ben.getByRole("button", { name: "Sign in" }).click();
  await expect(ben.getByRole("heading", { name: "Overview" })).toBeVisible();
  expect(new URL(ben.url()).host).toBe("localhost:3199");
  await context.close();
});

test("the search box follows the address, and broken links explain themselves", async ({ page }) => {
  await page.goto("/models?q=gemini");
  const box = page.getByLabel("Search models");
  await expect(box).toHaveValue("gemini");
  await page.getByRole("link", { name: "Models", exact: true }).first().click();
  await expect(box).toHaveValue("");
  await box.fill("mock");
  await expect(page).toHaveURL(/q=mock/);
  await page.goto("/models?provider=nobody");
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(page).toHaveURL(/\/models$/);
  await expect(page.getByRole("table")).toBeVisible();
  await page.goto("/compare?ids=x,y");
  await expect(page.getByText("Choose models to compare")).toBeVisible();
});

test("model output cannot run code or load images", async ({ page }) => {
  await page.goto("/playground");
  const policy = (await page.request.get("/")).headers()["content-security-policy"] ?? "";
  expect(policy).toContain("'strict-dynamic'");
  expect(policy).toContain("img-src 'self' data:");
  expect(policy).not.toContain("unsafe-eval");
});

const PAGES = ["/", "/models", "/compare", "/providers", "/harnesses", "/harnesses/claude-code", "/connect", "/playground", "/keys", "/docs", "/docs/api", "/settings", "/settings?tab=instance", "/settings?tab=people", "/settings?tab=catalog"];
for (const theme of ["light", "dark"] as const) {
  test(`every page meets WCAG 2.2 AA rules that can be tested automatically (${theme})`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    const list = await (await page.request.get("/api/models?q=mock&provider=openai,anthropic")).json() as { items: { id: string }[] };
    const ids = list.items.map((m) => m.id).slice(0, 2);
    for (const path of [...PAGES, `/models/${ids[0]}`, `/compare?ids=${ids.join(",")}`, `/connect?harness=opencode&model=${ids[0]}`, `/playground?models=${ids.join(",")}`, "/providers?connect=openai"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expect(page.locator("[aria-label=Loading]")).toHaveCount(0);
      await accessible(page, path);
    }
  });
}
test("every page fits a phone 360 pixels wide", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate("document.documentElement.scrollWidth"), path).toBeLessThanOrEqual(360);
  }
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Harness Hub" }).click();
  await expect(page.getByRole("heading", { name: "Harness Hub" })).toBeVisible();
});
