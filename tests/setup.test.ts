import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { repositories, secrets } from "../src/server/db/schema";
import { actualEnvironmentValue, repositorySetup, setupAction } from "../src/server/setup";
import { repositoryLocalAction } from "../src/server/repository-local";

test("validates setup, returns secret presence, and deletes encrypted values with the repository", () => {
  const { client, orm } = openDatabase(":memory:");
  const repositoryId = "test";
  try {
    orm.insert(repositories).values({ id: repositoryId, nodeId: "stable", name: "test", fullName: "alpha/test",
      owner: "alpha", visibility: "private", webUrl: "https://github.com/alpha/test", archived: false, fork: false,
      defaultBranch: "main", githubCreatedAt: "2025-01-01" }).run();
    setupAction(orm, { action: "saveProfile", repositoryId, label: "Development" });
    expect(() => setupAction(orm, { action: "saveProfile", repositoryId, label: "development" })).toThrow(/already uses/);
    const [{ id: profileId }] = repositorySetup(repositoryId, orm);
    const scope = { repositoryId, profileId };
    expect(() => setupAction(orm, { ...scope, action: "saveVariable", name: "1INVALID", example: "" })).toThrow(/Start with/);
    setupAction(orm, { ...scope, action: "saveVariable", name: "API_KEY", example: "placeholder" });
    expect(() => setupAction(orm, { ...scope, action: "saveVariable", name: "API_KEY", example: "" })).toThrow(/already uses/);
    const variableId = repositorySetup(repositoryId, orm)[0].variables[0].id;
    const value = "fixture-secret-marker";
    const key = randomBytes(32);
    const save = { ...scope, action: "saveActual", variableId, actual: value };
    expect(() => setupAction(orm, save)).toThrow(/Unlock/);
    setupAction(orm, save, key);
    expect(actualEnvironmentValue(orm, { ...scope, variableId }, key)).toBe(value);
    expect(repositorySetup(repositoryId, orm)[0].variables).toEqual([
      { id: variableId, name: "API_KEY", example: "placeholder", hasActual: true },
    ]);
    expect(orm.select().from(secrets).get()?.ciphertext.includes(value)).toBe(false);
    repositoryLocalAction(orm, { action: "remove", repositoryId, confirm: "alpha/test" });
    expect(orm.select().from(secrets).all()).toEqual([]);
  } finally { client.close(); }
});
