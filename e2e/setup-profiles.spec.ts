import { expect } from "@playwright/test";
import { fixturePassphrase, fixturePost, githubState, seedRepository } from "./data";
import { test } from "./setup";

test("hides setup values while the vault is locked and restores them after an unlock", async ({ app, page }) => {
  await page.goto(app.origin);
  await githubState(app.path, { offline: true });
  seedRepository(app.path);
  await page.goto(`${app.origin}/repositories/fixture?section=setup`);
  const lockedPrompt = page.getByText("Unlock the vault to view, change, or delete setup values.");
  await expect(lockedPrompt).toBeVisible();
  await expect(page.getByRole("button", { name: "Add profile" })).toHaveCount(0);
  const rejected = await page.request.post(`${app.origin}/api/setup`, {
    headers: { origin: app.origin }, data: { action: "saveProfile", repositoryId: "fixture", label: "Sneaky" },
  });
  expect(rejected.status()).toBe(423);

  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await expect(page.getByRole("button", { name: "Add profile" })).toBeVisible({ timeout: 10_000 });
  for (const label of ["Development", "Production"]) {
    await page.getByLabel("New profile name").fill(label);
    await page.getByRole("button", { name: "Add profile" }).click();
    await expect(page.getByRole("region", { name: label })).toBeVisible();
  }
  const development = page.getByRole("region", { name: "Development" });
  for (const [kind, label, value] of [["install", "Install", "npm ci"], ["runtime", "Node.js", "24"]]) {
    await development.getByRole("button", { name: "Add setup item" }).click();
    await development.getByLabel("Setup item type").selectOption(kind);
    await development.getByLabel("Item name").fill(label);
    await development.getByLabel("Command or version").fill(value);
    await development.getByRole("button", { name: "Save setup item" }).click();
    await expect(development.getByRole("heading", { name: label, exact: true })).toBeVisible();
  }
  await development.getByRole("button", { name: "Add variable" }).click();
  await development.getByLabel("Variable name").fill("API_KEY");
  await development.getByLabel("Example value").fill("replace-me");
  await development.getByRole("button", { name: "Save variable" }).click();
  await expect(development.getByText("API_KEY", { exact: true })).toBeVisible();

  const secret = "fixture-only-environment-secret";
  await development.getByRole("button", { name: "Set actual value" }).click();
  await development.getByLabel("Actual value", { exact: true }).fill(secret);
  await development.getByRole("button", { name: "Save actual value" }).click();
  await expect(development.getByText("Actual value masked")).toBeVisible();
  await expect(development.getByText(secret, { exact: true })).toHaveCount(0);

  const revealResponse = page.waitForResponse(response => response.url().endsWith("/api/setup") &&
    response.request().postDataJSON()?.action === "readActual");
  await development.getByRole("button", { name: "Reveal actual value" }).click();
  expect((await revealResponse).headers()["cache-control"]).toContain("no-store");
  await expect(development.getByText(secret, { exact: true })).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.origin });
  await development.getByRole("button", { name: "Copy actual value" }).click();
  await expect(page.getByText("Actual value copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
  await development.getByRole("button", { name: "Reveal actual value" }).click();
  await expect(development.getByText(secret, { exact: true })).toBeVisible();

  await fixturePost(page.request, app.origin, "/api/vault", { action: "lock" });
  await expect(lockedPrompt).toBeVisible({ timeout: 10_000 });
  for (const value of ["npm ci", "replace-me", secret]) {
    await expect(page.getByText(value, { exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole("button", { name: "Delete setup item" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reveal actual value" })).toHaveCount(0);
  const lockedHtml = await (await page.request.get(`${app.origin}/repositories/fixture?section=setup`)).text();
  expect(lockedHtml).toContain("Development");
  expect(lockedHtml).not.toContain("npm ci");
  expect(lockedHtml).not.toContain("replace-me");
  const blocked = await page.request.post(`${app.origin}/api/setup`, {
    headers: { origin: app.origin }, data: { action: "saveProfile", repositoryId: "fixture", label: "Late" },
  });
  expect(blocked.status()).toBe(423);

  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
  await expect(page.getByText("npm ci", { exact: true })).toBeVisible({ timeout: 10_000 });
  await page.reload();
  await expect(page.getByText("Actual value masked")).toBeVisible({ timeout: 10_000 });
});
