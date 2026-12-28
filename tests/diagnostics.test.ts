import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { diagnosticSummary } from "../src/server/db/diagnostics";
import { managedBackups } from "../src/server/db/schema";
import { DatabaseStartupError } from "../src/server/db/startup-error";
import { seedRepository } from "../e2e/data";

test("diagnostics include only distinct known recent error codes and aggregate counts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "private-diagnostic-path-"));
  const source = join(dir, "private-catalogue.sqlite3");
  const { client, orm } = openDatabase(source);
  const now = Date.parse("2026-12-28T12:00:00Z");
  try {
    const insert = client.prepare(`INSERT INTO repository_sync
      (repository_id, status, message, failure_code, attempted_at, commit_state) VALUES (?, ?, 'private reason', ?, ?, 'unknown')`);
    const examples = [
      ["auth", 0], ["auth", 1], ["timeout", 7], ["offline", 8], ["permission", -1],
      ["upstream", 1, "complete"], ["private\nmessage", 0], ["__proto__", 0], ["constructor", 0],
    ] as const;
    for (const [index, [code, days, status]] of examples.entries()) {
      const id = "private-" + index;
      seedRepository(source, { id, name: id });
      insert.run(id, status ?? "failed", code, new Date(now - days * 86_400_000).toISOString());
    }
    client.prepare(`INSERT INTO bulk_sync_result
      (repository_id, position, status, message, failure_code, attempted_at)
      VALUES ('private-0', 0, 'deferred', 'private message', 'rate-limit', ?)`).run(new Date(now).toISOString());
    const summary = diagnosticSummary(() => orm, source, now);
    expect(summary).toMatch(/Error codes +auth, rate-limit, timeout\n/);
    expect(summary).toMatch(/Repositories +9\n/);
    expect(summary).not.toMatch(/private|__proto__|constructor|offline|permission|upstream/);
    expect(summary).toMatch(/Migrations +Current/);
    client.exec("DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)");
    expect(diagnosticSummary(() => orm, source, now)).toMatch(/Migrations +Pending/);
    client.exec("UPDATE __drizzle_migrations SET created_at = 0");
    expect(diagnosticSummary(() => orm, source, now)).toMatch(/Migrations +Unexpected history/);
  } finally { client.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
});

test("backup age follows creation time of the newest available verified copy", async () => {
  const dir = await mkdtemp(join(tmpdir(), "private-backups-"));
  const source = join(dir, "private.sqlite3");
  const folder = source + ".backups";
  const { client, orm } = openDatabase(":memory:");
  const now = Date.parse("2026-12-28T12:00:00Z");
  const summary = () => diagnosticSummary(() => orm, source, now);
  try {
    await mkdir(folder);
    expect(summary()).toMatch(/Last backup +None available/);
    for (const hours of [1, 2, 3, 5]) {
      const path = join(folder, `private-${hours}.sqlite3`);
      if (hours !== 1) await writeFile(path, "fixture");
      orm.insert(managedBackups).values({
        path, createdAt: new Date(now - hours * 3_600_000).toISOString(),
        verifiedAt: hours === 2 ? null : new Date(now).toISOString(),
      }).run();
    }
    expect(summary()).toMatch(/Last backup +3 hours ago/);
    expect(summary()).not.toContain("private");
  } finally { client.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
});

test("startup errors are mapped to fixed codes without exception details or paths", () => {
  for (const [error, migration, code] of [
    [new DatabaseStartupError("backup", "private-path", "private detail", "private folder"), "Paused", "backup-failed"],
    [new DatabaseStartupError("migration", "private-path", "private detail"), "Failed", "migration-failed"],
    [new Error("private exception"), "Unknown", "local-error"],
  ] as const) {
    const summary = diagnosticSummary(() => { throw error; });
    expect(summary).toContain(migration);
    expect(summary).toContain(code);
    expect(summary).not.toContain("private");
    expect(summary).toMatch(/Counts +Unavailable/);
  }
});
