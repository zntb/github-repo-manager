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
    const save = { ...scope, action: "saveActual", variableId, actual: value };
    expect(() => setupAction(orm, save)).toThrow(/Unlock/);
    setupAction(orm, save, key);
    expect(actualEnvironmentValue(orm, { ...scope, variableId }, key)).toBe(value);
    expect(repositorySetup(repositoryId, orm)[0].variables).toEqual([
      { id: variableId, name: "API_KEY", example: "placeholder", hasActual: true },
    ]);
    expect(repositorySetup(repositoryId, orm, false)).toEqual([{
      id: profileId, label: "Development",
      items: [{ id: expect.any(String), kind: "install", label: "Install", value: "" }],
      variables: [{ id: variableId, name: "API_KEY", example: "", hasActual: true }],
    }]);
    expect(orm.select().from(secrets).get()?.ciphertext.includes(value)).toBe(false);
    const itemId = repositorySetup(repositoryId, orm)[0].items[0].id;
    setupAction(orm, { ...scope, action: "deleteItem", itemId }, key);
    expect(repositorySetup(repositoryId, orm)[0].items).toEqual([]);
    repositoryLocalAction(orm, { action: "remove", repositoryId, confirm: "alpha/test" });
    expect(orm.select().from(secrets).all()).toEqual([]);
  } finally { key.fill(0); client.close(); }
});
