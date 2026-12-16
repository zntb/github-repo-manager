import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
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

test("previews and displays forked and archived repositories with the fork source and filters", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const credential = await fixtureCredential(page.request, app.origin);
  await githubState(app.path, { fork: "alpha/core", archived: "alpha/core" });
  await page.goto(`${app.origin}/import`);
  await expect(page.getByLabel("Credential", { exact: true })).not.toHaveValue("");
  await page.getByRole("button", { name: "Discover repositories" }).click();
  const preview = page.getByRole("region", { name: "Repository preview" });
  const corePreview = preview.getByRole("listitem").filter({ hasText: "alpha/core" });
  await expect(corePreview.getByText("Archived", { exact: true })).toBeVisible();
  await expect(corePreview.getByText("Forked", { exact: true })).toBeVisible();
  await expect(corePreview).toContainText("Forked from upstream/original");
  await corePreview.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Import selected" }).click();
  await expect(page.getByText("1 selected repository saved.")).toBeVisible();
  await fixtureImport(page.request, app.origin, credential, "alpha/extra", "node-extra");

  await page.goto(app.origin);
  const catalogue = page.getByRole("table", { name: "Repositories" });
  const row = catalogue.getByRole("row").filter({ hasText: "alpha/core" });
  await expect(row.getByText("Archived", { exact: true })).toBeVisible();
  await expect(row.getByText("Forked", { exact: true })).toBeVisible();
  const source = row.getByRole("link", { name: "upstream/original" });
  await expect(source).toHaveAttribute("href", "https://github.com/upstream/original");
  const catalogueLink = (name: string) => catalogue.getByRole("link", { name, exact: true });
  await expect(catalogueLink("alpha/extra")).toBeVisible();
  const filters = page.getByRole("form", { name: "Filter repositories" });
  await filters.getByLabel("Forks only").check();
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(catalogueLink("alpha/core")).toBeVisible();
  await expect(catalogueLink("alpha/extra")).toHaveCount(0);
  await filters.getByRole("link", { name: "Clear" }).click();
  await expect(catalogueLink("alpha/extra")).toBeVisible();
  await filters.getByLabel("Search", { exact: true }).fill("upstream");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(catalogueLink("alpha/core")).toBeVisible();
  await expect(catalogueLink("alpha/extra")).toHaveCount(0);
  await filters.getByRole("link", { name: "Clear" }).click();
  await expect(catalogueLink("alpha/extra")).toBeVisible();
  await catalogueLink("alpha/core").click();
  const overview = page.getByRole("region", { name: "Overview" });
  await expect(overview.getByText("Archived", { exact: true })).toBeVisible();
  await expect(overview.getByText("Forked from")).toBeVisible();
  await expect(overview.getByRole("link", { name: "upstream/original" }))
    .toHaveAttribute("href", "https://github.com/upstream/original");
});
