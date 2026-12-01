import { expect } from "@playwright/test";
import { githubState, seedRepository } from "./data";
import { test } from "./setup";

test("the loopback catalogue is usable from the keyboard", async ({ app, page }) => {
  await page.goto(app.origin);
  await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:/);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Repository catalogue" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No repositories yet" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
});

test("filters and sorts locally with GitHub unavailable and opens a labelled overview", async ({ app, page }) => {
  await page.goto(app.origin);
  await githubState(app.path, { offline: true });
  seedRepository(app.path, { id: "public", name: "open", owner: "beta", visibility: "public" });
  seedRepository(app.path, { id: "recent", name: "recent" });
  seedRepository(app.path, { id: "older", name: "older", modified: "2025-11-01T10:00:00Z" });
  await page.reload();
  await page.getByLabel("Visibility").selectOption("private");
  await page.getByLabel("Sort by").selectOption("modified");
  await page.getByLabel("Direction").selectOption("desc");
  await page.getByLabel("Group by primary stack").check();
  await page.getByRole("button", { name: "Apply" }).click();
  const group = page.getByRole("region", { name: "Unclassified" });
  await expect(group.getByRole("rowheader")).toHaveText(["alpha/recent", "alpha/older"]);
  await group.getByRole("link", { name: "alpha/recent" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText("Modified on GitHub")).toBeVisible();
  await expect(page.getByText("Latest default-branch commit date")).toBeVisible();
  await expect(page.getByText("Last local edit")).toBeVisible();
  await expect(page.getByText("Local only")).toBeVisible();
});
