import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import { setupKinds, type SetupKind, type SetupProfile } from "../lib/setup";
import { database, type AppDatabase } from "./db";
import { profiles, secrets, setupItems, variables } from "./db/schema";
import { RequestError } from "./http";
import { checkRevision, markEdited, requireRepository } from "./repository-local";
import { encryptedSecret, readSecret } from "./vault";

export function repositorySetup(repositoryId: string, db = database(), unlocked = true): SetupProfile[] {
  const rows = db.select({ id: profiles.id, revision: profiles.revision, label: profiles.label }).from(profiles)
    .where(eq(profiles.repositoryId, repositoryId)).orderBy(profiles.label, profiles.id).all();
  return rows.map((row) => ({
    ...row,
    items: db.select({ id: setupItems.id, revision: setupItems.revision, kind: setupItems.kind, label: setupItems.label, value: setupItems.value })
      .from(setupItems).where(eq(setupItems.profileId, row.id)).orderBy(setupItems.kind, setupItems.label, setupItems.id).all()
      .map(item => unlocked ? item : { ...item, value: "" }),
    variables: db.select({ id: variables.id, revision: variables.revision, name: variables.name, example: variables.example, secretId: variables.secretId })
      .from(variables).where(eq(variables.profileId, row.id)).orderBy(variables.name, variables.id).all()
      .map(({ secretId, ...variable }) => ({ ...variable, example: unlocked ? variable.example : "", hasActual: secretId !== null })),
  }));
}

function text(value: unknown, length: number, message: string, required = true): string {
  if (typeof value !== "string" || value.length > length || (required && !value.trim())) {
    throw new RequestError(400, message);
  }
  return value;
}

function identity(value: unknown, label: string) {
  return text(value, 128, `Select a valid ${label}.`);
}

function matchProfile(db: Pick<AppDatabase, "select">, repositoryId: string, profileId: string) {
  const profile = db.select({ revision: profiles.revision }).from(profiles)
    .where(and(eq(profiles.id, profileId), eq(profiles.repositoryId, repositoryId))).get();
  if (!profile) throw new RequestError(404, "This setup profile no longer exists.", "stale");
  return profile;
}

function matchVariable(db: Pick<AppDatabase, "select">, profileId: string, variableId: string) {
  const variable = db.select().from(variables)
    .where(and(eq(variables.id, variableId), eq(variables.profileId, profileId))).get();
  if (!variable) throw new RequestError(404, "This environment variable no longer exists.", "stale");
  return variable;
}

