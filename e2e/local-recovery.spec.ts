import { chmod } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect } from "@playwright/test";
import Database from "better-sqlite3";
import { fixturePassphrase, fixturePost, seedRepository } from "./data";
import { launchTestServer, test } from "./setup";

test("reports a read-only catalogue path and opens the same data after a retry", async ({ app, page }) => {
  await page.goto(app.origin);
  seedRepository(app.path);
  const path = join(dirname(app.path), "read-only.sqlite3");
  const original = new Database(app.path, { readonly: true });
  try { await original.backup(path); } finally { original.close(); }
  await chmod(path, 0o400);
  const readonly = await launchTestServer(path);
  try {
    await page.goto(readonly.origin);
    await expect(page.getByRole("heading", { name: "Catalogue path is unavailable" })).toBeFocused();
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toContainText("Check that the database file and its folder are writable.");
    await expect(alert).toContainText(path);
    await expect(alert.getByRole("link", { name: "Backup and recovery" })).toHaveAttribute("href", "/recovery");
    await chmod(path, 0o600);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("link", { name: "alpha/fixture" })).toBeVisible();
  } finally {
    await chmod(path, 0o600);
    await readonly.stop();
  }
});

test("offers a retry and catalogue link after an unexpected page error", async ({ app, page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(app.origin);
  seedRepository(app.path);
  const db = new Database(app.path, { fileMustExist: true });
  try {
    const updateDate = db.prepare("UPDATE repository SET github_created_at = ? WHERE id = 'fixture'");
    updateDate.run("invalid fixture date");
    await page.goto(`${app.origin}/repositories/fixture`);
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert.getByRole("heading", { name: "This page could not load" })).toBeFocused();
    await expect(alert).toContainText("Try loading the page again");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await expect(page.getByRole("link", { name: "Return to catalogue" })).toHaveAttribute("href", "/");
    updateDate.run("2025-01-01T10:00:00Z");
    await page.keyboard.press("Tab");
    await expect(alert.getByRole("button", { name: "Try again" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  } finally { db.close(); }
});

test("keeps failed note drafts editable and hides setup values on vault expiry", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  seedRepository(app.path);
  await page.goto(`${app.origin}/repositories/fixture?section=notes`);
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByLabel("Note title").fill("Unsaved annotation");
  await page.getByLabel("Note body").fill("Body before retry");
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await page.route("**/api/repositories", route =>
    route.fulfill({ status: 503, json: { error: "Catalogue temporarily unavailable." } }), { times: 1 });
  await page.getByRole("button", { name: "Save note" }).click();
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText("Catalogue temporarily unavailable.");
  await expect(page.getByLabel("Note title")).toHaveValue("Unsaved annotation");
  await expect(page.getByLabel("Note body")).toHaveValue("Body before retry");
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  const leave = page.getByRole("alertdialog", { name: "Leave this page?" });
  await expect(leave).toContainText("You have unsaved changes. They will be lost.");
  await leave.getByRole("button", { name: "Stay on this page" }).click();
  await expect(leave).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
  await page.getByLabel("Note body").fill("Body after retry");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByText("Body after retry", { exact: true })).toBeVisible();
  await expect(page.getByText("Unsaved changes", { exact: true })).toHaveCount(0);

  await page.getByRole("link", { name: "Setup & Environment" }).click();
  await page.getByLabel("New profile name").fill("Draft profile");
  await page.route("**/api/setup", route =>
    route.fulfill({ status: 400, json: { error: "Setup change rejected." } }), { times: 1 });
  await page.getByRole("button", { name: "Add profile" }).click();
  await expect(alert).toContainText("Setup change rejected.");
  await expect(page.getByLabel("New profile name")).toHaveValue("Draft profile");
  await page.getByRole("button", { name: "Add profile" }).click();
  const profile = page.getByRole("region", { name: "Draft profile" });
  await profile.getByRole("button", { name: "Add variable" }).click();
  await profile.getByLabel("Variable name").fill("TEST_KEY");
  await profile.getByRole("button", { name: "Save variable" }).click();
  await profile.getByRole("button", { name: "Edit variable" }).click();
  await profile.getByLabel("Example value").fill("example only");
  await profile.getByRole("button", { name: "Set actual value" }).click();
  await profile.getByLabel("Actual value", { exact: true }).fill("synthetic secret field");
  const requestStarted = Promise.withResolvers<void>();
  const resumeRequest = Promise.withResolvers<void>();
  await page.route("**/api/setup", async route => {
    requestStarted.resolve();
    await resumeRequest.promise;
    await route.continue();
  }, { times: 1 });
  // Exercise the rejected save before the status poll replaces the editor with the locked view.
  await page.route("**/api/vault", route => route.abort());
  const rejected = page.waitForResponse(response => response.url().endsWith("/api/setup"));
  const saving = profile.getByRole("button", { name: "Save actual value" }).click();
  try {
    await requestStarted.promise;
    await app.advance(10 * 60_000 + 1000);
  } finally { resumeRequest.resolve(); }
  await saving;
  expect((await rejected).status()).toBe(423);
  await expect(alert.getByRole("link", { name: "Unlock vault" })).toHaveAttribute("target", "_blank");
  await page.unroute("**/api/vault");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Unlock the vault to view, change, or delete setup values."))
    .toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel("Example value")).toHaveCount(0);
  await expect(page.getByText("example only", { exact: true })).toHaveCount(0);
  await expect(profile).toBeVisible();
});
