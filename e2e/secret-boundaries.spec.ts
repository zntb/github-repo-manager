import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { fixtureCredential, fixturePassphrase, fixturePost, githubState, seedRepository } from "./data";
import { test } from "./setup";

test("rotates the vault, refuses cross-origin access, and leaves no secret plaintext in local storage", async ({ app, page, browser }) => {
  const token = "github_pat_fixture_alpha";
  const secret = "marker-for-actual-fixture-value";
  const next = "replacement fixture passphrase";
  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  const credentialId = await fixtureCredential(page.request, app.origin);
  seedRepository(app.path);
  const repositoryId = "fixture";
  await page.goto(`${app.origin}/repositories/fixture?section=setup`);
  const created = await fixturePost(page.request, app.origin, "/api/setup", { action: "saveProfile", repositoryId, label: "Development" });
  expect(created).toEqual({ saved: true });
  await page.reload();
  await page.getByRole("button", { name: "Add variable" }).click();
  await page.getByLabel("Variable name").fill("API_KEY");
  await page.getByRole("button", { name: "Save variable" }).click();
  await page.getByRole("button", { name: "Set actual value" }).click();
  await page.getByLabel("Actual value", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Save actual value" }).click();
  await expect(page.getByText("Actual value masked")).toBeVisible();

  const other = await browser.newContext();
  try {
    await fixturePost(other.request, app.origin, "/api/vault", { action: "unlock", passphrase: fixturePassphrase });
    await page.goto(`${app.origin}/vault`);
    await page.getByLabel("Current passphrase", { exact: true }).fill(fixturePassphrase);
    await page.getByLabel("New passphrase", { exact: true }).fill(next);
    await page.getByLabel("Confirm new passphrase", { exact: true }).fill(next);
    await page.getByRole("button", { name: "Save new passphrase" }).click();
    await expect(page.getByText("Passphrase changed.", { exact: false })).toBeVisible();
    const otherStatus = await other.request.get(`${app.origin}/api/vault`);
    expect(await otherStatus.json()).toMatchObject({ unlocked: false });
  } finally { await other.close(); }

  const blocked = await page.request.post(`${app.origin}/api/vault`, {
    headers: { origin: "http://untrusted.invalid" }, data: { action: "lock" },
  });
  expect(blocked.status()).toBe(403);
  expect(blocked.headers()["access-control-allow-origin"]).toBeUndefined();
  const wrongHost = await page.request.get(app.origin, { headers: { host: "not-loopback.invalid" } });
  expect(wrongHost.status()).toBe(403);
  await githubState(app.path, { echoRejectedToken: true });
  const upstream = await page.request.post(`${app.origin}/api/import`, {
    headers: { origin: app.origin }, data: { action: "discover", credentialId, page: 1 },
  });
  expect(upstream.status()).toBe(422);
  const response = await upstream.text();
  expect(response).toContain("GitHub denied access.");
  expect(response).not.toContain(token);
  await githubState(app.path, {});

  const connections = await page.request.get(`${app.origin}/connections`);
  expect(connections.headers()["content-security-policy"]).toContain("connect-src 'self'");
  expect(connections.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(connections.headers()["x-frame-options"]).toBe("DENY");
  expect(connections.headers()["x-content-type-options"]).toBe("nosniff");
  expect(connections.headers()["referrer-policy"]).toBe("no-referrer");
  expect(connections.headers()["cache-control"]).toContain("no-store");

  await page.goto(`${app.origin}/repositories/fixture?section=setup`);
  const html = await (await page.request.get(`${app.origin}/repositories/fixture?section=setup`)).text();
  const creds = await (await page.request.get(`${app.origin}/api/credentials`)).text();
  const request = page.waitForResponse(response => response.url().endsWith("/api/setup") &&
    response.request().postDataJSON()?.action === "readActual");
  await page.getByRole("button", { name: "Reveal actual value" }).click();
  expect((await request).headers()["cache-control"]).toContain("no-store");
  await expect(page.getByText(secret, { exact: true })).toBeVisible();
  const browserStorage = await page.evaluate(async () => JSON.stringify([
    localStorage, sessionStorage, await indexedDB.databases(), await caches.keys(), document.cookie,
  ]));
  const cookies = JSON.stringify(await page.context().cookies());
  for (const value of [token, secret, next, fixturePassphrase]) {
    expect(html).not.toContain(value);
    expect(creds).not.toContain(value);
    expect(browserStorage).not.toContain(value);
    expect(cookies).not.toContain(value);
    expect(app.logs()).not.toContain(value);
    for (const suffix of ["", "-wal"]) expect((await readFile(app.path + suffix)).includes(value)).toBe(false);
  }
  await app.advance(10 * 60_000 + 1000);
  await expect(page.getByText("Unlock the vault to view, change, or delete setup values."))
    .toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(secret, { exact: true })).toHaveCount(0);
  const old = await page.request.post(`${app.origin}/api/vault`, {
    headers: { origin: app.origin }, data: { action: "unlock", passphrase: fixturePassphrase },
  });
  expect(old.status()).toBe(401);
  await fixturePost(page.request, app.origin, "/api/vault", { action: "unlock", passphrase: next });
  const preview = await fixturePost<{ entries: unknown[] }>(page.request, app.origin, "/api/import", { action: "discover", credentialId, page: 1 });
  expect(preview.entries.length).toBeGreaterThan(0);
});
