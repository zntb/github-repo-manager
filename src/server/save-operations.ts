import "server-only";
import { randomUUID } from "node:crypto";
import { eq, lte } from "drizzle-orm";
import type { AppDatabase, AppTransaction } from "./db";
import { credentials, notes, saveOperations } from "./db/schema";
import { RequestError } from "./http";

type Kind = typeof saveOperations.$inferSelect["kind"];
type Reader = Pick<AppDatabase, "select">;
export const receiptLimit = 1024;

function validId(value: unknown) {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
    throw new RequestError(400, "A valid save operation ID is required.");
  }
  return value;
}

// Older API clients that omit the ID still make independent submissions.
export function newSaveId(value: unknown) {
  return value === undefined ? randomUUID() : validId(value);
}

function receipt(db: Reader, operationId: string, kind: Kind) {
  const row = db.select().from(saveOperations).where(eq(saveOperations.operationId, operationId)).get();
  if (row && row.kind !== kind) throw new RequestError(409, "This operation ID was used for a different save.");
  return row;
}

// Check inside the same immediate transaction as the insert, even if a credential
// was already checked before the asynchronous GitHub requests.
export function previousSave(db: Reader, operationId: string, kind: Kind, repositoryId?: string) {
  const row = receipt(db, operationId, kind);
  if (!row) return;
  if (!row.resultId) throw new RequestError(409, "The original save was closed. Submit a new save.");
  if (kind === "note") {
    const note = db.select({ repositoryId: notes.repositoryId }).from(notes).where(eq(notes.id, row.resultId)).get();
    if (note && note.repositoryId !== repositoryId) throw new RequestError(409, "This save belongs to another repository.");
  }
  return row.resultId;
}

export function recordSave(tx: AppTransaction, operationId: string, kind: Kind, resultId: string | null) {
  const { sequence } = tx.insert(saveOperations).values({ operationId, kind, resultId })
    .returning({ sequence: saveOperations.sequence }).get();
  if (sequence > receiptLimit) {
    tx.delete(saveOperations).where(lte(saveOperations.sequence, sequence - receiptLimit)).run();
  }
}

export function reconcileSave(db: AppDatabase, fields: Record<string, unknown>) {
  const operationId = validId(fields.operationId);
  const { kind } = fields;
  if (kind !== "note" && kind !== "credential") throw new RequestError(400, "Choose a valid save type.");
  return db.transaction(tx => {
    const row = receipt(tx, operationId, kind);
    // Close an uncommitted attempt before allowing another submission. A late
    // credential validation or delayed POST can no longer insert the first one.
    if (!row) recordSave(tx, operationId, kind, null);
    if (!row?.resultId) return { outcome: "not-saved" };
    const table = kind === "note" ? notes : credentials;
    const exists = tx.select({ id: table.id }).from(table).where(eq(table.id, row.resultId)).get();
    return { outcome: exists ? "saved" : "removed", resultId: row.resultId };
  }, { behavior: "immediate" });
}
