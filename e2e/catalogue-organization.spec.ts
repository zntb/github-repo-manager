import { expect } from "@playwright/test";
import Database from "better-sqlite3";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
import { test } from "./setup";

test("saves bookmarkable views and retains offline favorites and tags through a GitHub rename", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const personal = await fixtureCredential(page.request, app.origin);
  const work = await fixtureCredential(page.request, app.origin, "work");
  await fixtureImport(page.request, app.origin, personal);
  await fixtureImport(page.request, app.origin, personal, "alpha/extra", "node-extra");
  await fixturePost(page.request, app.origin, "/api/vault", { action: "lock" });
  await githubState(app.path, { offline: true });

  await page.goto(`${app.origin}/?direction=desc`);
  const catalogue = page.getByRole("table", { name: "Repositories" });
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/extra", "alpha/core"]);
  await catalogue.getByRole("button", { name: "Favorite alpha/core" }).click();
  await expect(catalogue.getByRole("button", { name: "Favorite alpha/core" })).toHaveAttribute("aria-pressed", "true");
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/core", "alpha/extra"]);
  const path = await catalogue.getByRole("link", { name: "alpha/core" }).getAttribute("href");
  if (!path) throw new Error("Missing repository route");
  await catalogue.getByRole("link", { name: "alpha/core" }).click();
  const tags = page.getByRole("region", { name: "Personal tags" });
  await tags.getByLabel("Personal tag").fill("Follow-up");
  await tags.getByRole("button", { name: "Add tag" }).click();
  await expect(tags.getByRole("link", { name: "follow-up" })).toBeVisible();
  await tags.getByRole("link", { name: "follow-up" }).click();
  const filters = page.getByRole("form", { name: "Filter repositories" });
  await expect(filters.getByLabel("Personal tag")).toHaveValue("follow-up");
  await filters.getByLabel("Favorites only").check();
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/[?&]favorites=true/);
  await page.getByText("Saved views", { exact: true }).click();
  await page.getByLabel("View name").fill("Follow-up projects");
  await page.getByRole("button", { name: "Save current view" }).click();
  const view = page.getByRole("link", { name: "Follow-up projects" });
  const bookmark = "/?tag=follow-up&favorites=true";
  await expect(view).toHaveAttribute("href", bookmark);
  await page.getByLabel("View name").fill("follow-up PROJECTS");
  await page.getByRole("button", { name: "Save current view" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("A saved view already uses this name.");

  await app.restart();
  await page.goto(app.origin);
  await page.getByText("Saved views", { exact: true }).click();
  await view.click();
  await expect(page).toHaveURL(`${app.origin}${bookmark}`);
  await expect(catalogue.getByRole("rowheader")).toHaveCount(1);
  await expect(catalogue.getByRole("link", { name: "alpha/core" })).toBeVisible();
  await expect(catalogue.getByRole("rowheader")).toContainText("follow-up");

  await githubState(app.path, {});
  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
  await fixtureImport(page.request, app.origin, work, "workspace/core-renamed", "node-core");
  const repositoryPath = new URL(path, app.origin).pathname;
  const repositoryId = decodeURIComponent(repositoryPath.slice("/repositories/".length));
  await fixturePost(page.request, app.origin, "/api/preferred-credential", { repositoryId, credentialId: work });
  const synced = await fixturePost<{ status: string }>(page.request, app.origin, "/api/sync", { repositoryId });
  expect(synced.status).toBe("complete");
  await page.goto(`${app.origin}${bookmark}`);
  const renamed = catalogue.getByRole("link", { name: "workspace/core-renamed" });
  await expect(renamed).toHaveAttribute("href", `${repositoryPath}?tag=follow-up&favorites=true`);
  await expect(catalogue.getByRole("button", { name: "Favorite workspace/core-renamed" })).toHaveAttribute("aria-pressed", "true");
  await renamed.click();
  await expect(tags.getByRole("link", { name: "follow-up" })).toBeVisible();
  await tags.getByRole("button", { name: "Remove tag follow-up" }).click();
  await expect(tags.getByRole("link", { name: "follow-up" })).toHaveCount(0);
  await page.goto(`${app.origin}${bookmark}`);
  await expect(page.getByText("No repositories match these filters.")).toBeVisible();
  await page.getByText("Saved views", { exact: true }).click();
  await page.getByRole("button", { name: "Remove saved view Follow-up projects" }).click();
  await expect(view).toHaveCount(0);
});

