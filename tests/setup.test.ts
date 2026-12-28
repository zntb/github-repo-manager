import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { repositories, secrets } from "../src/server/db/schema";
import { actualEnvironmentValue, repositorySetup, setupAction } from "../src/server/setup";
import { repositoryLocalAction } from "../src/server/repository-local";

test("requires an unlocked vault, masks values while locked, and deletes encrypted values with the repository", () => {
  const { client, orm } = openDatabase(":memory:");
  const repositoryId = "test";
  const key = randomBytes(32);
  try {
    orm.insert(repositories).values({ id: repositoryId, nodeId: "stable", name: "test", fullName: "alpha/test",
      owner: "alpha", visibility: "private", webUrl: "https://github.com/alpha/test", archived: false, fork: false,
      defaultBranch: "main", githubCreatedAt: "2025-01-01" }).run();
    expect(() => setupAction(orm, { action: "saveProfile", repositoryId, label: "Development" })).toThrow(/Unlock/);
    setupAction(orm, { action: "saveProfile", repositoryId, label: "Development" }, key);
    expect(() => setupAction(orm, { action: "saveProfile", repositoryId, label: "development" }, key)).toThrow(/already uses/);
    const [{ id: profileId }] = repositorySetup(repositoryId, orm);
    const scope = { repositoryId, profileId };
    expect(() => setupAction(orm, { ...scope, action: "saveVariable", name: "1INVALID", example: "" }, key)).toThrow(/Start with/);
    setupAction(orm, { ...scope, action: "saveVariable", name: "API_KEY", example: "placeholder" }, key);
    expect(() => setupAction(orm, { ...scope, action: "saveVariable", name: "API_KEY", example: "" }, key)).toThrow(/already uses/);
    setupAction(orm, { ...scope, action: "saveItem", kind: "install", label: "Install", value: "npm ci" }, key);
    const variableId = repositorySetup(repositoryId, orm)[0].variables[0].id;
    const value = "fixture-secret-marker";
    const save = { ...scope, action: "saveActual", variableId, actual: value, revision: 1 };
    expect(() => setupAction(orm, save)).toThrow(/Unlock/);
    setupAction(orm, save, key);
    for (const action of ["saveActual", "removeActual", "deleteVariable", "saveVariable"]) {
      expect(() => setupAction(orm, { ...save, action, actual: "stale", name: "OTHER", example: "" }, key)).toThrow(/another tab/);
    }
    expect(() => setupAction(orm, { ...scope, action: "deleteProfile", revision: 3 }, key)).toThrow(/another tab/);
    expect(() => setupAction(orm, { ...scope, action: "saveProfile", label: "Stale", revision: 1 }, key)).toThrow(/another tab/);
    expect(actualEnvironmentValue(orm, { ...scope, variableId }, key)).toBe(value);
    expect(repositorySetup(repositoryId, orm)[0].variables).toEqual([
      { id: variableId, revision: 2, name: "API_KEY", example: "placeholder", hasActual: true },
    ]);
    expect(repositorySetup(repositoryId, orm, false)).toEqual([{
      id: profileId, revision: 4, label: "Development",
      items: [{ id: expect.any(String), revision: 1, kind: "install", label: "Install", value: "" }],
      variables: [{ id: variableId, revision: 2, name: "API_KEY", example: "", hasActual: true }],
    }]);
    expect(orm.select().from(secrets).get()?.ciphertext.includes(value)).toBe(false);
    const itemId = repositorySetup(repositoryId, orm)[0].items[0].id;
    setupAction(orm, { ...scope, action: "saveItem", itemId, kind: "install", label: "Next", value: "next", revision: 1 }, key);
    expect(() => setupAction(orm, { ...scope, action: "deleteItem", itemId, revision: 1 }, key)).toThrow(/another tab/);
    setupAction(orm, { ...scope, action: "deleteItem", itemId, revision: 2 }, key);
    expect(repositorySetup(repositoryId, orm)[0].items).toEqual([]);
    repositoryLocalAction(orm, { action: "remove", repositoryId, confirm: "alpha/test", revision: 7 });
    expect(orm.select().from(secrets).all()).toEqual([]);
  } finally { key.fill(0); client.close(); }
});
