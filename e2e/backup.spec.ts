import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { expect } from "@playwright/test";
import { fixturePassphrase, fixturePost, seedRepository } from "./data";
import { launchTestServer, test } from "./setup";

const run = promisify(execFile);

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
  const backup = join(dirname(app.path), "backup.sqlite3");
  const target = join(dirname(app.path), "restored", "catalogue.sqlite3");
  const env = { ...process.env, REPO_MANAGER_DB_PATH: app.path };
  await run(process.execPath, ["scripts/database.ts", "backup", backup], { env });
  await run(process.execPath, ["scripts/database.ts", "restore", backup, target], { env });
  expect((await run(process.execPath, ["scripts/database.ts", "verify", target], { env })).stdout)
    .toContain("SQLite integrity, foreign keys");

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
