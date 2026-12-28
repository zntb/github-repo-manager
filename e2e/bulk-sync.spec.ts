import { expect } from "@playwright/test";
import type { BulkState, SyncOutcome } from "../src/lib/sync";
import { fixtureCredential, fixtureImport, fixturePassphrase, fixturePost, githubState, seedRepository } from "./data";
import { test } from "./setup";

test("chooses GitHub accounts for discovery, thorough sync and linked sync", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await fixtureCredential(page.request, app.origin);
  await fixturePost(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  });
  await page.goto(app.origin);
  const panel = page.getByRole("region", { name: "Bulk sync" });
  const table = page.getByRole("table", { name: "Repositories" });
  const all = panel.getByRole("checkbox", { name: "All accounts" });
  const alpha = panel.getByRole("checkbox", { name: "@alpha" });
  const beta = panel.getByRole("checkbox", { name: "@beta" });
  const discover = panel.getByRole("button", { name: "Discover and sync selected accounts" });
  await expect(all).toBeChecked();
  await all.uncheck();
  await expect(discover).toBeDisabled();
  await beta.check();
  await discover.click();
  await expect(panel.getByRole("status")).toContainText("New repositories added to the catalogue: 1.");
  await expect(table.getByRole("rowheader")).toHaveText(["beta/public"]);

  await alpha.check();
  await beta.uncheck();
  await githubState(app.path, { rejectBetaDiscovery: true, rejected: "beta/public" });
  await panel.getByRole("button", { name: "Discover and thoroughly sync selected accounts" }).click();
  await expect(panel.getByRole("status")).toContainText("3 of 3 repositories synced successfully.");
  await expect(panel.getByRole("listitem")).toHaveCount(3);
  await expect(panel.getByText("beta/public")).toHaveCount(0);

  await githubState(app.path, {});
  await all.check();
  await alpha.uncheck();
  await panel.getByRole("button", { name: "Sync linked repositories for selected accounts" }).click();
  await expect(panel.getByRole("status")).toContainText("1 of 1 repositories synced successfully.");
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel.getByText("beta/public")).toBeVisible();
  await all.check();
  await panel.getByRole("button", { name: "Sync all linked repositories" }).click();
  await expect(panel.getByRole("status")).toContainText("4 of 4 repositories synced successfully.");
});

test("previews all accounts independently of the filter and limits discovery, fallback and retries to the filtered login", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  await fixtureCredential(page.request, app.origin, "work");
  const connected = await fixturePost<Array<{ id: string; label: string }>>(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  });
  await fixtureImport(page.request, app.origin, alpha);
  await fixtureImport(page.request, app.origin, alpha, "alpha/extra", "node-extra");
  await githubState(app.path, { shareCore: true });
  await fixtureImport(page.request, app.origin, connected.find(row => row.label === "Beta")!.id);
  await page.goto(app.origin);
  const filters = page.getByRole("form", { name: "Filter repositories" });
  const account = filters.getByRole("combobox", { name: "Account", exact: true });
  const [betaId] = await account.selectOption({ label: "beta" });
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("rowheader")).toHaveText(["alpha/core"]);
  const panel = page.getByRole("region", { name: "Bulk sync" });
  const preview = panel.getByRole("group", { name: "Sync selection" });
  await expect(preview).toContainText("2 accounts · 3 credentials · 2 linked repositories");
  await expect(preview).toContainText("@alpha, @beta");
  await expect(preview).toContainText("Discovery may add more repositories.");
  await panel.getByRole("checkbox", { name: "@beta" }).uncheck();
  await expect(preview).toContainText("1 account · 2 credentials · 2 linked repositories");
  await preview.getByRole("button", { name: "Use filtered account" }).press("Enter");
  await expect(preview).toContainText("1 account · 1 credential · 1 linked repository");
  await expect(preview).not.toContainText("@alpha");
  await expect(panel.getByRole("checkbox", { name: "@beta" })).toBeChecked();
  await expect(panel.getByRole("button", { name: "Use filtered account" })).toHaveCount(0);
  // Beta can now discover beta/public but only the unselected alpha login can read the shared repository.
  await githubState(app.path, {});
  await panel.getByRole("button", { name: "Discover and sync selected accounts" }).click();
  await expect(panel.getByRole("alert")).toContainText("1 of 2 repositories synced successfully.");
  await expect(preview).toContainText("1 account · 1 credential · 2 linked repositories");
  const state = async () => (await page.request.get(`${app.origin}/api/sync`)).json() as Promise<BulkState>;
  expect((await state()).run).toMatchObject({ accountIds: [betaId], discovery: { total: 1, added: 1 } });
  await page.reload();
  await expect(preview).not.toContainText("@alpha");
  await githubState(app.path, { shareCore: true });
  await panel.getByRole("button", { name: "Retry eligible now (1)" }).click();
  await expect(panel.getByRole("status")).toContainText("1 of 1 repositories synced successfully.");
  expect((await state()).run).toMatchObject({ accountIds: [betaId], mode: "selected" });
});

