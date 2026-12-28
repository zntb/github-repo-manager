import { execFile } from "node:child_process";
import { access, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { expect } from "@playwright/test";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { makeHistoricalMigrations } from "../tests/support/migrations";
import { verifyBackup, verifyDatabase } from "../scripts/sqlite-tools";
import { fixturePassphrase, fixturePost, seedRepository } from "./data";
import { launchTestServer, test } from "./setup";

const run = promisify(execFile);

for (const alternate of [false, true]) {
  test(`retries a paused upgrade in the ${alternate ? "chosen" : "default"} backup folder`, async ({ app, page }) => {
    const migrationsFolder = join(dirname(app.path), "old-migrations");
    const currentCount = await makeHistoricalMigrations(migrationsFolder, 15);
    const legacy = new Database(app.path);
    try { migrate(drizzle(legacy), { migrationsFolder }); }
    finally { legacy.close(); }
    seedRepository(app.path);
    const blocked = `${app.path}.backups`;
    await writeFile(blocked, "occupied");
    await page.goto(app.origin);
    await expect(page.getByRole("heading", { name: "Catalogue update paused" })).toBeVisible();
    expect(verifyBackup(app.path)).toBe(15);
    const folder = alternate ? join(dirname(app.path), "private backups") : blocked;
    if (alternate) await mkdir(folder);
    else await rm(blocked);
    await page.getByRole("link", { name: "Backup and recovery" }).click();
    await expect(page.getByRole("heading", { name: "Restore into a new database" })).toBeVisible();
    const health = await page.request.get(`${app.origin}/api/health`);
    expect(health.status()).toBe(503);
    expect(await health.json()).toMatchObject({ database: { status: "error", detail: "Catalogue update paused" } });
    await page.getByRole("button", { name: "Preview diagnostic summary" }).click();
    const preview = page.getByLabel("Diagnostic preview");
    await expect(preview).toHaveValue(/Migrations +Paused/);
    expect(await preview.inputValue()).toContain("backup-failed");
    expect(await preview.inputValue()).not.toContain(app.path);
    expect(verifyBackup(app.path)).toBe(15);
    const retry = page.getByRole("button", { name: "Retry backup" });
    if (alternate) {
      await page.getByRole("button", { name: "Choose backup folder" }).click();
      const input = page.getByLabel("Full path to an existing local backup folder");
      await input.fill("relative");
      await retry.click();
      await expect(page.getByText("Enter the full path of a local backup folder.")).toBeVisible();
      expect(verifyBackup(app.path)).toBe(15);
      await input.fill(folder);
    }
    await retry.click();
    await expect(page.getByRole("region", { name: "Backups" })).toBeVisible({ timeout: 15_000 });
    const files = await readdir(folder);
    expect(files).toHaveLength(1);
    const backup = join(folder, files[0]);
    await expect(page.getByText("Verified copy before this update")).toContainText(backup);
    expect(verifyBackup(backup)).toBe(15);
    expect(verifyDatabase(app.path)).toBe(currentCount);
    await page.goto(app.origin);
    await expect(page.getByRole("link", { name: "alpha/fixture" })).toBeVisible();
    await expect(page.getByText("The catalogue was updated")).toBeVisible();
  });
}

test("opens a restored catalogue and reveals a saved value with its original passphrase", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  seedRepository(app.path);
  await fixturePost(page.request, app.origin, "/api/repositories", {
    action: "saveNote", repositoryId: "fixture", title: "Restored annotation", body: "A local note.",
  });
  await page.goto(`${app.origin}/repositories/fixture?section=setup`);
  await page.getByLabel("New profile name").fill("Development");
  await page.getByRole("button", { name: "Add profile" }).click();
  await page.getByRole("button", { name: "Add variable" }).click();
  await page.getByLabel("Variable name").fill("AUTH_TOKEN");
  await page.getByRole("button", { name: "Save variable" }).click();
  await page.getByRole("button", { name: "Set actual value" }).click();
  await page.getByLabel("Actual value", { exact: true }).fill("restored synthetic value");
  await page.getByRole("button", { name: "Save actual value" }).click();
  await expect(page.getByText("Actual value masked")).toBeVisible();
  const target = join(dirname(app.path), "restored", "catalogue.sqlite3");
  const env = { ...process.env, REPO_MANAGER_DB_PATH: app.path };
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Recovery" }).click();
  const backups = page.getByRole("region", { name: "Backups" });
  await expect(backups).toContainText(app.path);
  await backups.getByRole("button", { name: "Create backup" }).click();
  await expect(backups.getByRole("status")).toHaveText("Verified backup created.");
  const lastVerification = backups.locator("dt:has-text('Last verified backup') + dd time");
  const verifiedAt = await lastVerification.getAttribute("datetime");
  if (!verifiedAt) throw new Error("Missing backup verification time");
  const latestFile = backups.locator("dt:has-text('Latest backup file') + dd code");
  const backup = await latestFile.innerText();
  await page.reload();
  await expect(lastVerification).toHaveAttribute("datetime", verifiedAt);
  await run(process.execPath, ["scripts/database.ts", "restore", backup, target], { env });
  expect((await run(process.execPath, ["scripts/database.ts", "verify", target], { env })).stdout)
    .toContain("SQLite integrity, foreign keys");

  await backups.getByRole("button", { name: "Create backup" }).click();
  await expect(latestFile).not.toHaveText(backup);
  const damagedBackup = await latestFile.innerText();
  await writeFile(damagedBackup, "Damaged backup fixture");
  await backups.getByRole("article", { name: /Latest backup/ }).getByRole("button", { name: "Verify backup" }).click();
  await expect(backups.getByRole("alert")).toContainText("Create a new backup or use another verified copy");
  await expect(lastVerification).toHaveAttribute("datetime", verifiedAt);
  await expect(backups.locator("dt:has-text('Last verified backup') + dd code")).toHaveText(backup);
  await page.reload();
  await expect(backups.getByRole("alert")).toContainText("This backup could not be verified.");
  const latest = backups.getByRole("article", { name: /Latest backup/ });
  await latest.getByRole("button", { name: "Try restore" }).click();
  await expect(latest.getByText("Failed", { exact: true })).toHaveCount(1);
  await expect(latest.getByText("Not run", { exact: true })).toHaveCount(4);
  await expect(latest.getByLabel("Backup passphrase")).toHaveCount(0);
  const older = backups.getByRole("article").filter({ hasText: backup });
  await older.getByRole("button", { name: "Verify backup" }).click();
  await expect(backups.getByRole("status")).toHaveText("Backup verified.");
  await older.getByRole("button", { name: "Try restore" }).click();
  await expect(older.getByText(/Restore checks passed/)).toBeVisible();
  await expect(older.getByText("Passed", { exact: true })).toHaveCount(5);
  await older.getByText("Record counts", { exact: true }).click();
  await expect(older.getByRole("row", { name: "Notes 1 1" })).toBeVisible();
  const damagedTarget = join(dirname(target), "damaged.sqlite3");
  await expect(run(process.execPath, ["scripts/database.ts", "restore", damagedBackup, damagedTarget], { env }))
    .rejects.toMatchObject({ stderr: expect.stringContaining("Select a verified backup and a new database path") });
  await expect(access(damagedTarget)).rejects.toMatchObject({ code: "ENOENT" });
  await page.goto(`${app.origin}/repositories/fixture?section=notes`);
  await expect(page.getByRole("heading", { name: "Restored annotation" })).toBeVisible();

  const restored = await launchTestServer(target);
  try {
    await page.goto(`${restored.origin}/repositories/fixture?section=notes`);
    await expect(page.getByRole("heading", { name: "Restored annotation" })).toBeVisible();
    await page.goto(`${restored.origin}/vault`);
    await expect(page.getByRole("heading", { name: "Vault locked" })).toBeVisible();
    await page.getByLabel("Passphrase", { exact: true }).fill(fixturePassphrase);
    await page.getByRole("button", { name: "Unlock vault" }).click();
    await expect(page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible();
    await page.goto(`${restored.origin}/repositories/fixture?section=setup`);
    await page.getByRole("button", { name: "Reveal actual value" }).click();
    await expect(page.getByText("restored synthetic value", { exact: true })).toBeVisible();
  } finally { await restored.stop(); }
});

test("rehearses an older backup after the latest disappears and checks its original passphrase without a session", async ({ app, page }) => {
  const post = (path: string, fields: Record<string, unknown>) => fixturePost(page.request, app.origin, path, fields);
  await post("/api/vault", { action: "create", passphrase: fixturePassphrase });
  seedRepository(app.path);
  await post("/api/backup", { action: "create" });
  const current = "rotated fixture passphrase";
  await post("/api/vault", { action: "change", passphrase: fixturePassphrase, nextPassphrase: current });
  await post("/api/vault", { action: "lock" });
  await post("/api/repositories", { action: "saveNote", repositoryId: "fixture", title: "Active note", body: "Newer" });
  await post("/api/backup", { action: "create" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${app.origin}/recovery`);
  const latest = page.getByRole("article", { name: /Latest backup/ });
  const older = page.getByRole("article", { name: /^Backup/ });
  const file = await latest.locator("code").innerText();
  for (const action of ["verify", "tryRestore", "checkVault"]) {
    const invalid = await page.request.post(`${app.origin}/api/backup`, {
      headers: { origin: app.origin }, data: { action, backupId: file, passphrase: "fixture" },
    });
    expect(invalid.status()).toBe(400);
    expect(await invalid.json()).toEqual({ error: "Select a managed backup." });
  }
  await rm(file);
  await page.reload();
  await expect(latest.getByText("Missing", { exact: true })).toBeVisible();
  await expect(latest.getByRole("button", { name: "Try restore" })).toBeDisabled();
  await expect(older).toContainText("bytes");
  await older.getByRole("button", { name: "Try restore" }).press("Enter");
  const input = older.getByLabel("Backup passphrase");
  await expect(input).toHaveAttribute("type", "password");
  await input.fill(current);
  await older.getByRole("button", { name: "Check backup vault" }).click();
  await expect(older.getByRole("alert")).toContainText("Could not unlock this backup");
  await expect(input).toHaveValue("");
  await input.fill(fixturePassphrase);
  const checked = page.waitForResponse(response => response.url().endsWith("/api/backup"));
  await older.getByRole("button", { name: "Check backup vault" }).click();
  const response = await checked;
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect(await response.text()).not.toContain(fixturePassphrase);
  await expect(older.getByText(/Backup vault check passed/)).toBeVisible();
  expect(await (await page.request.get(`${app.origin}/api/vault`)).json()).toMatchObject({ unlocked: false });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await older.getByRole("link", { name: "Return to catalogue" }).click();
  await page.getByRole("link", { name: "alpha/fixture" }).click();
  await page.getByRole("link", { name: "Notes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Active note" })).toBeVisible();
});
