import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
import { test } from "./setup";

test("syncs a shared repository with only the accounts selected on its overview", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  const credentials = await fixturePost<Array<{ id: string; label: string }>>(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  });
  await fixtureImport(page.request, app.origin, alpha);
  await githubState(app.path, { shareCore: true });
  await fixtureImport(page.request, app.origin, credentials.find(row => row.label === "Beta")!.id);
  await githubState(app.path, { shareCore: false });
  await page.goto(app.origin);
  await page.getByRole("link", { name: "alpha/core" }).click();
  const sync = page.getByRole("region", { name: "GitHub sync" });
  await sync.getByRole("checkbox", { name: "@alpha" }).uncheck();
  await sync.getByRole("button", { name: "Sync from GitHub" }).click();
  await expect(sync.getByRole("alert")).toContainText("Sync failed");
  await sync.getByRole("checkbox", { name: "All accounts" }).check();
  await sync.getByRole("button", { name: "Retry sync" }).click();
  await expect(sync.getByRole("status")).toContainText("Sync completed successfully");
});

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
  const overviewUrl = page.url();
  await page.context().route("https://github.com/**", route => route.fulfill({ body: "Fixture commit" }));
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "aaaaaaa", exact: true }).click();
  const commitPage = await popup;
  await expect(commitPage).toHaveURL(`https://github.com/alpha/core/commit/${"a".repeat(40)}`);
  await commitPage.close();
  await expect(page).toHaveURL(overviewUrl);
  const recentSync = /^(Just now|\d+ minutes? ago)$/;
  const lastAttempt = /Last attempt (Just now|\d+ minutes? ago)/;
  await expect(page.getByText(recentSync).first()).toBeVisible();
  await page.getByRole("link", { name: "Catalogue", exact: true }).click();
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
