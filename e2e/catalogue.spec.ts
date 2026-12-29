import { expect } from "@playwright/test";
import { githubState, seedNote, seedRepository } from "./data";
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
  const guide = page.getByRole("region", { name: "Get started in three steps" });
  await expect(guide.getByRole("listitem")).toHaveCount(3);
  await expect(guide.getByRole("link", { name: "Open Vault" })).toHaveAttribute("href", "/vault");
  await expect(guide.getByRole("link", { name: "Open Connections" })).toHaveAttribute("href", "/connections");
  await expect(guide.getByRole("link", { name: "Open Import" })).toHaveAttribute("href", "/import");
});

test("filters and sorts locally with GitHub unavailable and opens a labelled overview", async ({ app, page }) => {
  await page.goto(app.origin);
  await githubState(app.path, { offline: true });
  seedRepository(app.path, { id: "public", name: "open", owner: "beta", visibility: "public" });
  seedRepository(app.path, { id: "recent", name: "recent" });
  seedRepository(app.path, { id: "older", name: "older", modified: "2025-11-01T10:00:00Z" });
  await page.reload();
  const search = page.getByLabel("Search", { exact: true });
  await expect(async () => {
    await page.keyboard.press("/");
    await expect(search).toBeFocused({ timeout: 1000 });
  }).toPass();
  await page.keyboard.type("alpha");
  await expect(search).toHaveValue("alpha");
  await search.fill("");
  await page.getByText("Saved views", { exact: true }).click();
  await expect(page.getByLabel("View name")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("details[open]")).toHaveCount(0);
  const padding = async () => page.getByRole("row").nth(1).locator("td").first()
    .evaluate(element => Number.parseFloat(getComputedStyle(element).paddingTop));
  const roomy = await padding();
  await page.getByLabel("Compact rows").check();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/[?&]compact=true/);
  await expect(page.getByLabel("Compact rows")).toBeChecked();
  expect(await padding()).toBeLessThan(roomy);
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

test("returns to the same catalogue search after switching sections and reloading", async ({ app, page }) => {
  await page.goto(app.origin);
  seedRepository(app.path, { id: "matching", owner: "zntb", name: "matching" });
  seedRepository(app.path, { id: "other", name: "other" });
  const url = `${app.origin}/?search=&account=&owner=zntb&visibility=&stack=&sync=&access=&freshness=&sort=created&direction=desc`;
  await page.goto(url);
  await page.getByRole("link", { name: "zntb/matching" }).click();
  const back = page.getByRole("link", { name: "Back to catalogue" });
  await expect(back).toHaveAttribute("href", url.slice(app.origin.length));
  for (const name of ["Stack", "Setup & Environment", "Notes"]) {
    const section = page.getByRole("navigation", { name: "Repository sections" }).getByRole("link", { name });
    await section.click();
    await expect(section).toHaveAttribute("aria-current", "page");
  }
  await page.reload();
  await back.press("Enter");
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("combobox", { name: "Owner", exact: true })).toHaveValue("zntb");
  await expect(page.getByLabel("Sort by")).toHaveValue("created");
  await expect(page.getByLabel("Direction")).toHaveValue("desc");
  await expect(page.getByRole("rowheader")).toHaveText(["zntb/matching"]);

  await page.goto(`${app.origin}/repositories/other?section=notes&returnTo=https://example.com`);
  await expect(back).toHaveAttribute("href", "/");
});

test("finds a repository by words that only appear in its notes", async ({ app, page }) => {
  await page.goto(app.origin);
  seedRepository(app.path, { id: "noted", name: "noted" });
  seedRepository(app.path, { id: "plain", name: "plain" });
  seedNote(app.path, { repositoryId: "noted", title: "Deploy", body: "Uses the banana pipeline." });
  await page.reload();
  await page.getByLabel("Search", { exact: true }).fill("banana");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("rowheader")).toHaveText(["alpha/noted"]);
  await page.getByRole("link", { name: "alpha/noted" }).click();
  await page.getByRole("link", { name: "Back to catalogue" }).click();
  await expect(page.getByLabel("Search", { exact: true })).toHaveValue("banana");
  await expect(page.getByRole("rowheader")).toHaveText(["alpha/noted"]);
  await page.getByLabel("Search", { exact: true }).fill("missing");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("No repositories match these filters.")).toBeVisible();
});

test("exports the filtered catalogue as a download without secrets", async ({ app, page }) => {
  await page.goto(app.origin);
  seedRepository(app.path, { id: "exported", name: "exported" });
  await page.reload();
  const csv = await page.request.get(`${app.origin}/api/export?format=csv&visibility=private`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(csv.headers()["content-disposition"]).toContain("attachment");
  const body = await csv.text();
  expect(body.split("\r\n")[0]).toContain("Repository,Owner,Visibility");
  expect(body).toContain("alpha/exported,alpha,private");
  expect(body).not.toContain("github_pat");
  const json = await (await page.request.get(`${app.origin}/api/export?format=json`)).json();
  expect(json.repositories).toContainEqual(expect.objectContaining({ fullName: "alpha/exported", notes: "0" }));
  const empty = await page.request.get(`${app.origin}/api/export?format=json&visibility=private&publicOnly=true`);
  expect((await empty.json()).repositories).toEqual([]);
  for (const invalid of ["publicOnly=yes", "excludePersonalTags=true&excludePersonalTags=false"]) {
    expect((await page.request.get(`${app.origin}/api/export?${invalid}`)).status()).toBe(400);
  }
});

test("keeps repository rows, filters and navigation usable on a narrow phone", async ({ app, page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(app.origin);
  seedRepository(app.path, { id: "mobile", name: "repository-with-a-long-name-for-small-screens" });
  await page.reload();

  await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Catalogue" }))
    .toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("cell").filter({ hasText: "Visibility" })).toBeVisible();
  await expect(page.getByRole("rowheader")).toContainText("alpha/repository-with-a-long-name-for-small-screens");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await page.getByLabel("Visibility").selectOption("private");
  await page.getByRole("button", { name: "Apply" }).click();
  await page.getByRole("rowheader").getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