export function setupAction(db: AppDatabase, fields: Record<string, unknown>, key?: Buffer) {
  if (!key) throw new RequestError(423, "Unlock the vault to view or change setup values.");
  const sessionKey = key;
  const { action } = fields;
  const repositoryId = identity(fields.repositoryId, "repository");
  return db.transaction((tx) => {
    requireRepository(tx, repositoryId);
    if (action === "saveProfile") {
      const label = text(fields.label, 100, "Enter a profile name of up to 100 characters.").trim();
      const profileId = fields.profileId === undefined ? undefined : identity(fields.profileId, "profile");
      if (profileId) checkRevision(fields.revision, matchProfile(tx, repositoryId, profileId).revision, "This profile");
      const duplicate = tx.select({ id: profiles.id }).from(profiles)
        .where(and(eq(profiles.repositoryId, repositoryId), eq(profiles.label, label),
          profileId ? ne(profiles.id, profileId) : undefined)).get();
      if (duplicate) throw new RequestError(409, "A setup profile already uses this name.");
      if (profileId) {
        tx.update(profiles).set({ label, revision: sql`${profiles.revision} + 1` }).where(eq(profiles.id, profileId)).run();
      } else {
        tx.insert(profiles).values({ id: randomUUID(), repositoryId, label }).run();
      }
    } else {
      const profileId = identity(fields.profileId, "profile");
      const profile = matchProfile(tx, repositoryId, profileId);
      if (action === "deleteProfile") {
        checkRevision(fields.revision, profile.revision, "This profile or one of its entries");
        tx.delete(profiles).where(eq(profiles.id, profileId)).run();
      } else if (action === "saveItem" || action === "deleteItem") {
        const itemId = fields.itemId === undefined && action === "saveItem" ? undefined : identity(fields.itemId, "setup item");
        const existing = itemId && and(eq(setupItems.id, itemId), eq(setupItems.profileId, profileId));
        if (existing) {
          const item = tx.select({ revision: setupItems.revision }).from(setupItems).where(existing).get();
          if (!item) throw new RequestError(404, "This setup item no longer exists.", "stale");
          checkRevision(fields.revision, item.revision, "This setup item");
        }
        if (action === "deleteItem" && existing) {
          tx.delete(setupItems).where(existing).run();
        } else {
          const label = text(fields.label, 120, "Enter a name of up to 120 characters.").trim();
          const { kind } = fields;
          if (typeof kind !== "string" || !Object.hasOwn(setupKinds, kind)) throw new RequestError(400, "Select a setup item type.");
          const value = text(fields.value, 8192, "Enter a command or runtime version of up to 8,192 characters.");
          const next = { kind: kind as SetupKind, label, value };
          if (existing) tx.update(setupItems).set({ ...next, revision: sql`${setupItems.revision} + 1` }).where(existing).run();
          else tx.insert(setupItems).values({ id: randomUUID(), profileId, ...next }).run();
        }
      } else if (action === "saveVariable") {
        const name = text(fields.name, 128, "Enter an environment variable name.");
        if (!/^[a-z_][a-z0-9_]{0,127}$/i.test(name)) throw new RequestError(400, "Use letters, digits and underscores. Start with a letter or underscore.");
        const example = text(fields.example, 8192, "Use up to 8,192 characters for the example.", false);
        const id = fields.variableId === undefined ? undefined : identity(fields.variableId, "environment variable");
        if (id) checkRevision(fields.revision, matchVariable(tx, profileId, id).revision, "This variable");
        const duplicate = tx.select({ id: variables.id }).from(variables)
          .where(and(eq(variables.profileId, profileId), eq(variables.name, name), id ? ne(variables.id, id) : undefined)).get();
        if (duplicate) throw new RequestError(409, "This profile already uses that variable name.");
        if (id) {
          tx.update(variables).set({ name, example, revision: sql`${variables.revision} + 1` }).where(eq(variables.id, id)).run();
        } else {
          tx.insert(variables).values({ id: randomUUID(), profileId, name, example }).run();
        }
      } else {
        const variable = matchVariable(tx, profileId, identity(fields.variableId, "environment variable"));
        checkRevision(fields.revision, variable.revision, "This variable or its actual value");
        if (action === "deleteVariable") {
          tx.delete(variables).where(eq(variables.id, variable.id)).run();
        } else if (action === "saveActual" || action === "removeActual") {
          if (action === "saveActual") {
            const value = text(fields.actual, 16_384, "Use up to 16,384 characters for the actual value.", false);
            const record = encryptedSecret(sessionKey, `environment:${variable.id}:actual`, value, variable.secretId ?? undefined);
            tx.insert(secrets).values(record).onConflictDoUpdate({ target: secrets.id, set: record }).run();
            tx.update(variables).set({ secretId: record.id, revision: variable.revision + 1 }).where(eq(variables.id, variable.id)).run();
          } else if (variable.secretId) {
            tx.update(variables).set({ secretId: null, revision: variable.revision + 1 }).where(eq(variables.id, variable.id)).run();
            tx.delete(secrets).where(eq(secrets.id, variable.secretId)).run();
          }
        } else {
          throw new RequestError(400, "Choose a setup action.");
        }
      }
      // Deleting a profile cascades to its entries, so child edits invalidate old confirmations.
      if (action !== "deleteProfile") {
        tx.update(profiles).set({ revision: profile.revision + 1 }).where(eq(profiles.id, profileId)).run();
      }
    }
    markEdited(tx, repositoryId, new Date().toISOString());
    return { saved: true };
  }, { behavior: "immediate" });
}

export function actualEnvironmentValue(db: AppDatabase, fields: Record<string, unknown>, key: Buffer) {
  const repositoryId = identity(fields.repositoryId, "repository");
  const profileId = identity(fields.profileId, "profile");
  matchProfile(db, repositoryId, profileId);
  const variable = matchVariable(db, profileId, identity(fields.variableId, "environment variable"));
  if (!variable.secretId) throw new RequestError(404, "This variable has no stored actual value.");
  return readSecret(db, key, variable.secretId, `environment:${variable.id}:actual`);
}
