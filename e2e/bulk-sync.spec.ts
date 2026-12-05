import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState, seedRepository } from "./data";
import { test } from "./setup";

test("shows bulk outcomes, defers rate-limited work, and retries incomplete results after restart", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  const beta = await fixturePost<Array<{ id: string; label: string }>>(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  });
  await fixtureImport(page.request, app.origin, alpha);
  await fixtureImport(page.request, app.origin, alpha, "alpha/extra", "node-extra");
  await fixtureImport(page.request, app.origin, beta.find(credential => credential.label === "Beta")!.id, "beta/public", "node-beta");
  await githubState(app.path, { rateLimit: "alpha/extra", partialFor: "beta/public" });

  await page.goto(app.origin);
  const summary = page.getByRole("region", { name: "Bulk sync" });
  const row = (name: string) => summary.getByRole("listitem").filter({ hasText: name });
  await summary.getByRole("button", { name: "Sync all linked repositories" }).click();
  await expect(summary.getByRole("alert")).toContainText("Bulk sync incomplete");
  await expect(summary.getByRole("alert")).toContainText("1 of 3 repositories synced successfully.");
  await expect(row("alpha/core")).toContainText("Complete");
  await expect(row("alpha/extra")).toContainText("Deferred");
  await expect(row("beta/public")).toContainText("Partial");

  seedRepository(app.path, { id: "local", name: "local" });
  const catalogue = page.getByRole("table", { name: "Repositories" });
  const views = page.getByRole("navigation", { name: "Catalogue views" });
  const filters = page.getByRole("form", { name: "Filter repositories" });
  await views.getByRole("link", { name: "Needs attention" }).click();
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/extra", "beta/public"]);
  await expect(views.getByRole("link", { name: "Needs attention" })).toHaveAttribute("aria-current", "page");
  await filters.getByLabel("Sync status").selectOption("partial");
  await filters.getByLabel("Last complete sync").selectOption("never");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(catalogue.getByRole("rowheader")).toHaveText(["beta/public"]);
  await page.reload();
  await expect(filters.getByLabel("Sync status")).toHaveValue("partial");
  await expect(filters.getByLabel("Last complete sync")).toHaveValue("never");
  await filters.getByRole("link", { name: "Clear" }).click();
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/extra", "beta/public"]);
  await views.getByRole("link", { name: "All repositories" }).click();
  await filters.getByLabel("GitHub access").selectOption("local");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/local"]);

  await page.setViewportSize({ width: 400, height: 500 });
  await summary.focus();
  await summary.press("End");
  await expect.poll(() => summary.evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
  await expect(summary.getByRole("button", { name: "Retry incomplete syncs" })).toBeInViewport();

  await app.restart();
  await page.goto(app.origin);
  await expect(row("alpha/extra")).toContainText("Deferred");
  await githubState(app.path, {});
  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
  await summary.getByRole("button", { name: "Retry incomplete syncs" }).click();
  await expect(summary.getByRole("status")).toContainText("Bulk sync completed successfully");
  await expect(summary.getByRole("status")).toContainText("2 of 2 repositories synced successfully.");
  await expect(row("alpha/extra")).toContainText("Complete");
  await expect(row("beta/public")).toContainText("Complete");
  await expect(row("alpha/core")).toContainText("Complete");
});

test("discovers all connected accounts from an empty catalogue and flags unavailable repositories", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await fixtureCredential(page.request, app.origin);
  await fixturePost(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  });

  await page.goto(app.origin);
  const bulk = page.getByRole("region", { name: "Bulk sync" });
  const discover = bulk.getByRole("button", { name: "Discover and sync all connections" });
  const catalogue = page.getByRole("table", { name: "Repositories" });
  await discover.click();
  await expect(bulk.getByRole("status")).toContainText("New repositories added to the catalogue: 4.");
  await expect(catalogue.getByRole("link", { name: "alpha/extra" })).toBeVisible();
  await expect(catalogue.getByRole("link", { name: "beta/public" })).toBeVisible();

  await githubState(app.path, { missingExtra: true });
  await discover.click();
  await expect(bulk.getByRole("alert")).toContainText("New repositories added to the catalogue: 0.");
  await expect(bulk.getByRole("listitem").filter({ hasText: "alpha/extra" }))
    .toContainText("Review needed. GitHub could not confirm access or availability with any linked credential.");
  await expect(catalogue.getByRole("link", { name: "alpha/extra" })).toBeVisible();
  await page.getByRole("link", { name: "Needs attention" }).click();
  const filters = page.getByRole("form", { name: "Filter repositories" });
  await filters.getByLabel("GitHub access").selectOption("review");
  await filters.getByLabel("Last complete sync").selectOption("recent");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/extra"]);
  await expect(catalogue.getByRole("cell", { name: "Review needed" })).toBeVisible();
});