test("a disconnected account invalidates an all-accounts preview before any sync starts", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  await fixturePost(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(app.origin);
  const panel = page.getByRole("region", { name: "Bulk sync" });
  const preview = panel.getByRole("group", { name: "Sync selection" });
  await expect(preview).toContainText("2 accounts · 2 credentials · 0 linked repositories");
  const { version } = await fixturePost<{ version: string }>(page.request, app.origin, "/api/credentials",
    { action: "previewDisconnect", credentialId: alpha });
  await fixturePost(page.request, app.origin, "/api/credentials", { action: "disconnect", credentialId: alpha, version });
  const discover = panel.getByRole("button", { name: "Discover and sync all connections" });
  await discover.click();
  await expect(panel.getByRole("alert")).toContainText("Review the sync selection");
  expect((await (await page.request.get(`${app.origin}/api/sync`)).json()).run).toBeNull();
  await expect(panel.getByRole("checkbox", { name: "@alpha" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Discover and sync selected accounts" })).toBeDisabled();
  await panel.getByRole("checkbox", { name: "@beta" }).check();
  await expect(preview).toContainText("1 account · 1 credential · 0 linked repositories");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await discover.click();
  await expect(panel.getByRole("status")).toContainText("1 of 1 repositories synced successfully.");
});

test("marks progress stale after repeated polling failures and recovers without resubmitting", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  await fixtureImport(page.request, app.origin, alpha);
  await page.goto(app.origin);
  const panel = page.getByRole("region", { name: "Bulk sync" });
  let failures = 0;
  let submissions = 0;
  let online = false;
  await page.route("**/api/sync", route => {
    if (route.request().method() === "POST") submissions++;
    else if (submissions && !online) {
      failures++;
      return route.fulfill({ status: 503 });
    }
    return route.continue();
  });
  await panel.getByRole("button", { name: "Sync all linked repositories" }).click();
  await expect(panel.getByRole("alert")).toContainText("Sync progress is stale");
  expect(failures).toBeGreaterThanOrEqual(3);
  await expect(panel.getByRole("status")).toContainText("0 of 1 repositories processed");
  await expect(panel.getByText(/remaining/)).toHaveCount(0);
  online = true;
  await expect(panel.getByRole("status")).toContainText("1 of 1 repositories synced successfully.");
  await expect(panel.getByText("Sync progress is stale")).toHaveCount(0);
  expect(submissions).toBe(1);
});

test("shows bulk outcomes, defers rate-limited work, and retries incomplete results after restart", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  const beta = await fixturePost<Array<{ id: string; label: string }>>(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  });
  await fixtureImport(page.request, app.origin, alpha);
  await fixtureImport(page.request, app.origin, alpha, "alpha/extra", "node-extra");
  await fixtureImport(page.request, app.origin, beta.find(credential => credential.label === "Beta")!.id, "beta/public", "node-beta");
  await githubState(app.path, { rateLimit: "alpha/extra", partialFor: "beta/public", retryAfter: 120 });

  await page.goto(app.origin);
  const summary = page.getByRole("region", { name: "Bulk sync" });
  const row = (name: string) => summary.getByRole("listitem").filter({ hasText: name });
  await summary.getByRole("button", { name: "Sync all linked repositories" }).click();
  await expect(summary.getByRole("alert")).toContainText("Bulk sync incomplete");
  await expect(summary.getByRole("alert")).toContainText("1 of 3 repositories synced successfully.");
  await expect(row("alpha/core")).toContainText("Complete");
  await expect(row("alpha/extra")).toContainText("Deferred");
  await expect(row("alpha/extra").getByText("Next eligible retry")).toBeVisible();
  await expect(row("beta/public")).toContainText("Partial");
  await expect(summary.getByText("Sync requested for @alpha, @beta.")).toBeVisible();
  await expect(summary.getByText(/^Started /).locator("time")).toHaveAttribute("datetime", /T/);
  const counts = summary.getByLabel("Result counts");
  await expect(counts.locator("dd")).toHaveText(["1", "0", "1", "0", "1"]);
  const wait = row("alpha/extra").locator("time");
  const local = await wait.evaluate(element => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long" })
    .format(new Date(element.getAttribute("datetime")!)));
  await expect(wait).toHaveText(local);
  await expect(summary.getByRole("button", { name: "Retry eligible now (1)" })).toBeEnabled();
  await summary.getByRole("checkbox", { name: "@beta" }).uncheck();
  await expect(summary.getByRole("button", { name: "Retry eligible now (0)" })).toBeDisabled();
  await summary.getByRole("checkbox", { name: "All accounts" }).check();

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
  const allRepositories = views.getByRole("link", { name: "All repositories" });
  await allRepositories.click();
  await expect(allRepositories).toHaveAttribute("aria-current", "page");
  await filters.getByLabel("GitHub access").selectOption("local");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/local"]);

  await page.setViewportSize({ width: 400, height: 500 });
  await summary.focus();
  await summary.press("End");
  await expect.poll(() => summary.evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
  await expect(summary.getByRole("button", { name: "Retry eligible now (1)" })).toBeInViewport();

  await app.restart();
  await page.goto(app.origin);
  await expect(row("alpha/extra")).toContainText("Deferred");
  await githubState(app.path, {});
  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
  await expect(summary.getByRole("button", { name: "Retry eligible now (1)" })).toBeEnabled();
  await app.advance(121_000);
  await summary.getByRole("button", { name: "Retry eligible now (2)" }).click();
  await expect(summary.getByRole("status")).toContainText("Bulk sync completed successfully");
  await expect(summary.getByRole("status")).toContainText("2 of 2 repositories synced successfully.");
  await expect(row("alpha/extra")).toContainText("Complete");
  await expect(row("beta/public")).toContainText("Complete");
  await expect(summary.getByRole("listitem")).toHaveCount(2);
  await expect(counts.locator("dd")).toHaveText(["2", "0", "0", "0", "0"]);
  await summary.getByRole("link", { name: "Latest per repository" }).click();
  await expect(summary.getByRole("listitem")).toHaveCount(3);
  await expect(counts.locator("dd")).toHaveText(["3", "0", "0", "0", "0"]);
  await expect(row("alpha/core")).toContainText("Complete");
  await page.reload();
  await expect(summary.getByRole("listitem")).toHaveCount(3);
  await summary.getByRole("link", { name: "This run" }).click();
  await expect(summary.getByRole("listitem")).toHaveCount(2);
  await expect(row("alpha/core")).toHaveCount(0);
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

  await githubState(app.path, { missingExtra: true, rejectBetaDiscovery: true });
  await discover.click();
  await expect(bulk.getByRole("alert")).toContainText("New repositories added to the catalogue: 0.");
  await expect(bulk.getByRole("alert").getByRole("link", { name: "Check connection" })).toHaveAttribute("href", "/connections");
  await expect(bulk.getByRole("listitem").filter({ hasText: "alpha/extra" }))
    .toContainText("Review needed. GitHub could not confirm access or availability with any linked credential.");
  await expect(catalogue.getByRole("link", { name: "alpha/extra" })).toBeVisible();
  const needsAttention = page.getByRole("link", { name: "Needs attention" });
  await needsAttention.click();
  await expect(needsAttention).toHaveAttribute("aria-current", "page");
  const filters = page.getByRole("form", { name: "Filter repositories" });
  await filters.getByLabel("GitHub access").selectOption("review");
  await filters.getByLabel("Last complete sync").selectOption("recent");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/extra"]);
  await expect(catalogue.getByRole("cell", { name: "Review needed" })).toBeVisible();

  const filteredUrl = page.url();
  const repositoryHref = await catalogue.getByRole("link", { name: "alpha/extra" }).getAttribute("href");
  const review = catalogue.getByRole("link", { name: "Review access" });
  const reviewHref = `${repositoryHref}#repository-credentials`;
  await expect(review).toHaveAttribute("href", reviewHref);
  await expect(bulk.getByRole("listitem").filter({ hasText: "alpha/extra" })
    .getByRole("link", { name: "Review access" })).toHaveAttribute("href", `${repositoryHref}&from=bulk#repository-credentials`);
  await githubState(app.path, { offline: true });
  await review.press("Enter");
  await expect(page).toHaveURL(new URL(reviewHref, app.origin).href);
  await expect(page.getByRole("heading", { name: "alpha/extra", exact: true })).toBeVisible();
  const details = page.getByRole("region", { name: "Repository credentials" });
  await expect(details.getByRole("heading")).toBeInViewport();
  await expect(details.getByRole("note")).toContainText("GitHub’s response leaves the repository’s availability unclear.");
  await expect(details.getByRole("link", { name: "Open repository on GitHub" }))
    .toHaveAttribute("href", "https://github.com/alpha/extra");
  await expect(details.getByRole("link", { name: "Manage connections" })).toHaveAttribute("href", "/connections");
  const linkedCredential = details.getByRole("listitem");
  await expect(linkedCredential).toHaveCount(1);
  await expect(linkedCredential).toContainText("Personal");
  await expect(linkedCredential).toContainText("Resource owner alpha");
  await expect(linkedCredential).toContainText("Access unconfirmed");
  await page.goBack();
  await expect(page).toHaveURL(filteredUrl);
  await expect(catalogue.getByRole("rowheader")).toHaveText(["alpha/extra"]);
});

test("a missing fork can be removed from the bulk report after confirmation and stays out of retries", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await fixtureCredential(page.request, app.origin);
  await githubState(app.path, { fork: "alpha/extra" });
  await page.goto(app.origin);
  const panel = page.getByRole("region", { name: "Bulk sync" });
  const discover = panel.getByRole("button", { name: "Discover and sync all connections" });
  await discover.click();
  await expect(panel.getByRole("status")).toContainText("3 of 3");
  const catalogue = page.getByRole("table", { name: "Repositories" });
  const fork = catalogue.getByRole("link", { name: "alpha/extra" });
  await expect(fork).toBeVisible();
  await githubState(app.path, { missingExtra: true });
  await discover.click();
  const alert = panel.getByRole("alert");
  await expect(alert).toContainText("Bulk sync needs review");
  await expect(alert).toContainText("2 of 3");
  await expect(alert).toContainText("alpha/extra");
  await expect(alert).toContainText("Fork");
  const remove = alert.getByRole("button", { name: "Remove from catalogue" });
  await remove.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("alpha/extra");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(fork).toBeVisible();
  await remove.click();
  await dialog.getByRole("button", { name: "Confirm local removal" }).click();
  await expect(panel.getByRole("status")).toContainText("Removed alpha/extra");
  await expect(panel.getByRole("status")).toContainText("2 of 2");
  await expect(fork).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /Retry eligible now/ })).toHaveCount(0);
  await page.reload();
  await expect(panel.getByRole("status")).toContainText("2 of 2");
  await discover.click();
  await expect(panel.getByRole("status")).toContainText("New repositories added to the catalogue: 0.");
  await expect(catalogue.getByRole("rowheader")).toHaveCount(2);
});

