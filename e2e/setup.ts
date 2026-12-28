import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { EMAIL, PASSWORD } from "./helpers";

test("a new installation starts with the setup token from the log", async ({ page }) => {
  await page.goto("/models");
  await expect(page).toHaveURL(/\/setup$/);
  await expect.poll(() => existsSync("test-results/.setup-token")).toBe(true);
  await page.goto(`/setup?token=${readFileSync("test-results/.setup-token", "utf8")}`);
  await page.getByLabel("Name").fill("Ada");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await expect(page, "the token does not stay in the address bar").toHaveURL(/\/setup$/);
  await page.getByRole("button", { name: "Create administrator" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Connect provider" })).toBeVisible();
  await page.context().storageState({ path: "test-results/.session.json" });
});
