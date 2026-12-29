import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { fixturePost, seedNote, seedRepository } from "./data";
import { test } from "./setup";

test("downloads the previewed rows across filtered pages in both formats", async ({ app, page }) => {
  await page.goto(app.origin);
  const names: string[] = [];
  const publicNames: string[] = [];
  for (let index = 53; index >= 1; index--) {
    const name = `repo-${index}`;
    const visibility = index === 3 ? "internal" : index === 2 || index === 52 ? "private" : "public";
    seedRepository(app.path, { id: name, name, owner: "@team", visibility });
    names.push(`@team/${name}`);
    if (visibility === "public") publicNames.push(`@team/${name}`);
  }
  seedRepository(app.path, { name: "other-owner", visibility: "public" });
  seedNote(app.path, { repositoryId: "repo-1", body: "private note text" });
  await fixturePost(page.request, app.origin, "/api/catalogue", { action: "addTag", repositoryId: "repo-1", tag: "personal-marker" });
  await page.goto(`${app.origin}/?owner=%40team&direction=desc&page=2`);
  await expect(page.getByRole("rowheader")).toHaveCount(3);
  await page.getByRole("button", { name: "Export catalogue" }).click();
  const dialog = page.getByRole("dialog", { name: "Export catalogue" });
  const summary = dialog.getByRole("status");
  await expect(dialog).toContainText("53 repositories match your filters across all pages.");
  await expect(summary).toContainText("53 rows in the file");
  await expect(summary).toContainText("50 public · 2 private · 1 internal");
  await expect(summary).toContainText("Personal tags included");

  async function download(format: string) {
    const promise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: `Download ${format}` }).click();
    const file = await promise;
    expect(file.suggestedFilename()).toMatch(new RegExp(`^catalogue-[0-9-]+[.]${format.toLowerCase()}$`));
    const body = await readFile(await file.path(), "utf8");
    expect(body).not.toContain("private note text");
    return body;
  }

  for (const publicOnly of [false, true]) {
    await dialog.getByLabel("Public repositories only").setChecked(publicOnly);
    if (publicOnly) {
      await expect(summary).toContainText("50 rows in the file");
      await expect(summary).toContainText("50 public · 0 private · 0 internal");
    }
    for (const exclude of [false, true]) {
      await dialog.getByLabel("Exclude personal tags").setChecked(exclude);
      await expect(summary).toContainText(exclude ? "Personal tags excluded" : "Personal tags included");
      const expected = publicOnly ? publicNames : names;
      const csv = await download("CSV");
      const [header, ...lines] = csv.trimEnd().split("\r\n");
      expect(lines.map(line => line.split(",")[0])).toEqual(expected.map(name => `'${name}`));
      expect(header.includes("Personal tags")).toBe(!exclude);
      expect(csv.includes("personal-marker")).toBe(!exclude);
      const json = await download("JSON");
      const rows: Array<{ fullName: string }> = JSON.parse(json).repositories;
      expect(rows.map(row => row.fullName)).toEqual(expected);
      expect(rows.at(-1)).toMatchObject({ notes: "1" });
      expect(json.includes("personalTags")).toBe(!exclude);
      expect(json.includes("personal-marker")).toBe(!exclude);
    }
  }
});

test("reviews changed selections and empty results by keyboard on a narrow screen", async ({ app, page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(app.origin);
  seedRepository(app.path);
  await page.reload();
  const trigger = page.getByRole("button", { name: "Export catalogue" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog");
  const summary = dialog.getByRole("status");
  await expect(summary).toContainText("1 private");
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await dialog.getByLabel("Public repositories only").press("Space");
  await expect(summary).toContainText("No public repositories match");
  await expect(dialog.getByRole("button", { name: "Download CSV" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Download JSON" })).toBeDisabled();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(summary).toContainText("Personal tags excluded");
  seedRepository(app.path, { id: "another", name: "another" });
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("The catalogue changed");
  await expect(summary).toContainText("2 private");
  await expect(summary).toContainText("Personal tags excluded");
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download CSV" }).press("Enter");
  expect(await readFile(await (await download).path(), "utf8")).toContain("alpha/another");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});
