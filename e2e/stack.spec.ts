import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
import { test } from "./setup";

test("applies stack overrides locally and preserves tags when another credential reimports the repository", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const personal = await fixtureCredential(page.request, app.origin);
  const work = await fixtureCredential(page.request, app.origin, "work");
  await fixtureImport(page.request, app.origin, personal);
  await fixturePost(page.request, app.origin, "/api/vault", { action: "lock" });
  await githubState(app.path, { offline: true });

  await page.goto(app.origin);
  await page.getByRole("link", { name: "alpha/core" }).click();
  await page.getByRole("link", { name: "Stack", exact: true }).click();
  await page.getByLabel("Primary override").selectOption("Go");
  await page.getByLabel("Tags to add").fill("ts, js");
  await page.getByLabel("Tags to suppress").fill("js, golang");
  await page.getByRole("button", { name: "Save overrides" }).click();
  await expect(page.getByText("Go, TypeScript", { exact: true })).toBeVisible();
  await page.goto(`${app.origin}/?group=true`);
  await expect(page.getByRole("region", { name: "Go", exact: true }).getByRole("link", { name: "alpha/core" })).toBeVisible();

  await githubState(app.path, {});
  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
  await fixtureImport(page.request, app.origin, work, "workspace/core-renamed");
  await page.goto(app.origin);
  await page.getByRole("link", { name: "workspace/core-renamed" }).click();
  await page.getByRole("link", { name: "Stack", exact: true }).click();
  await expect(page.getByText("Go, TypeScript", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset to detection" }).click();
  await expect(page.getByText("No tags", { exact: true })).toBeVisible();
});