test("fast connections sync skips unchanged work while thorough sync refreshes it", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const credential = await fixtureCredential(page.request, app.origin);
  await fixtureImport(page.request, app.origin, credential);
  await page.goto(app.origin);
  const bulk = page.getByRole("region", { name: "Bulk sync" });
  const row = bulk.getByRole("listitem").filter({ hasText: "alpha/core" });
  const fast = bulk.getByRole("button", { name: "Discover and sync all connections", exact: true });
  await fast.click();
  await expect(row).toContainText("Repository refreshed.");
  await fast.click();
  await expect(row).toContainText("No changes since the last sync.");
  const request = page.waitForRequest(item => item.url().endsWith("/api/sync") && item.method() === "POST");
  await bulk.getByRole("button", { name: "Discover and thoroughly sync all connections" }).click();
  expect((await request).postDataJSON()).toEqual({ action: "connections-full", preview: [expect.stringMatching(/^[a-f0-9]{64}$/)] });
  await expect(row).toContainText("Repository refreshed.");
  await expect(bulk.getByRole("status")).toContainText("3 of 3 repositories synced successfully.");
});

test("shows sync recovery actions and retries only visible incomplete repositories", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  const [beta] = (await fixturePost<Array<{ id: string; label: string }>>(page.request, app.origin, "/api/credentials", {
    ownerKind: "personal", label: "Beta", resourceOwner: "beta", token: "github_pat_fixture_beta",
  })).filter(credential => credential.label === "Beta");
  await fixtureImport(page.request, app.origin, alpha);
  await fixtureImport(page.request, app.origin, alpha, "alpha/extra", "node-extra");
  await fixtureImport(page.request, app.origin, beta.id, "beta/public", "node-beta");
  await page.goto(app.origin);
  const table = page.getByRole("table", { name: "Repositories" });
  const pathFor = async (name: string) => {
    const path = await table.getByRole("link", { name }).getAttribute("href");
    if (!path) throw new Error(`Missing repository path for ${name}`);
    return path;
  };
  const corePath = await pathFor("alpha/core");
  const idFromPath = (path: string) => decodeURIComponent(path.slice("/repositories/".length));
  const coreId = idFromPath(corePath);
  const extraId = idFromPath(await pathFor("alpha/extra"));
  const betaId = idFromPath(await pathFor("beta/public"));
  await githubState(app.path, { partialFor: "alpha/core", rejected: "alpha/extra", rateLimit: "beta/public", retryAfter: 120 });
  const sync = (repositoryId: string) => fixturePost<SyncOutcome>(page.request, app.origin, "/api/sync", { repositoryId });
  await expect(sync(coreId)).resolves.toMatchObject({ status: "partial", failureCode: "scan-partial" });
  await expect(sync(extraId)).resolves.toMatchObject({ status: "failed", failureCode: "auth" });
  const limited = await sync(betaId);
  expect(limited).toMatchObject({ status: "deferred", failureCode: "rate-limit", retryAt: expect.any(Number) });

  await page.goto(`${app.origin}/?view=attention`);
  await expect(table.getByRole("link", { name: "Review stack scan" })).toHaveAttribute("href", `${corePath}?view=attention&section=stack`);
  await expect(table.getByRole("link", { name: "Check connection" })).toHaveAttribute("href", "/connections");
  await expect(table.getByText("Next eligible retry")).toBeVisible();
  await expect(table.getByText("The stack scan did not finish.")).toBeVisible();
  await expect(table.getByText("GitHub rejected the credential.")).toBeVisible();
  await expect(table.getByText("GitHub rate limit reached.")).toBeVisible();
  await expect(table.getByText("Next eligible retry").locator("time").first())
    .toHaveAttribute("datetime", new Date(limited.retryAt!).toISOString());
  await expect(page.getByRole("button", { name: "Retry visible incomplete syncs (3)" })).toBeVisible();

  const url = `${app.origin}/?view=attention&search=alpha%2Fcore`;
  await page.goto(url);
  const retry = page.getByRole("button", { name: "Retry visible incomplete syncs (1)" });
  await fixturePost(page.request, app.origin, "/api/vault", { action: "lock" });
  await retry.click();
  const unlock = page.getByRole("alert").getByRole("link", { name: "Unlock vault" });
  await expect(unlock).toHaveAttribute("href", "/vault");
  await expect(page).toHaveURL(url);

  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
  await githubState(app.path, {});
  const request = page.waitForRequest(item => item.url().endsWith("/api/sync") && item.method() === "POST");
  await retry.click();
  expect((await request).postDataJSON()).toEqual({ action: "bulk", ids: [coreId], visible: true,
    preview: [expect.any(String), expect.any(String)] });
  await expect(page.getByText("1 of 1 repositories synced successfully.")).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(page.getByText("No repositories needing attention match these filters.")).toBeVisible();
  await page.goto(`${app.origin}/?view=attention`);
  await expect(table.getByRole("rowheader")).toHaveText(["alpha/extra", "beta/public"]);
});

