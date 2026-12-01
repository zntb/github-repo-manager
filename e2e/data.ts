import { writeFile } from "node:fs/promises";
import Database from "better-sqlite3";

export async function githubState(path: string, state: Record<string, unknown>) {
  await writeFile(`${path}.github.json`, JSON.stringify(state));
}

export function seedRepository(path: string, {
  id = "fixture",
  name = "fixture",
  owner = "alpha",
  visibility = "private",
  modified = "2026-11-01T10:00:00Z",
}: { id?: string; name?: string; owner?: string; visibility?: string; modified?: string | null } = {}) {
  const db = new Database(path, { fileMustExist: true });
  try {
    db.prepare(`INSERT INTO repository
      (id, node_id, name, full_name, owner, visibility, web_url, archived, fork, default_branch, github_created_at, github_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'main', '2025-01-01T10:00:00Z', ?)`)
      .run(id, `node-${id}`, name, `${owner}/${name}`, owner, visibility, `https://github.com/${owner}/${name}`, modified);
  } finally { db.close(); }
}
