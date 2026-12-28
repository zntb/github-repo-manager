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
  const token = personalRow.getByLabel("Replacement token");
  const save = personalRow.getByRole("button", { name: "Save replacement" });
  await token.fill("github_pat_fixture_beta");
  await save.click();
  await expect(personalRow.getByRole("alert")).toHaveText(
    "Token replacement failed. The replacement token belongs to a different GitHub account.",
  );
  await expect(token).toHaveValue("");
  await token.fill("github_pat_fixture_alpha_replacement");
  await save.click();
  await expect(personalRow.getByRole("status")).toHaveText("Token replaced successfully.");
  await expect(personalRow.getByRole("alert")).toHaveCount(0);
  await expect(token).toHaveCount(0);
  await personalRow.getByRole("button", { name: "Replace token" }).click();
  await expect(personalRow.getByRole("status")).toHaveCount(0);
  await personalRow.getByRole("button", { name: "Cancel" }).click();

  await page.goto(app.origin + repositoryHref);
  await page.getByLabel("Preferred credential").selectOption({ label: "Work (alpha)" });
  await page.getByRole("button", { name: "Save preference" }).click();
  await expect(page.getByText("Preferred credential saved.")).toBeVisible();
  await page.getByRole("link", { name: "Connections" }).click();
  const saved = page.getByRole("region", { name: "Saved credentials" });
  const disconnect = personalRow.getByRole("button", { name: "Disconnect locally" });
  const confirm = page.getByRole("alertdialog", { name: "Disconnect Personal?" })
    .getByRole("button", { name: "Disconnect locally" });
  await disconnect.click();
  await page.route("**/api/credentials", route =>
    route.fulfill({ status: 503, json: { error: "Please try again." } }), { times: 1 });
  await confirm.click();
  await expect(saved.getByRole("alert")).toHaveText("Could not disconnect Personal locally. Please try again.");
  await disconnect.click();
  await confirm.click();
  await expect(saved.getByRole("status")).toHaveText("Personal disconnected locally.");
  await expect(saved.getByRole("alert")).toHaveCount(0);
  await expect(personalRow).toHaveCount(0);
  await page.goto(app.origin + repositoryHref);
  await expect(page.getByRole("region", { name: "Repository credentials" }).getByText("Preferred", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Connections" }).click();
  await page.getByRole("listitem").filter({ hasText: "Work" }).getByRole("button", { name: "Disconnect locally" }).click();
  await page.getByRole("alertdialog", { name: "Disconnect Work?" })
    .getByRole("button", { name: "Disconnect locally" }).click();
  await expect(saved.getByRole("status")).toHaveText("Work disconnected locally.");
  await expect(page.getByText("No credentials saved.")).toBeVisible();
  await page.goto(app.origin + repositoryHref);
  await expect(page.getByText("Local only", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByRole("heading", { name: "Keep locally" })).toBeVisible();
});
