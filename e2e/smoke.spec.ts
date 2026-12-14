import { expect } from "@playwright/test";
import { fixturePassphrase, fixturePost, seedRepository } from "./data";
import { test } from "./setup";

// A narrow cross-browser check: Chromium runs the whole suite, Firefox and
// WebKit run only this file. See the projects in playwright.config.ts.
test("the catalogue, a repository page, and the vault page work in this browser", async ({ app, page }) => {
  await page.goto(`${app.origin}/`);
  await expect(page.getByRole("heading", { name: "Repository catalogue" })).toBeVisible();
  seedRepository(app.path);
  await page.reload();
  await page.getByRole("link", { name: "alpha/fixture" }).click();
  await expect(page.getByRole("heading", { name: "alpha/fixture" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

  await page.goto(`${app.origin}/vault`);
  await expect(page.getByRole("heading", { name: "Set up your vault" })).toBeVisible({ timeout: 10_000 });

  const health = await page.request.get(`${app.origin}/api/health`);
  expect(health.status()).toBe(200);
  expect((await health.json() as { status: string }).status).toBe("ok");

  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible({ timeout: 10_000 });
});
