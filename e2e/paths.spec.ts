import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fixturePassphrase, fixturePost, seedRepository } from "./data";
import { launchTestServer } from "./setup";

test("writes, backs up, and reopens a catalogue in a folder with a space and an OneDrive name", async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), "repo-manager-spaced-"));
  const directory = join(root, "OneDrive - Contoso", "My Catalogue");
  const path = join(directory, "catalogue file.sqlite3");
  await mkdir(directory, { recursive: true });
  let server = await launchTestServer(path);
  try {
    await fixturePost(page.request, server.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
    seedRepository(path);
    await fixturePost(page.request, server.origin, "/api/repositories", {
      action: "saveNote", repositoryId: "fixture", title: "Spaced folder note", body: "A local note.",
    });
    await page.goto(`${server.origin}/repositories/fixture?section=notes`);
    await expect(page.getByRole("heading", { name: "Spaced folder note" })).toBeVisible();

    await page.goto(`${server.origin}/recovery`);
    const backups = page.getByRole("region", { name: "Backups" });
    await expect(backups).toContainText(path);
    await backups.getByRole("button", { name: "Create backup" }).click();
    await expect(backups.getByRole("status")).toHaveText("Verified backup created.");
    const backup = await backups.locator("dt:has-text('Latest backup file') + dd code").innerText();
    expect(backup.startsWith(join(directory, "catalogue file.sqlite3.backups"))).toBe(true);

    await server.stop();
    server = await launchTestServer(path);
    await page.goto(`${server.origin}/repositories/fixture?section=notes`);
    await expect(page.getByRole("heading", { name: "Spaced folder note" })).toBeVisible();
    await page.goto(`${server.origin}/recovery`);
    await expect(backups.getByRole("button", { name: "Create backup" })).toBeVisible();
    await expect(backups.locator("dt:has-text('Latest backup file') + dd code")).toHaveText(backup);
  } finally {
    await server.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
