import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
import { test } from "./setup";

test("replaces a token, selects the preferred credential, and keeps notes after both disconnect", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const personal = await fixtureCredential(page.request, app.origin);
  const work = await fixtureCredential(page.request, app.origin, "work");
  await fixtureImport(page.request, app.origin, personal);
  await fixtureImport(page.request, app.origin, personal, "alpha/extra", "node-extra");
  await fixtureImport(page.request, app.origin, work, "workspace/core-renamed");
  await page.goto(app.origin);
  const repositoryHref = await page.getByRole("link", { name: "workspace/core-renamed" }).getAttribute("href");
  const repositoryId = repositoryHref!.split("/").at(-1);
  const extraHref = await page.getByRole("link", { name: "alpha/extra" }).getAttribute("href");
  await fixturePost(page.request, app.origin, "/api/repositories", {
    action: "saveNote", repositoryId: extraHref!.split("/").at(-1), title: "Exclusive note", body: "Also kept",
  });
  await fixturePost(page.request, app.origin, "/api/repositories", {
    action: "saveNote", repositoryId, title: "Keep locally", body: "Fixture notes",
  });
  await page.goto(`${app.origin}/connections`);
  const personalRow = page.getByRole("listitem").filter({ hasText: "Personal" });
  await personalRow.getByRole("button", { name: "Check access" }).click();
  await expect(personalRow.getByRole("status")).toContainText("File read confirmed");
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
  await expect(personalRow.getByRole("status")).toContainText("Token replaced successfully.");
  await expect(personalRow).toContainText("File access has not been checked.");
  await expect(personalRow.getByRole("status")).toContainText("The old token may still work elsewhere.");
  await expect(personalRow.getByRole("link", { name: "Review tokens on GitHub" }))
    .toHaveAttribute("href", "https://github.com/settings/personal-access-tokens");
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
  await expect(page.getByRole("alertdialog")).toContainText("1 repository will become local-only. 1 repository will keep another linked credential.");
  await page.route("**/api/credentials", route =>
    route.fulfill({ status: 503, json: { error: "Please try again." } }), { times: 1 });
  await confirm.click();
  await expect(saved.getByRole("alert")).toHaveText("Could not disconnect Personal locally. Please try again.");
  await disconnect.click();
  await confirm.click();
  await expect(saved.getByRole("status")).toHaveCount(1);
  await expect(saved.getByRole("status")).toContainText("Personal disconnected locally.");
  await expect(saved.getByRole("status").getByRole("link", { name: "Review tokens on GitHub" })).toBeVisible();
  await expect(saved.getByRole("button", { name: "Check access" })).toBeFocused();
  await expect(saved.getByRole("alert")).toHaveCount(0);
  await expect(personalRow).toHaveCount(0);
  await page.goto(app.origin + extraHref);
  await expect(page.getByText("Local only", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByRole("heading", { name: "Exclusive note" })).toBeVisible();
  await page.goto(app.origin + repositoryHref);
  await expect(page.getByRole("region", { name: "Repository credentials" }).getByText("Preferred", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Connections" }).click();
  await page.getByRole("listitem").filter({ hasText: "Work" }).getByRole("button", { name: "Disconnect locally" }).click();
  await page.getByRole("alertdialog", { name: "Disconnect Work?" })
    .getByRole("button", { name: "Disconnect locally" }).click();
  await expect(saved.getByRole("status")).toContainText("Work disconnected locally.");
  await expect(saved.getByRole("heading", { name: "Saved credentials" })).toBeFocused();
  await expect(page.getByText("No credentials saved.")).toBeVisible();
  await page.goto(app.origin + repositoryHref);
  await expect(page.getByText("Local only", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByRole("heading", { name: "Keep locally" })).toBeVisible();
});

test("checks listing and file access separately without returning file data or tokens", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await fixtureCredential(page.request, app.origin);
  await page.goto(`${app.origin}/connections`);
  const row = page.getByRole("listitem");
  const check = row.getByRole("button", { name: "Check access" });
  const time = row.getByText("Last checked").locator("time");
  await expect(time).toHaveAttribute("datetime", /T/);
  const initial = await time.getAttribute("datetime");
  await expect(row).toContainText("File access has not been checked.");
  const response = page.waitForResponse(r => r.url().endsWith("/api/credentials") && r.request().method() === "POST");
  await check.press("Enter");
  expect(await (await response).text()).not.toMatch(/github_pat_|dependencies|secretId|ciphertext/);
  await expect(row.getByRole("status")).toContainText("File read confirmed for alpha/core (package.json).");
  await expect(time).not.toHaveAttribute("datetime", initial!);
  await page.reload();
  await expect(row).toContainText("File read confirmed for alpha/core");
  await githubState(app.path, { denyFile: true });
  await check.click();
  await expect(row.getByRole("alert")).toContainText("File access unconfirmed for alpha/core.");
  await expect(row).toContainText("Repository listing succeeded.");
  await expect(row).not.toContainText("File read confirmed");
  await githubState(app.path, { empty: true });
  await check.click();
  await expect(row.getByRole("status")).toContainText("alpha/core is empty.");
  await githubState(app.path, { partialScan: true });
  await check.click();
  await expect(row.getByRole("status")).toContainText("No suitable project file");
  await githubState(app.path, { echoRejectedToken: true });
  await check.click();
  await expect(row.getByRole("alert")).toContainText("Access check failed.");
  await expect(row).toContainText("Repository listing unconfirmed.");
  await expect(row).not.toContainText("github_pat_");
  await fixturePost(page.request, app.origin, "/api/vault", { action: "lock" });
  await check.click();
  await expect(row.getByRole("alert")).toContainText("Unlock the vault");
});

test("requires a fresh disconnect preview when import changes its impact", async ({ app, page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const id = await fixtureCredential(page.request, app.origin);
  await page.goto(`${app.origin}/connections`);
  const disconnect = page.getByRole("listitem").getByRole("button", { name: "Disconnect locally" });
  await disconnect.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("0 repositories will become local-only.");
  await fixtureImport(page.request, app.origin, id);
  await dialog.getByRole("button", { name: "Disconnect locally" }).click();
  await expect(page.getByRole("region", { name: "Saved credentials" }).getByRole("alert")).toContainText("Review the impact again.");
  await disconnect.click();
  await expect(dialog).toContainText("1 repository will become local-only.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(disconnect).toBeEnabled();
});
