import { expect } from "@playwright/test";
import { test } from "./setup";
import { fixturePassphrase, fixturePost, seedRepository } from "./data";

test("the vault initializes, locks, rejects a wrong passphrase and relocks on restart", async ({ app, page }) => {
  const passphrase = "fixture words for the vault";
  await page.goto(`${app.origin}/vault`);
  await page.getByLabel("Passphrase", { exact: true }).fill(passphrase);
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible();
  const cookie = (await page.context().cookies()).find(({ name }) => name === "repo_manager_vault");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict" });
  await page.getByRole("button", { name: "Lock vault" }).click();
  await page.getByLabel("Passphrase", { exact: true }).fill("wrong fixture words");
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Could not unlock with that passphrase.");
  await expect(page.getByLabel("Passphrase", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Passphrase", { exact: true })).toHaveAttribute("autocomplete", "off");
  await page.getByLabel("Passphrase", { exact: true }).fill(passphrase);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible();

  await app.restart();
  await page.goto(`${app.origin}/vault`);
  await expect(page.getByRole("heading", { name: "Vault locked" })).toBeVisible();
  await page.getByRole("link", { name: "Catalogue" }).click();
  await expect(page.getByRole("heading", { name: "Repository catalogue" })).toBeVisible();
});

test("warns active editors once, expires in both tabs and unlocks on the same repository", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  seedRepository(app.path);
  const url = `${app.origin}/repositories/fixture?section=setup`;
  await fixturePost(page.request, app.origin, "/api/setup", {
    action: "saveProfile", repositoryId: "fixture", label: "Development",
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Add variable" }).click();
  await page.getByLabel("Variable name").fill("API_KEY");
  await page.getByLabel("Example value").fill("example only");
  await page.getByRole("button", { name: "Save variable" }).click();
  await page.getByRole("button", { name: "Set actual value" }).click();
  await page.getByLabel("Actual value", { exact: true }).fill("saved test value");
  await page.getByRole("button", { name: "Save actual value" }).click();
  await expect(page.getByText("Actual value masked")).toBeVisible();
  const other = await page.context().newPage();
  await other.goto(url);
  await other.getByRole("button", { name: "Reveal actual value" }).click();
  await expect(other.getByText("saved test value")).toBeVisible();
  await page.getByRole("button", { name: "Set actual value" }).click();
  await page.getByLabel("Actual value", { exact: true }).fill("unsaved test value");
  const status = page.getByRole("group", { name: "Vault status" });
  const warning = status.getByRole("alert");
  await expect(warning).toHaveCount(0);
  const expires = async () => (await (await page.request.get(`${app.origin}/api/vault`)).json()).expires;
  const deadline = await expires();
  await app.advance(9 * 60_000 + 5000);
  await expect(warning).toContainText("Vault locks in less than a minute.");
  await warning.evaluate(element => element.setAttribute("data-original", "yes"));
  const checked = page.waitForResponse(response => response.url().endsWith("/api/vault"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await checked;
  await expect(warning).toHaveAttribute("data-original", "yes");
  await warning.getByRole("button", { name: "Dismiss vault warning" }).click();
  await page.getByLabel("Actual value", { exact: true }).fill("edited again");
  await expect(warning).toHaveCount(0);
  expect(await expires()).toBe(deadline);
  await app.advance(60_000);
  for (const tab of [page, other]) {
    await expect(tab.getByRole("group", { name: "Vault status" })).toContainText("Locked");
    await expect(tab.getByText("example only")).toHaveCount(0);
    await expect(tab.getByText("saved test value")).toHaveCount(0);
    await expect(tab.getByLabel("Actual value", { exact: true })).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Unlock vault" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Unlock vault" });
  await dialog.getByLabel("Passphrase").fill(fixturePassphrase);
  await dialog.getByRole("button", { name: "Unlock vault" }).click();
  for (const tab of [page, other]) {
    await expect(tab.getByText("Actual value masked")).toBeVisible();
    await expect(tab).toHaveURL(url);
    await tab.getByRole("button", { name: "Set actual value" }).click();
    await expect(tab.getByLabel("Actual value", { exact: true })).toHaveValue("");
  }

  // Hold a successful read across a lock so the old response arrives after the editor closes.
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/setup", async route => {
    const response = await route.fetch();
    ready.resolve();
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  const delivered = page.waitForResponse(response => response.url().endsWith("/api/setup"));
  await page.getByRole("button", { name: "Reveal actual value" }).click();
  await ready.promise;
  try {
    await other.getByRole("button", { name: "Lock now" }).click();
    await expect(status).toContainText("Locked");
    await expect(page.getByRole("button", { name: "Reveal actual value" })).toHaveCount(0);
  } finally { release.resolve(); }
  expect((await delivered).ok()).toBe(true);
  await expect(page.getByText("saved test value")).toHaveCount(0);
});

test("quiet pages skip the warning and Lock now clears tokens across tabs", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await app.advance(9 * 60_000 + 1000);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(app.origin);
  const status = page.getByRole("group", { name: "Vault status" });
  await expect(status).toContainText(/Unlocked · \d+ s/);
  await expect(status.getByRole("alert")).toHaveCount(0);
  const other = await page.context().newPage();
  await other.goto(`${app.origin}/connections`);
  const token = other.getByLabel("Fine-grained GitHub token");
  await expect(other.getByRole("button", { name: "Lock now" })).toBeVisible();
  await token.fill("test draft");
  await expect(other.getByRole("group", { name: "Vault status" }).getByRole("alert")).toBeVisible();
  await status.getByRole("button", { name: "Lock now" }).click();
  await expect(status).toContainText("Locked");
  await expect(token).toHaveValue("");
  await expect(other.getByRole("group", { name: "Vault status" })).toContainText("Locked");
  expect(await (await page.request.get(`${app.origin}/api/vault`)).json()).toMatchObject({ unlocked: false });
});

test("a tab without status updates hides secrets at its deadline without locking other sessions", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await page.clock.install();
  await page.goto(`${app.origin}/connections`);
  const status = page.getByRole("group", { name: "Vault status" });
  await expect(status).toContainText("Unlocked");
  const token = page.getByLabel("Fine-grained GitHub token");
  await token.fill("temporary draft");
  await page.route("**/api/vault", route => route.request().method() === "GET" ? route.abort() : route.continue());
  await page.clock.fastForward(11 * 60_000);
  await expect(token).toHaveValue("");
  await expect(status.getByRole("button", { name: "Lock now" })).toHaveCount(0);
  expect(await (await page.request.get(`${app.origin}/api/vault`)).json()).toMatchObject({ unlocked: true });
});
