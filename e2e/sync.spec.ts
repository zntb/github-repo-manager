import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
import { test } from "./setup";

test("refreshes the default-branch commit while a local note is edited and preserves a stale snapshot on failure", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await fixtureImport(page.request, app.origin, await fixtureCredential(page.request, app.origin));
  await page.goto(app.origin);
  await page.getByRole("link", { name: "alpha/core" }).click();
  await githubState(app.path, { commitDelay: 1000 });
  const syncResponse = page.waitForResponse(response => response.url().endsWith("/api/sync"));
  await page.getByRole("button", { name: "Sync from GitHub" }).click();
  await page.getByRole("link", { name: "Notes" }).click();
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByLabel("Note title").fill("Edited during refresh");
  await page.getByLabel("Note body").fill("Local content stays.");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("heading", { name: "Edited during refresh" })).toBeVisible();
  expect((await (await syncResponse).json()).status).toBe("complete");

  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("Fixture commit", { exact: false })).toBeVisible();
  const recentSync = /^(Just now|\d+ minutes? ago)$/;
  const lastAttempt = /Last attempt (Just now|\d+ minutes? ago)/;
  await expect(page.getByText(recentSync).first()).toBeVisible();
  await page.getByRole("link", { name: "Catalogue" }).click();
  await expect(page.getByRole("row").filter({ hasText: "alpha/core" })).toContainText(lastAttempt);
  await page.getByRole("link", { name: "alpha/core" }).click();
  await githubState(app.path, { failCommits: true, updatedAt: "2025-12-01T10:00:00Z" });
  await page.getByRole("button", { name: "Sync from GitHub" }).click();
  await expect(page.getByText("stale snapshot", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry sync" })).toBeVisible();
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByRole("heading", { name: "Edited during refresh" })).toBeVisible();

  await page.getByRole("link", { name: "Overview" }).click();
  await fixturePost(page.request, app.origin, "/api/vault", { action: "lock" });
  await page.getByRole("button", { name: "Retry sync" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Sync failed" })).toContainText("Unlock the vault and try again.");
});
