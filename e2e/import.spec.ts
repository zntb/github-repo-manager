import { expect } from "@playwright/test";
import { test } from "./setup";

test("previews pages, imports selections and reimports a renamed repository under another credential", async ({ app, page }) => {
  await page.goto(`${app.origin}/vault`);
  await page.getByLabel("Passphrase").fill("fixture words for the vault");
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible();
  for (const [label, ownerKind, resourceOwner, token] of [
    ["Personal", "personal", "alpha", "github_pat_fixture_alpha"],
    ["Work", "organization", "workspace", "github_pat_fixture_org"],
  ]) {
    const result = await page.request.post(`${app.origin}/api/credentials`, {
      headers: { origin: app.origin }, data: { label, ownerKind, resourceOwner, token },
    });
    expect(result.status()).toBe(201);
  }

  await page.getByRole("link", { name: "Import", exact: true }).click();
  await page.getByRole("button", { name: "Discover repositories" }).click();
  await expect(page.getByRole("checkbox", { name: "alpha/hidden" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all repositories available to this credential" }).check();
  await expect(page.getByRole("checkbox", { name: "alpha/core" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "alpha/hidden" })).toBeChecked();
  await page.getByText("Selected all 3 repositories available to this credential.").waitFor();
  await expect(page.getByText("3 selected")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByRole("checkbox", { name: "alpha/extra" })).toBeChecked();
  await page.getByRole("button", { name: "Previous page" }).click();
  await page.getByRole("checkbox", { name: "Select all repositories available to this credential" }).uncheck();
  await expect(page.getByText("0 selected")).toBeVisible();
  const otherPage = await page.context().newPage();
  await otherPage.goto(app.origin);
  await expect(otherPage.getByRole("heading", { name: "No repositories yet" })).toBeVisible();
  await otherPage.close();

  await page.getByRole("checkbox", { name: "alpha/core" }).check();
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByRole("checkbox", { name: "alpha/extra" }).check();
  await expect(page.getByText("2 selected")).toBeVisible();
  await page.getByRole("button", { name: "Import selected" }).click();
  await expect(page.getByText("2 selected repositories saved.")).toBeVisible();

  await page.getByLabel("Credential", { exact: true }).selectOption({ label: "Work (workspace)" });
  await page.getByLabel("Repository name or GitHub URL").fill("https://github.com/workspace/core-renamed");
  await page.getByRole("button", { name: "Look up repository" }).click();
  await expect(page.getByText("Already imported")).toBeVisible();
  await page.getByRole("checkbox", { name: "workspace/core-renamed" }).check();
  await page.getByRole("button", { name: "Import selected" }).click();
  await expect(page.getByText("1 selected repository saved.")).toBeVisible();
  await page.goto(app.origin);
  await expect(page.getByText("workspace/core-renamed")).toBeVisible();
  await expect(page.getByText("alpha/extra")).toBeVisible();
  await expect(page.getByText("alpha/core")).toHaveCount(0);
  await expect(page.getByText("alpha/hidden")).toHaveCount(0);
});
