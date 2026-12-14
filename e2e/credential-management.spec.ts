import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost } from "./data";
import { test } from "./setup";

test("replaces a token, selects the preferred credential, and keeps notes after both disconnect", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const personal = await fixtureCredential(page.request, app.origin);
  const work = await fixtureCredential(page.request, app.origin, "work");
  await fixtureImport(page.request, app.origin, personal);
  await fixtureImport(page.request, app.origin, work, "workspace/core-renamed");
  await page.goto(app.origin);
  const repositoryHref = await page.getByRole("link", { name: "workspace/core-renamed" }).getAttribute("href");
  const repositoryId = repositoryHref!.split("/").at(-1);
  await fixturePost(page.request, app.origin, "/api/repositories", {
    action: "saveNote", repositoryId, title: "Keep locally", body: "Fixture notes",
  });
  await page.goto(`${app.origin}/connections`);
  const personalRow = page.getByRole("listitem").filter({ hasText: "Personal" });
  await personalRow.getByRole("button", { name: "Replace token" }).click();
  await personalRow.getByLabel("Replacement token").fill("github_pat_fixture_alpha_replacement");
  await personalRow.getByRole("button", { name: "Save replacement" }).click();
  await expect(personalRow.getByLabel("Replacement token")).toHaveCount(0);

  await page.goto(app.origin + repositoryHref);
  await page.getByLabel("Preferred credential").selectOption({ label: "Work (alpha)" });
  await page.getByRole("button", { name: "Save preference" }).click();
  await expect(page.getByText("Preferred credential saved.")).toBeVisible();
  await page.getByRole("link", { name: "Connections" }).click();
  await personalRow.getByRole("button", { name: "Disconnect locally" }).click();
  await page.getByRole("alertdialog", { name: "Disconnect Personal?" })
    .getByRole("button", { name: "Disconnect locally" }).click();
  await expect(personalRow).toHaveCount(0);
  await page.goto(app.origin + repositoryHref);
  await expect(page.getByRole("region", { name: "Repository credentials" }).getByText("Preferred", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Connections" }).click();
  await page.getByRole("listitem").filter({ hasText: "Work" }).getByRole("button", { name: "Disconnect locally" }).click();
  await page.getByRole("alertdialog", { name: "Disconnect Work?" })
    .getByRole("button", { name: "Disconnect locally" }).click();
  await expect(page.getByText("No credentials saved.")).toBeVisible();
  await page.goto(app.origin + repositoryHref);
  await expect(page.getByText("Local only", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByRole("heading", { name: "Keep locally" })).toBeVisible();
});