test("paginates grouped catalogue rows and bulk results while keeping retries scoped correctly", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const credential = await fixtureCredential(page.request, app.origin);
  const db = new Database(app.path, { fileMustExist: true });
  try {
    const repo = db.prepare(`INSERT INTO repository
      (id,node_id,name,full_name,owner,visibility,web_url,archived,fork,default_branch,github_created_at)
      VALUES (?, ?, ?, ?, 'alpha', 'private', ?, 0, 0, 'main', '2025-01-01')`);
    const stack = db.prepare("INSERT INTO stack_override (repository_id, primary_stack, additions, suppressions) VALUES (?, ?, '[]', '[]')");
    const report = db.prepare("INSERT INTO bulk_sync_result (repository_id, position, status, message, attempted_at) VALUES (?, ?, ?, 'Fixture result.', '2026-01-01')");
    const link = db.prepare("INSERT INTO repository_credential (repository_id, credential_id, access, checked_at) VALUES (?, ?, 'available', '2026-01-01')");
    db.transaction(() => {
      for (let index = 1; index <= 120; index++) {
        const id = `repo-${index}`;
        const fullName = `alpha/${id}`;
        repo.run(id, `node-${id}`, id, fullName, `https://github.com/${fullName}`);
        stack.run(id, index > 60 ? "Next.js" : "Go");
        const incomplete = index === 2 || index === 109;
        report.run(id, index, incomplete ? "failed" : "complete");
        if (incomplete) link.run(id, credential);
      }
    })();
  } finally { db.close(); }

  const initialUrl = `${app.origin}/?owner=alpha&direction=desc&group=true`;
  await page.goto(initialUrl);
  const rows = page.getByRole("table", { name: "Repositories" }).getByRole("rowheader");
  const cataloguePages = page.getByRole("navigation", { name: "Catalogue pages" });
  const bulk = page.getByRole("region", { name: "Bulk sync" });
  const reportRows = bulk.getByRole("listitem");
  const reportPages = bulk.getByRole("navigation", { name: "Bulk sync result pages" });
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toHaveText("alpha/repo-120");
  await expect(reportRows).toHaveCount(50);
  await expect(page.getByRole("button", { name: "Retry visible incomplete syncs (1)", exact: true })).toBeVisible();
  await cataloguePages.getByRole("link", { name: "Next" }).click();
  await expect(cataloguePages).toContainText("Page 2 of 3");
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toHaveText("alpha/repo-70");
  await expect(rows.last()).toHaveText("alpha/repo-21");
  await expect(page.getByRole("region", { name: "Next.js" }).getByRole("rowheader")).toHaveCount(10);
  await expect(page.getByRole("region", { name: "Go" }).getByRole("rowheader")).toHaveCount(40);
  await expect(page.getByRole("button", { name: /Retry visible incomplete syncs/ })).toHaveCount(0);

  await reportPages.getByRole("link", { name: "Next" }).click();
  await expect(reportPages).toContainText("Page 2 of 3");
  await expect(cataloguePages).toContainText("Page 2 of 3");
  await expect(reportRows.first()).toContainText("alpha/repo-51");
  await expect(reportRows).toHaveCount(50);
  await page.goBack();
  await expect(reportPages).toContainText("Page 1 of 3");
  await expect(cataloguePages).toContainText("Page 2 of 3");
  await page.goBack();
  await expect(page).toHaveURL(initialUrl);
  await expect(rows.first()).toHaveText("alpha/repo-120");
  await expect(page.getByRole("combobox", { name: "Owner", exact: true })).toHaveValue("alpha");
  await bulk.getByRole("button", { name: "Retry eligible now (2)", exact: true }).click();
  await expect(bulk.getByRole("alert")).toContainText("0 of 2 repositories synced successfully.");
  await expect(reportRows).toHaveCount(2);
  await bulk.getByRole("link", { name: "Latest per repository" }).click();
  await expect(reportPages).toContainText("Page 1 of 3");
  await reportPages.getByRole("link", { name: "Next" }).click();
  await expect(reportRows.first()).toContainText("alpha/repo-51");
  await expect(bulk.getByLabel("Result counts").locator("dd")).toHaveText(["118", "0", "0", "2", "0"]);
  const pagedUrl = page.url();
  await reportRows.first().getByRole("link", { name: "alpha/repo-51" }).click();
  await page.getByRole("link", { name: "Back to catalogue" }).click();
  await expect(page).toHaveURL(pagedUrl);
  await expect(reportPages).toContainText("Page 2 of 3");
  await expect(reportRows.first()).toContainText("alpha/repo-51");
});
