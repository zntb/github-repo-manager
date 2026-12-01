import "server-only";
import { eq } from "drizzle-orm";
import { normalizeTag, rankTags, type Overrides, type StackTag } from "../lib/stack";
import { database, type AppDatabase } from "./db";
import { detections, overrides } from "./db/schema";
import { RequestError } from "./http";
import { markEdited, requireRepository } from "./repository-local";

export function stackRecords(id?: string, db = database()) {
  const found = db.select().from(detections).where(id === undefined ? undefined : eq(detections.repositoryId, id)).all();
  const custom = db.select().from(overrides).where(id === undefined ? undefined : eq(overrides.repositoryId, id)).all();
  return {
    detected: new Map(found.map(({ repositoryId, ...entry }) => [repositoryId, entry])),
    overrides: new Map(custom.map(({ repositoryId, ...entry }) => [repositoryId, entry])),
  };
}

function parseTags(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 1024) throw new RequestError(400, "Provide tags as a comma-separated list.");
  const tags: StackTag[] = [];
  for (const name of raw.split(",").map(label => label.trim()).filter(Boolean)) {
    const tag = normalizeTag(name);
    if (!tag) throw new RequestError(400, "Use only the supported technology tags.");
    tags.push(tag);
  }
  return rankTags(tags);
}

export function stackAction(db: AppDatabase, fields: Record<string, unknown>) {
  const { repositoryId, action } = fields;
  if (typeof repositoryId !== "string") throw new RequestError(400, "Select a repository.");
  return db.transaction((tx) => {
    requireRepository(tx, repositoryId);
    if (action === "reset") {
      tx.delete(overrides).where(eq(overrides.repositoryId, repositoryId)).run();
    } else if (action === "save") {
      const { primary } = fields;
      const normalized = primary === "Unclassified" ? "Unclassified" :
        typeof primary === "string" ? normalizeTag(primary) : undefined;
      if (!normalized && primary !== "") throw new RequestError(400, "Choose a valid primary stack.");
      const settings: Overrides = {
        primary: normalized ?? null, additions: parseTags(fields.additions), suppressions: parseTags(fields.suppressions),
      };
      tx.insert(overrides).values({ repositoryId, ...settings })
        .onConflictDoUpdate({ target: overrides.repositoryId, set: settings }).run();
    } else throw new RequestError(400, "Choose a stack action.");
    markEdited(tx, repositoryId, new Date().toISOString());
    return { saved: true };
  });
}
