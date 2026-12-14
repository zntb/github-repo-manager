import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { updateNotice } from "../src/server/db/update";

test("a fresh catalogue file gets no backup notice", async () => {
  const directory = await mkdtemp(join(tmpdir(), "repo-manager-update-"));
  const path = join(directory, "catalogue.sqlite3");
  try {
    const { client } = openDatabase(path);
    client.close();
    expect(updateNotice()).toBeUndefined();
    expect(existsSync(`${path}.backups`)).toBe(false);
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
});
