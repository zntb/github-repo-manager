import { writeFile } from "node:fs/promises";
import type { APIRequestContext } from "@playwright/test";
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

export function seedNote(path: string, { repositoryId = "fixture", title = "Fixture note", body = "" }: {
  repositoryId?: string; title?: string; body?: string;
} = {}) {
  const db = new Database(path, { fileMustExist: true });
  try {
    db.prepare(`INSERT INTO repository_note (id, repository_id, title, body, created_at, updated_at)
      VALUES (?, ?, ?, ?, '2026-01-01T10:00:00Z', '2026-01-01T10:00:00Z')`)
      .run(`note-${repositoryId}-${title}`, repositoryId, title, body);
  } finally { db.close(); }
}

export async function fixturePost<T>(request: APIRequestContext, origin: string, path: string, data: unknown): Promise<T> {
  const response = await request.post(`${origin}${path}`, { headers: { origin }, data: data as object });
  if (!response.ok()) throw new Error(`${path} returned ${response.status()} for test fixture`);
  return response.json() as Promise<T>;
}

export const fixturePassphrase = "fixture words for the vault";

export async function fixtureCredential(request: APIRequestContext, origin: string, scope: "personal" | "work" = "personal") {
  const work = scope === "work";
  const label = work ? "Work" : "Personal";
  const rows = await fixturePost<Array<{ id: string; label: string }>>(request, origin, "/api/credentials", {
    ownerKind: work ? "organization" : "personal", label, resourceOwner: work ? "workspace" : "alpha",
    token: work ? "github_pat_fixture_org" : "github_pat_fixture_alpha",
  });
  const found = rows.find(row => row.label === label);
  if (!found) throw new Error("Missing fixture credential");
  return found.id;
}

export async function fixtureImport(request: APIRequestContext, origin: string, credentialId: string,
  fullName = "alpha/core", nodeId = "node-core") {
  const imported = await fixturePost<{ saved: string[] }>(request, origin, "/api/import", {
    action: "import", credentialId, entries: [{ nodeId, fullName }],
  });
  if (!imported.saved.includes(nodeId)) throw new Error("Fixture repository could not be imported");
}