test("recovers a bulk run after restart and resumes only its saved pending work", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  await fixtureImport(page.request, app.origin, alpha);
  await fixtureImport(page.request, app.origin, alpha, "alpha/extra", "node-extra");
  await githubState(app.path, { commitDelay: 9000, delayFor: "alpha/extra" });
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(app.origin);
  const panel = page.getByRole("region", { name: "Bulk sync" });
  const otherTab = await page.context().newPage();
  await otherTab.goto(app.origin);
  const keyboardStart = page.waitForResponse(response => response.url().endsWith("/api/sync") &&
    response.request().method() === "POST");
  const [initiated, competing] = await Promise.all([
    keyboardStart,
    otherTab.request.post(`${app.origin}/api/sync`, { headers: { origin: app.origin }, data: { action: "bulk" } }),
    panel.getByRole("button", { name: "Sync all linked repositories" }).press("Enter"),
  ]);
  expect([initiated.status(), competing.status()].sort()).toEqual([202, 409]);
  await expect(panel).toBeFocused();
  const progress = panel.getByRole("status");
  await expect(progress).toContainText("1 of 2 repositories processed.");
  await expect(progress).toHaveAttribute("aria-live", "polite");
  await expect(progress).toHaveAttribute("aria-atomic", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expect(otherTab.getByRole("region", { name: "Bulk sync" }).getByRole("status"))
    .toContainText("1 of 2 repositories processed.");
  const state = async () => (await page.request.get(`${app.origin}/api/sync`)).json() as Promise<BulkState>;
  const checkpoint = await state();
  expect(checkpoint.run).toMatchObject({ status: "running", total: 2, processed: 1 });
  expect(checkpoint.summary).toMatchObject([{ fullName: "alpha/core", status: "complete" }]);
  await page.goto(`${app.origin}/connections`);
  await app.restart();
  await githubState(app.path, { rejected: "alpha/core" });
  await page.goto(app.origin);
  await expect(panel.getByRole("status")).toContainText("Bulk sync paused. 1 of 2 repositories processed.");
  await expect(panel.getByRole("link", { name: "Unlock vault" })).toBeVisible();
  await expect(panel.getByRole("listitem").filter({ hasText: "alpha/core" })).toContainText("Complete");
  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
  await panel.getByRole("button", { name: "Resume bulk sync" }).click();
  await expect(panel.getByRole("status")).toContainText("2 of 2 repositories synced successfully.");
  const finished = await state();
  expect(finished.run).toMatchObject({ id: checkpoint.run?.id, status: "completed", processed: 2 });
  expect(finished.summary[0]).toEqual(checkpoint.summary[0]);
  expect(finished.summary[1]).toMatchObject({ fullName: "alpha/extra", status: "complete" });
  await otherTab.close();
});

