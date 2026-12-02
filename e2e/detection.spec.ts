import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
import { test } from "./setup";

test("records SHA-scoped stack evidence, skips complete rescans, and retains stale evidence on a partial scan", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await fixtureImport(page.request, app.origin, await fixtureCredential(page.request, app.origin));
  await page.goto(app.origin);
  await page.getByRole("link", { name: "alpha/core" }).click();
  await page.getByRole("button", { name: "Sync from GitHub" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sync completed successfully" })).toContainText("Repository refreshed.");
  await page.getByRole("link", { name: "Stack", exact: true }).click();
  await expect(page.getByText("Dependency next", { exact: false })).toBeVisible();
  await expect(page.getByText("a".repeat(40), { exact: true })).toBeVisible();
  await page.getByLabel("Primary override").selectOption("Go");
  await page.getByRole("button", { name: "Save overrides" }).click();
  await expect(page.getByRole("region", { name: "Stack", exact: true }).getByText("Go", { exact: true })).toBeVisible();

  await githubState(app.path, { partialScan: true });
  await page.getByRole("link", { name: "Overview" }).click();
  const unchanged = page.waitForResponse(response => response.url().endsWith("/api/sync"));
  await page.getByRole("button", { name: "Sync from GitHub" }).click();
  expect((await (await unchanged).json()).status).toBe("complete");

  await githubState(app.path, { partialScan: true, sha: "b".repeat(40) });
  await page.getByRole("button", { name: "Sync from GitHub" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Sync partially completed" }))
    .toContainText("Stack scan was partial. package.json exceeds the 48 KiB per-file scan limit.");
  await page.getByRole("link", { name: "Stack", exact: true }).click();
  await expect(page.getByText("stale evidence", { exact: false })).toBeVisible();
  await expect(page.getByText("a".repeat(40), { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Stack", exact: true }).getByText("Go", { exact: true })).toBeVisible();
});
