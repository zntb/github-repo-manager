import { afterEach, expect, test, vi } from "vitest";
import { localApi } from "../src/app/client-http";

afterEach(() => vi.unstubAllGlobals());

test("sends a secret only to a same-origin API and refuses redirects and caching", async () => {
  const origin = "http://127.0.0.1:3000";
  const request = vi.fn(async () => Response.json({ saved: true }));
  vi.stubGlobal("location", { origin });
  vi.stubGlobal("fetch", request);

  await expect(localApi("/api/vault", { passphrase: "fixture" })).resolves.toEqual({ saved: true });
  expect(request).toHaveBeenCalledWith(new URL("/api/vault", origin), expect.objectContaining({
    method: "POST",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  }));
  for (const path of ["https://example.invalid/api/vault", "//example.invalid/api/vault", "/vault"]) {
    await expect(localApi(path, { passphrase: "fixture" })).rejects.toThrow("local API");
  }
  expect(request).toHaveBeenCalledTimes(1);
});
