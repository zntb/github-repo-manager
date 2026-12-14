import { expect } from "@playwright/test";
import { githubState, seedRepository } from "./data";
import { test } from "./setup";

test("creates, edits, and deletes notes offline and confirms repository removal", async ({ app, page }) => {
  await page.goto(app.origin);
  await githubState(app.path, { offline: true });
  seedRepository(app.path);
  await page.goto(`${app.origin}/repositories/fixture?section=notes`);
  await expect(page.getByText("No notes yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add note" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Note title")).toHaveCount(0);
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByLabel("Note title").fill("Install checklist");
  await page.getByLabel("Note body").fill("Plain <markup>\nSecond line");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("heading", { name: "Install checklist" })).toBeVisible();
  await expect(page.getByText("Plain <markup> Second line")).toBeVisible();
  await page.getByRole("button", { name: "Edit note" }).click();
  await page.getByLabel("Note title").fill("Updated checklist");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("heading", { name: "Updated checklist" })).toBeVisible();
  await page.getByRole("button", { name: "Delete note" }).click();
  await expect(page.getByText("No notes yet.")).toBeVisible();

  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Remove from catalogue" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "alpha/fixture" })).toBeVisible();
  await page.getByRole("button", { name: "Remove from catalogue" }).click();
  await page.getByRole("button", { name: "Confirm local removal" }).click();
  await expect(page.getByRole("heading", { name: "No repositories yet" })).toBeVisible();
});
