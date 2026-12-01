import { expect, test } from "@playwright/test";

test("the loopback catalogue is usable from the keyboard", async ({ page }) => {
  await page.goto(process.env.E2E_ORIGIN!);
  await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:/);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Repository catalogue" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No repositories yet" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
});
