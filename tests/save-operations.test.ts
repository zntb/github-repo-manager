import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { repositories, saveOperations } from "../src/server/db/schema";
import { repositoryLocalAction, repositoryNotes } from "../src/server/repository-local";
import { previousSave, receiptLimit, reconcileSave, recordSave } from "../src/server/save-operations";

function catalogue() {
  const db = openDatabase(":memory:");
  for (const id of ["one", "two"]) db.orm.insert(repositories).values({
    id, nodeId: id, name: id, fullName: `alpha/${id}`, owner: "alpha", visibility: "private",
    webUrl: `https://github.com/alpha/${id}`, archived: false, fork: false, defaultBranch: "main", githubCreatedAt: "2025-01-01",
  }).run();
  return db;
}

const draft = { action: "saveNote", repositoryId: "one", title: "Test title", body: "Private test body" };

test("replays return the original reference without editing the repository or resurrecting a deleted note", () => {
  const { client, orm } = catalogue();
  try {
    const operationId = randomUUID();
    const fields = { ...draft, operationId };
    const first = repositoryLocalAction(orm, fields, "2026-01-01");
    const [note] = repositoryNotes("one", orm);
    expect(first).toEqual({ saved: true, resultId: note.id });
    expect(repositoryLocalAction(orm, fields, "2026-01-02")).toEqual(first);
    expect(repositoryNotes("one", orm)).toEqual([note]);
    expect(orm.select().from(repositories).get()).toMatchObject({ localRevision: 2, localEditedAt: "2026-01-01" });
    expect(orm.select().from(saveOperations).all()).toEqual([{ sequence: 1, kind: "note", operationId, resultId: note.id }]);
    expect(() => repositoryLocalAction(orm, { ...fields, repositoryId: "two" })).toThrow(/another repository/);
    expect(() => reconcileSave(orm, { operationId, kind: "credential" })).toThrow(/different save/);
    expect(reconcileSave(orm, { operationId, kind: "note" })).toEqual({ outcome: "saved", resultId: note.id });
    repositoryLocalAction(orm, { ...draft, operationId: randomUUID() });
    expect(repositoryNotes("one", orm)).toHaveLength(2);
    repositoryLocalAction(orm, { action: "deleteNote", repositoryId: "one", noteId: note.id, revision: 1 });
    expect(reconcileSave(orm, { operationId, kind: "note" })).toEqual({ outcome: "removed", resultId: note.id });
    expect(repositoryLocalAction(orm, fields)).toEqual(first);
    expect(repositoryNotes("one", orm)).toHaveLength(1);
  } finally { client.close(); }
});

test("failed receipt insertion rolls back the note and invalid IDs cannot be stored", () => {
  const { client, orm } = catalogue();
  try {
    for (const operationId of ["", "github_pat_fixture_alpha", null, 123, randomUUID() + "x"]) {
      expect(() => repositoryLocalAction(orm, { ...draft, operationId })).toThrow(/operation ID/);
    }
    client.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON save_operation BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    expect(() => repositoryLocalAction(orm, { ...draft, operationId: randomUUID() })).toThrow(/fixture failure/);
    expect(repositoryNotes("one", orm)).toHaveLength(0);
    expect(orm.select().from(repositories).get()?.localRevision).toBe(1);
    expect(orm.select().from(saveOperations).all()).toEqual([]);
  } finally { client.close(); }
});

test("a negative check closes delayed writes, and the newest receipts survive pruning", () => {
  const { client, orm } = catalogue();
  try {
    const operationId = randomUUID();
    const fields = { kind: "note", operationId };
    expect(reconcileSave(orm, fields)).toEqual({ outcome: "not-saved" });
    expect(reconcileSave(orm, fields)).toEqual({ outcome: "not-saved" });
    expect(() => repositoryLocalAction(orm, { ...draft, operationId })).toThrow(/closed/);
    expect(repositoryNotes("one", orm)).toHaveLength(0);
    const latest = randomUUID();
    orm.transaction(tx => {
      for (let i = 1; i < receiptLimit; i++) recordSave(tx, randomUUID(), "note", randomUUID());
      recordSave(tx, latest, "credential", "reference");
    });
    expect(orm.select().from(saveOperations).all()).toHaveLength(receiptLimit);
    expect(previousSave(orm, operationId, "note")).toBeUndefined();
    expect(previousSave(orm, latest, "credential")).toBe("reference");
  } finally { client.close(); }
});
