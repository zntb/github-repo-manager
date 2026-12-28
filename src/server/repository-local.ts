import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, exists, ne, notExists, sql } from "drizzle-orm";
import type { Note } from "../lib/notes";
import type { UnavailableRepository } from "../lib/sync";
import { database, type AppDatabase } from "./db";
import { bulkItems, notes, repositories, repositoryCredentials, syncRecords } from "./db/schema";
import { RequestError } from "./http";
import { newSaveId, previousSave, recordSave } from "./save-operations";

type ReadDB = Pick<AppDatabase, "select">;
type WriteDB = Pick<AppDatabase, "update">;

export function requireRepository(db: ReadDB, id: string) {
  const record = db.select().from(repositories).where(eq(repositories.id, id)).get();
  if (!record) throw new RequestError(404, "This repository is no longer in the catalogue.");
  return record;
}

export function markEdited(db: WriteDB, id: string, time: string) {
  db.update(repositories).set({ localEditedAt: time, localRevision: sql`${repositories.localRevision} + 1` })
    .where(eq(repositories.id, id)).run();
}

// Call inside an immediate transaction so the revision cannot change before the write.
export function checkRevision(expected: unknown, current: number, subject: string) {
  if (typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 1) {
    throw new RequestError(400, "A valid revision is required. Reload the page and try again.");
  }
  if (expected !== current) {
    throw new RequestError(409, `${subject} changed in another tab. Review the latest version before trying again.`, "stale");
  }
}

export function repositoryNotes(id: string, db = database()): Note[] {
  return db.select({ id: notes.id, revision: notes.revision, title: notes.title, body: notes.body,
    createdAt: notes.createdAt, updatedAt: notes.updatedAt })
    .from(notes).where(eq(notes.repositoryId, id)).orderBy(desc(notes.updatedAt), notes.id).all();
}

// A later import or token replacement can restore or reset access without a new sync.
export function unavailableRepositories(db: ReadDB, id?: string): UnavailableRepository[] {
  const linked = eq(repositoryCredentials.repositoryId, repositories.id);
  return db.select({
    repositoryId: repositories.id, fullName: repositories.fullName, fork: repositories.fork,
    revision: repositories.localRevision, attemptedAt: syncRecords.attemptedAt,
  }).from(repositories).innerJoin(syncRecords, eq(syncRecords.repositoryId, repositories.id))
    .where(and(id ? eq(repositories.id, id) : undefined, eq(syncRecords.failureCode, "access-review"),
      exists(db.select().from(repositoryCredentials).where(linked)),
      notExists(db.select().from(repositoryCredentials).where(and(linked, ne(repositoryCredentials.access, "unavailable"))))))
    .orderBy(repositories.fullName).all();
}

export function repositoryLocalAction(db: AppDatabase, fields: Record<string, unknown>, now = new Date().toISOString()) {
  const { action, repositoryId, noteId } = fields;
  if (typeof repositoryId !== "string" || !repositoryId) throw new RequestError(400, "Select a repository.");
  return db.transaction((tx) => {
    const repository = requireRepository(tx, repositoryId);
    if (action === "remove" || action === "removeUnavailable") {
      if (fields.confirm !== repository.fullName) throw new RequestError(400, "Confirm the permanent local removal first.");
      checkRevision(fields.revision, repository.localRevision, "This repository’s local data");
      if (action === "removeUnavailable") {
        const [review] = unavailableRepositories(tx, repositoryId);
        if (!review || review.attemptedAt !== fields.attemptedAt) {
          throw new RequestError(409, "Repository access or sync results changed. Review the repository again.");
        }
      }
      // Bulk work targets both credentials and repositories and has no repository foreign key.
      tx.delete(bulkItems).where(and(eq(bulkItems.kind, "repository"), eq(bulkItems.targetId, repositoryId))).run();
      tx.delete(repositories).where(eq(repositories.id, repositoryId)).run();
      return { removed: true };
    }

    if (action !== "saveNote" && action !== "deleteNote") throw new RequestError(400, "Choose a note or repository action.");
    if (noteId !== undefined && (typeof noteId !== "string" || !noteId)) {
      throw new RequestError(400, "Select a valid note.");
    }
    const existing = noteId ? and(eq(notes.id, noteId), eq(notes.repositoryId, repositoryId)) : undefined;
    if (existing) {
      const current = tx.select({ revision: notes.revision }).from(notes).where(existing).get();
      if (!current) throw new RequestError(404, "This note no longer exists.", "stale");
      checkRevision(fields.revision, current.revision, "This note");
    }
    if (action === "deleteNote") {
      if (!existing || tx.delete(notes).where(existing).run().changes !== 1) throw new RequestError(404, "This note no longer exists.");
    } else {
      const { title, body } = fields;
      if (typeof title !== "string" || !title.trim() || title.trim().length > 160 ||
        typeof body !== "string" || body.length > 65_536) {
        throw new RequestError(400, "Enter a title of 1–160 characters and a note body of up to 65,536 characters.");
      }
      const values = { title: title.trim(), body, updatedAt: now };
      if (existing) {
        tx.update(notes).set({ ...values, revision: sql`${notes.revision} + 1` }).where(existing).run();
      } else {
        const operationId = newSaveId(fields.operationId);
        const previous = previousSave(tx, operationId, "note", repositoryId);
        if (previous) return { saved: true, resultId: previous };
        const id = randomUUID();
        tx.insert(notes).values({ ...values, id, repositoryId, createdAt: now }).run();
        recordSave(tx, operationId, "note", id);
        markEdited(tx, repositoryId, now);
        return { saved: true, resultId: id };
      }
    }
    markEdited(tx, repositoryId, now);
    return { saved: true };
  }, { behavior: "immediate" });
}
