import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { fixturePassphrase, fixturePost, githubState, seedRepository } from "./data";
import { test } from "./setup";

const credential = {
  label: "Fixture access", resourceOwner: "alpha", ownerKind: "personal", token: "github_pat_fixture_alpha",
};

async function dropAfterInsert(page: Page, path: string) {
  await page.route(`**/api/${path}`, async route => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort("connectionreset");
  }, { times: 1 });
}

test("a lost note response and unavailable status keep the draft until a check confirms the save", async ({ app, page }) => {
  await page.goto(app.origin);
  seedRepository(app.path);
  await page.goto(`${app.origin}/repositories/fixture?section=notes`);
  const submissions: Record<string, string>[] = [];
  page.on("request", request => {
    if (request.url().endsWith("/api/repositories")) submissions.push(request.postDataJSON());
  });
  const add = async () => {
    await page.getByRole("button", { name: "Add note" }).click();
    await page.getByLabel("Note title").fill("Same title");
    await page.getByLabel("Note body").fill("Private test draft");
    await page.getByRole("button", { name: "Save note" }).click();
  };
  await dropAfterInsert(page, "repositories");
  await page.route("**/api/save-status", route => route.abort(), { times: 1 });
  await add();
  const check = page.getByRole("button", { name: "Check save status" });
  await expect(check).toBeVisible();
  await expect(page.getByRole("button", { name: "Save note" })).toBeDisabled();
  await expect(page.getByLabel("Note body")).toHaveValue("Private test draft");
  const confirmation = page.waitForResponse(response => response.url().endsWith("/api/save-status"));
  await check.click();
  const response = await confirmation;
  expect(response.request().postDataJSON()).toEqual({ kind: "note", operationId: submissions[0].operationId });
  expect(response.headers()["cache-control"]).toContain("no-store");
  const result = await response.json();
  expect(result).toEqual({ outcome: "saved", resultId: expect.any(String) });
  await expect(page.getByText("Note saved. Confirmed after checking the catalogue.")).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  expect(submissions).toHaveLength(1);
  expect(await fixturePost(page.request, app.origin, "/api/repositories", submissions[0]))
    .toEqual({ saved: true, resultId: result.resultId });
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(1);
  await add();
  await expect(page.getByRole("article")).toHaveCount(2);
  expect(submissions[1].operationId).not.toBe(submissions[0].operationId);
});

test("confirms a credential after a lost response without resending the token or repeating GitHub requests", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await page.goto(`${app.origin}/connections`);
  await expect(page.getByText("No credentials saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock now" })).toBeVisible();
  const submissions: Record<string, string>[] = [];
  page.on("request", request => {
    if (request.url().endsWith("/api/credentials") && request.method() === "POST") submissions.push(request.postDataJSON());
  });
  const token = page.getByLabel("Fine-grained GitHub token");
  const connect = async () => {
    await page.getByLabel("Credential label").fill(credential.label);
    await page.getByLabel("Resource owner").fill(credential.resourceOwner);
    await token.fill(credential.token);
    await page.getByRole("button", { name: "Connect credential" }).click();
  };
  await dropAfterInsert(page, "credentials");
  const confirmation = page.waitForResponse(response => response.url().endsWith("/api/save-status"));
  await connect();
  const response = await confirmation;
  expect(response.request().postDataJSON()).toEqual({ kind: "credential", operationId: submissions[0].operationId });
  const result = await response.json();
  expect(result).toEqual({ outcome: "saved", resultId: expect.any(String) });
  await expect(page.getByRole("status")).toContainText("Credential saved.");
  await expect(token).toHaveValue("");
  await expect(page.getByRole("listitem")).toHaveCount(1);
  expect(submissions).toHaveLength(1);
  await githubState(app.path, { offline: true });
  expect(await fixturePost(page.request, app.origin, "/api/credentials", submissions[0]))
    .toMatchObject([{ id: result.resultId }]);
  await githubState(app.path, {});
  await connect();
  await expect(page.getByRole("listitem")).toHaveCount(2);
  expect(submissions[1].operationId).not.toBe(submissions[0].operationId);
  const db = new Database(app.path, { readonly: true });
  try {
    expect(db.prepare("SELECT count(*) FROM secret_record").pluck().get()).toBe(2);
    const receipts = db.prepare("SELECT * FROM save_operation ORDER BY sequence").all();
    expect(receipts).toEqual(submissions.map(({ operationId }, index) => ({
      sequence: index + 1, operation_id: operationId, kind: "credential", result_id: expect.any(String),
    })));
  } finally { db.close(); }
});

test("rechecks an uncertain credential on reload and prevents late delivery of a cancelled request", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  await page.goto(`${app.origin}/connections`);
  await expect(page.getByText("No credentials saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock now" })).toBeVisible();
  await page.route("**/api/credentials", route => route.abort(), { times: 1 });
  await page.route("**/api/save-status", route => route.abort(), { times: 1 });
  const request = page.waitForRequest(request => request.url().endsWith("/api/credentials"));
  await page.getByLabel("Credential label").fill(credential.label);
  await page.getByLabel("Resource owner").fill(credential.resourceOwner);
  const token = page.getByLabel("Fine-grained GitHub token");
  await token.fill(credential.token);
  const connect = page.getByRole("button", { name: "Connect credential" });
  await connect.click();
  await expect(page.getByRole("button", { name: "Check save status" })).toBeVisible();
  await expect(connect).toBeDisabled();
  await expect(token).toHaveValue("");
  const data = (await request).postDataJSON();
  expect(await page.evaluate(() => Object.values(sessionStorage))).toEqual([data.operationId]);
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("No saved credential was found.");
  await expect(connect).toBeEnabled();
  await expect(token).toHaveValue("");
  const late = await page.request.post(`${app.origin}/api/credentials`, { headers: { origin: app.origin }, data });
  expect(late.status()).toBe(409);
  expect(await (await page.request.get(`${app.origin}/api/credentials`)).json()).toEqual([]);
});

test("concurrent credential requests commit once and receipt failure rolls back encrypted data", async ({ app, page }) => {
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const db = new Database(app.path);
  const data = { ...credential, operationId: randomUUID() };
  const submit = () => page.request.post(`${app.origin}/api/credentials`, { headers: { origin: app.origin }, data });
  try {
    db.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON save_operation BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    expect((await submit()).status()).toBe(500);
    for (const table of ["github_account", "github_credential", "secret_record", "save_operation"]) {
      expect(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()).toBe(0);
    }
    db.exec("DROP TRIGGER reject_receipt");
    const responses = await Promise.all([submit(), submit()]);
    for (const response of responses) expect(await response.json()).toHaveLength(1);
    expect(db.prepare("SELECT count(*) FROM secret_record").pluck().get()).toBe(1);
    expect(db.prepare("SELECT count(*) FROM save_operation").pluck().get()).toBe(1);
    const denied = await page.request.post(`${app.origin}/api/save-status`, {
      headers: { origin: "https://example.com" }, data: { kind: "credential", operationId: data.operationId },
    });
    expect(denied.status()).toBe(403);
  } finally { db.close(); }
});