test("pauses on vault expiry and cancels pending work at the next repository boundary", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const alpha = await fixtureCredential(page.request, app.origin);
  await fixtureImport(page.request, app.origin, alpha);
  await fixtureImport(page.request, app.origin, alpha, "alpha/extra", "node-extra");
  await fixtureImport(page.request, app.origin, alpha, "alpha/hidden", "node-hidden");
  await githubState(app.path, { commitDelay: 4000, delayFor: "alpha/core" });
  await page.goto(app.origin);
  const panel = page.getByRole("region", { name: "Bulk sync" });
  await panel.getByRole("button", { name: "Sync all linked repositories" }).click();
  await expect(panel.getByRole("status")).toContainText("Processing alpha/core.");
  await expect(panel.getByText(/^\d+ remaining/)).toBeVisible();
  await app.advance(9 * 60_000 + 1000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const status = page.getByRole("group", { name: "Vault status" });
  await expect(status.getByRole("alert")).toContainText("resume a paused bulk sync");
  await app.advance(60_000);
  await expect(panel.getByRole("status")).toContainText("Bulk sync paused.");
  await expect(panel.getByRole("link", { name: "Unlock vault" })).toBeVisible();
  const state = async () => (await page.request.get(`${app.origin}/api/sync`)).json() as Promise<BulkState>;
  const paused = await state();
  expect(paused.run).toMatchObject({ status: "paused", pauseReason: "vault-locked", total: 3 });
  expect(paused.run!.processed).toBeLessThan(3);

  await githubState(app.path, { commitDelay: 2500 });
  await expect(status).toContainText("Locked");
  const pausedUrl = page.url();
  await panel.getByRole("link", { name: "Unlock vault" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Unlock vault" });
  await dialog.getByLabel("Passphrase").fill(fixturePassphrase);
  await dialog.getByRole("button", { name: "Unlock vault" }).click();
  await expect(status).toContainText("Unlocked");
  await expect(page).toHaveURL(pausedUrl);
  expect((await state()).run).toMatchObject({ id: paused.run!.id, status: "paused" });
  await panel.getByRole("button", { name: "Resume bulk sync" }).click();
  await expect(panel.getByRole("status")).toContainText("Processing alpha/");
  await panel.getByRole("button", { name: "Cancel bulk sync" }).click();
  await expect(panel.getByRole("status")).toContainText("Bulk sync cancelled.");
  const cancelled = await state();
  expect(cancelled.run).toMatchObject({ id: paused.run?.id, status: "cancelled" });
  expect(cancelled.run!.processed).toBeLessThan(3);
  expect(cancelled.summary.some(item => item.fullName === "alpha/hidden")).toBe(false);
  await page.reload();
  await expect(panel.getByRole("status")).toContainText("Bulk sync cancelled.");
  await expect(panel.getByRole("button", { name: "Sync all linked repositories" })).toBeEnabled();
});
