import { expect } from "@playwright/test";
import Database from "better-sqlite3";
import packageInfo from "../package.json" with { type: "json" };
import { fixtureCredential, fixturePassphrase, fixturePost, seedNote, seedRepository } from "./data";
import { test } from "./setup";

const endpoint = "/api/health?view=diagnostics";

test("only the reviewed diagnostic text reaches the clipboard, with no report submission", async ({ app, page }) => {
  const post = (path: string, data: unknown) => fixturePost(page.request, app.origin, path, data);
  await post("/api/vault", { action: "create", passphrase: fixturePassphrase });
  const credentialId = await fixtureCredential(page.request, app.origin);
  seedRepository(app.path, { name: "private-repository", owner: "private-owner" });
  seedNote(app.path, { title: "private-title", body: "private-note-body" });
  const db = new Database(app.path);
  try {
    db.exec(`
      UPDATE github_account SET login = 'private-login', name = 'private-account';
      UPDATE github_credential SET label = 'private-label', resource_owner = 'private-resource';
      INSERT INTO environment_profile (id, repository_id, label) VALUES ('profile', 'fixture', 'private-profile');
      INSERT INTO environment_variable (id, profile_id, name, example) VALUES ('variable', 'profile', 'PRIVATE_KEY', 'private-example');
      INSERT INTO setup_item (id, profile_id, kind, label, value) VALUES ('item', 'profile', 'install', 'private-item', 'private-command');
    `);
    db.prepare(`INSERT INTO repository_sync
      (repository_id, status, message, failure_code, attempted_at, commit_state)
      VALUES ('fixture', 'failed', 'private-error-message', 'permission', ?, 'unknown')`).run(new Date().toISOString());
  } finally { db.close(); }
  await post("/api/setup", {
    action: "saveActual", repositoryId: "fixture", profileId: "profile", variableId: "variable",
    revision: 1, actual: "private-environment-value", extra: "private-request-body",
  });
  await post("/api/backup", { action: "create" });
  await page.context().addCookies([{ name: "private-cookie", value: "private-cookie-value", url: app.origin }]);
  const cookies = await page.context().cookies();
  const expires = async () => (await (await page.request.get(app.origin + "/api/vault")).json()).expires;
  const deadline = await expires();
  expect(deadline).toBeGreaterThan(0);

  // Capture writes without replacing the developer's clipboard.
  const writes: string[] = [];
  await page.exposeFunction("recordClipboard", (text: string) => { writes.push(text); });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: Reflect.get(window, "recordClipboard") } });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  const requests: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin !== app.origin || request.method() !== "GET" ||
      (url.pathname.startsWith("/api/") && url.pathname !== "/api/vault")) {
      requests.push(`${request.method()} ${request.url()}`);
    }
  });
  await page.goto(app.origin + "/recovery");
  const panel = page.getByRole("region", { name: "Private diagnostic summary" });
  const copy = panel.getByRole("button", { name: "Copy diagnostic summary" });
  await expect(copy).toHaveCount(0);
  expect(requests).toEqual([]);
  const pending = page.waitForResponse(response => response.url().endsWith(endpoint));
  await panel.getByRole("button", { name: "Preview diagnostic summary" }).press("Enter");
  const response = await pending;
  expect(response.headers()["cache-control"]).toBe("no-store");
  const preview = panel.getByLabel("Diagnostic preview");
  await expect(preview).toBeFocused();
  await expect(preview).not.toBeEditable();
  const text = await preview.inputValue();
  expect(await response.json()).toEqual({ summary: text });
  expect(text.split("\n").map(line => line.replace(/ +/g, " "))).toEqual([
    `App version ${packageInfo.version}`, `Platform ${process.platform}`, "Migrations Current",
    "Last backup Just now", "Error codes permission", "Repositories 1", "Accounts 1", "Credentials 1", "Notes 1",
  ]);
  for (const secret of ["private-", "PRIVATE_KEY", "github_pat_fixture_alpha", credentialId, fixturePassphrase,
    app.path, ...cookies.map(cookie => cookie.value)]) expect(text).not.toContain(secret);
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  seedNote(app.path, { title: "another private-note" });
  await page.keyboard.press("Tab");
  await expect(copy).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Diagnostic summary copied.");
  expect(writes).toEqual([text]);
  expect(requests).toEqual([`GET ${app.origin}${endpoint}`]);
  expect(await expires()).toBe(deadline);
  await panel.getByRole("button", { name: "Refresh preview" }).click();
  await expect(preview).toHaveValue(/Notes +2/);
  await expect(panel.getByRole("status")).toHaveCount(0);
  expect(writes).toEqual([text]);
});

test("handles a failed preview and clipboard denial without exposing raw errors", async ({ app, page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async () => { throw new Error("private-clipboard-error"); },
    } });
  });
  await page.goto(app.origin + "/recovery");
  const panel = page.getByRole("region", { name: "Private diagnostic summary" });
  await page.route(app.origin + endpoint, route =>
    route.fulfill({ status: 500, json: { error: "private-server-error" } }), { times: 1 });
  const load = panel.getByRole("button", { name: "Preview diagnostic summary" });
  await load.click();
  await expect(panel.getByRole("alert")).toContainText("Could not load");
  await expect(panel).not.toContainText("private-server-error");
  await load.click();
  await panel.getByRole("button", { name: "Copy diagnostic summary" }).click();
  await expect(panel.getByRole("alert")).toContainText("Copy the selected preview manually.");
  await expect(panel).not.toContainText("private-clipboard-error");
  const preview = panel.getByLabel("Diagnostic preview");
  await expect(preview).toBeFocused();
  expect(await preview.evaluate((element: HTMLTextAreaElement) =>
    element.value.slice(element.selectionStart, element.selectionEnd))).toBe(await preview.inputValue());
  const forbidden = await page.request.get(app.origin + endpoint, { headers: { origin: "https://example.com" } });
  expect(forbidden.status()).toBe(403);
});
