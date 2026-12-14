import { expect } from "@playwright/test";
import { fixturePassphrase, fixturePost } from "./data";
import { test } from "./setup";

interface Health {
  status: string;
  version: string;
  uptimeSeconds: number;
  database: { status: string; detail?: string };
  vault: { initialized: boolean; unlocked: boolean };
}

test("reports the catalogue, vault, and version state", async ({ app, page }) => {
  async function health(origin: string) {
    const response = await page.request.get(`${origin}/api/health`);
    return { statusCode: response.status(), body: await response.json() as Health,
      cache: response.headers()["cache-control"] };
  }

  const fresh = await health(app.origin);
  expect(fresh.statusCode).toBe(200);
  expect(fresh.cache).toBe("no-store");
  expect(fresh.body).toMatchObject({ status: "ok", database: { status: "ok" },
    vault: { initialized: false, unlocked: false } });
  expect(fresh.body.version).toMatch(/^\d+\.\d+\.\d+/);
  expect(fresh.body.uptimeSeconds).toBeGreaterThan(0);
  expect(JSON.stringify(fresh.body)).not.toContain(app.path);

  await fixturePost(page.request, app.origin, "/api/vault", { action: "create", passphrase: fixturePassphrase });
  expect((await health(app.origin)).body.vault).toEqual({ initialized: true, unlocked: true });

  await fixturePost(page.request, app.origin, "/api/vault", { action: "lock" });
  const locked = await health(app.origin);
  expect(locked.statusCode).toBe(200);
  expect(locked.body.vault).toEqual({ initialized: true, unlocked: false });
});
