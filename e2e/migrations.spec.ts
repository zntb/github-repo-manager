import { expect } from "@playwright/test";
import Database from "better-sqlite3";
import { test } from "./setup";

test("the catalogue opens a fresh database and retains data after restart", async ({ page, app }) => {
  await page.goto(app.origin);
  await expect(page.getByRole("heading", { name: "No repositories yet" })).toBeVisible();
  const db = new Database(app.path, { fileMustExist: true });
  try {
    db.exec(`INSERT INTO repository
      (id, node_id, name, full_name, owner, visibility, web_url, archived, fork, default_branch, github_created_at)
      VALUES ('local', 'stable', 'fixture', 'test/fixture', 'test', 'public',
              'https://github.com/test/fixture', 0, 0, 'main', '2026-12-01T00:00:00Z')`);
  } finally {
    db.close();
  }

  await app.restart();
  await page.goto(app.origin);
  await expect(page.getByText("test/fixture", { exact: true })).toBeVisible();
});
