import { expect } from "@playwright/test";
import { test } from "./setup";

test("the unhydrated credential form cannot submit token fields", async ({ app, browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${app.origin}/connections`);
    await expect(page.getByLabel("Fine-grained GitHub token")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Connect credential" })).toBeDisabled();
    await expect(page.locator("form")).toHaveAttribute("method", "post");
  } finally { await context.close(); }
});

test("connects two logins and different resource owners without returning tokens", async ({ app, page }) => {
  await page.goto(`${app.origin}/vault`);
  await page.getByLabel("Passphrase").fill("fixture words for the vault");
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByRole("heading", { name: "Vault unlocked" })).toBeVisible();
  await page.getByRole("link", { name: "Connections" }).click();

  async function connect(label: string, scope: string, owner: string, token: string) {
    await page.getByLabel("Credential label").fill(label);
    await page.getByLabel("Scope type").selectOption(scope);
    await page.getByLabel("Resource owner").fill(owner);
    await page.getByLabel("Fine-grained GitHub token").fill(token);
    await page.getByRole("button", { name: "Connect credential" }).click();
  }

  await connect("Work", "organization", "workspace", `ghp_${"a".repeat(36)}`);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Classic ghp_ tokens are not supported.");
  await expect(page.getByLabel("Fine-grained GitHub token")).toHaveValue("");

  await connect("Work", "organization", "workspace", "github_pat_fixture_bad");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("GitHub rejected this token.");
  await expect(page.getByLabel("Fine-grained GitHub token")).toHaveValue("");
  for (const [label, scope, owner, token] of [
    ["Alpha personal", "personal", "alpha", "github_pat_fixture_alpha"],
    ["Alpha work", "organization", "workspace", "github_pat_fixture_org"],
    ["Beta personal", "personal", "beta", "github_pat_fixture_beta"],
  ]) {
    const responsePromise = page.waitForResponse((response) =>
      response.url().endsWith("/api/credentials") && response.request().method() === "POST");
    await connect(label, scope, owner, token);
    const response = await responsePromise;
    expect(response.status()).toBe(201);
    expect(await response.text()).not.toContain(token);
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("listitem")).toHaveCount(3);
});
