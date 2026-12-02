import { expect } from "@playwright/test";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState } from "./data";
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
