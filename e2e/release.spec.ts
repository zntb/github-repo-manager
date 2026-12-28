import { expect } from "@playwright/test";
import { fixturePassphrase } from "./data";
import { test } from "./setup";
import { verifyGitHubWorkflow } from "../scripts/live-github.mjs";

test("connects, previews, imports, annotates, and resyncs without losing local edits", async ({ app, page }, testInfo) => {
  await page.goto(app.origin);
  await page.getByRole("link", { name: "Vault", exact: true }).click();
  await page.getByLabel("Passphrase", { exact: true }).fill(fixturePassphrase);
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible();
  await page.getByRole("link", { name: "Connections", exact: true }).click();
  await page.getByLabel("Credential label").fill("Personal");
  await page.getByLabel("Resource owner").fill("alpha");
  await page.getByLabel("Fine-grained GitHub token").fill("github_pat_fixture_alpha");
  await page.getByRole("button", { name: "Connect credential" }).click();
  await expect(page.getByText("Repository listing succeeded.")).toBeVisible();
  await expect(page.getByText("File access has not been checked.")).toBeVisible();

  await page.getByRole("link", { name: "Import", exact: true }).click();
  await page.getByRole("button", { name: "Discover repositories" }).click();
  await page.getByRole("checkbox", { name: "alpha/core" }).check();
  await page.getByRole("button", { name: "Import selected" }).click();
  await expect(page.getByText("1 selected repository saved.")).toBeVisible();
  await page.getByRole("link", { name: "Open catalogue" }).click();
  await page.getByRole("link", { name: "alpha/core", exact: true }).click();
  await page.getByRole("link", { name: "Notes", exact: true }).click();
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByLabel("Note title").fill("Release annotation");
  await page.getByLabel("Note body").fill("Keep this local setup reminder.");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("heading", { name: "Release annotation" })).toBeVisible();

  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Sync from GitHub" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sync completed successfully" })).toContainText("Repository refreshed.");
  const resync = page.waitForResponse(response => response.url().endsWith("/api/sync"));
  await page.getByRole("button", { name: "Sync from GitHub" }).click();
  expect((await (await resync).json()).status).toBe("complete");
  await page.getByRole("link", { name: "Notes", exact: true }).click();
  await expect(page.getByText("Keep this local setup reminder.")).toBeVisible();
  await page.getByRole("link", { name: "Catalogue", exact: true }).click();
  await expect(page.getByRole("row", { name: /alpha\/core/ })).toContainText("Next.js");
  await page.screenshot({ path: testInfo.outputPath("catalogue.png") });
});

test("the opt-in verifier checks import, commit sync, and stack evidence using the fixture", async ({ app }) => {
  await verifyGitHubWorkflow({
    origin: app.origin, databasePath: app.path,
    token: "github_pat_fixture_alpha", repository: "alpha/core", ownerKind: "personal",
  });
});
