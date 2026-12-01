import { expect, test } from "vitest";
import { fixtureTransport } from "./support/fixture-transport";

const url = "https://api.github.com/user";

test("a fixture serves only its configured request without using a network", async () => {
  const first = fixtureTransport({ [`GET ${url}`]: () => Response.json({ login: "fixture" }) });
  const second = fixtureTransport({});

  await expect((await first(url)).json()).resolves.toEqual({ login: "fixture" });
  await expect(first(url, { method: "POST" })).rejects.toThrow("Unexpected request");
  await expect(second(url)).rejects.toThrow("Unexpected request");
});

test("a fixture can simulate a rejected request", async () => {
  const offline = fixtureTransport({
    [`GET ${url}`]: async () => { throw new TypeError("Network unavailable"); },
  });

  await expect(offline(url)).rejects.toThrow("Network unavailable");
});
