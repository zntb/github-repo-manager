import { expect } from "@playwright/test";
import { test } from "./setup";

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
