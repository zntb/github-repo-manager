import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { setupKinds, type SetupKind, type SetupProfile } from "../lib/setup";
import { database, type AppDatabase } from "./db";
import { profiles, secrets, setupItems, variables } from "./db/schema";
import { RequestError } from "./http";
import { markEdited, requireRepository } from "./repository-local";
import { encryptedSecret, readSecret } from "./vault";

export function repositorySetup(repositoryId: string, db = database(), unlocked = true): SetupProfile[] {
  const rows = db.select({ id: profiles.id, label: profiles.label }).from(profiles)
    .where(eq(profiles.repositoryId, repositoryId)).orderBy(profiles.label, profiles.id).all();
  return rows.map((row) => ({
    ...row,
    items: db.select({ id: setupItems.id, kind: setupItems.kind, label: setupItems.label, value: setupItems.value })
      .from(setupItems).where(eq(setupItems.profileId, row.id)).orderBy(setupItems.kind, setupItems.label, setupItems.id).all()
      .map(item => unlocked ? item : { ...item, value: "" }),
    variables: db.select({ id: variables.id, name: variables.name, example: variables.example, secretId: variables.secretId })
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
  if (!db.select({ id: profiles.id }).from(profiles)
    .where(and(eq(profiles.id, profileId), eq(profiles.repositoryId, repositoryId))).get()) {
    throw new RequestError(404, "This setup profile no longer exists.");
  }
}

function matchVariable(db: Pick<AppDatabase, "select">, profileId: string, variableId: string) {
  const variable = db.select().from(variables)
    .where(and(eq(variables.id, variableId), eq(variables.profileId, profileId))).get();
  if (!variable) throw new RequestError(404, "This environment variable no longer exists.");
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
      const duplicate = tx.select({ id: profiles.id }).from(profiles)
        .where(and(eq(profiles.repositoryId, repositoryId), eq(profiles.label, label),
          profileId ? ne(profiles.id, profileId) : undefined)).get();
      if (duplicate) throw new RequestError(409, "A setup profile already uses this name.");
      if (profileId) {
        matchProfile(tx, repositoryId, profileId);
        tx.update(profiles).set({ label }).where(eq(profiles.id, profileId)).run();
      } else {
        tx.insert(profiles).values({ id: randomUUID(), repositoryId, label }).run();
      }
    } else {
      const profileId = identity(fields.profileId, "profile");
      matchProfile(tx, repositoryId, profileId);
      if (action === "deleteProfile") {
        tx.delete(profiles).where(eq(profiles.id, profileId)).run();
      } else if (action === "saveItem") {
        const label = text(fields.label, 120, "Enter a name of up to 120 characters.").trim();
        const { kind } = fields;
        if (typeof kind !== "string" || !Object.hasOwn(setupKinds, kind)) throw new RequestError(400, "Select a setup item type.");
        const value = text(fields.value, 8192, "Enter a command or runtime version of up to 8,192 characters.");
        const next = { kind: kind as SetupKind, label, value };
        if (fields.itemId === undefined) {
          tx.insert(setupItems).values({ id: randomUUID(), profileId, ...next }).run();
        } else {
          const itemId = identity(fields.itemId, "setup item");
          if (tx.update(setupItems).set(next).where(and(eq(setupItems.id, itemId), eq(setupItems.profileId, profileId)))
            .run().changes !== 1) throw new RequestError(404, "This setup item no longer exists.");
        }
      } else if (action === "deleteItem") {
        const itemId = identity(fields.itemId, "setup item");
        if (tx.delete(setupItems).where(and(eq(setupItems.id, itemId), eq(setupItems.profileId, profileId)))
          .run().changes !== 1) throw new RequestError(404, "This setup item no longer exists.");
      } else if (action === "saveVariable") {
        const name = text(fields.name, 128, "Enter an environment variable name.");
        if (!/^[a-z_][a-z0-9_]{0,127}$/i.test(name)) throw new RequestError(400, "Use letters, digits and underscores. Start with a letter or underscore.");
        const example = text(fields.example, 8192, "Use up to 8,192 characters for the example.", false);
        const id = fields.variableId === undefined ? undefined : identity(fields.variableId, "environment variable");
        const duplicate = tx.select({ id: variables.id }).from(variables)
          .where(and(eq(variables.profileId, profileId), eq(variables.name, name), id ? ne(variables.id, id) : undefined)).get();
        if (duplicate) throw new RequestError(409, "This profile already uses that variable name.");
        if (id) {
          matchVariable(tx, profileId, id);
          tx.update(variables).set({ name, example }).where(eq(variables.id, id)).run();
        } else {
          tx.insert(variables).values({ id: randomUUID(), profileId, name, example }).run();
        }
      } else {
        const variable = matchVariable(tx, profileId, identity(fields.variableId, "environment variable"));
        if (action === "deleteVariable") {
          tx.delete(variables).where(eq(variables.id, variable.id)).run();
        } else if (action === "saveActual" || action === "removeActual") {
          if (action === "saveActual") {
            const value = text(fields.actual, 16_384, "Use up to 16,384 characters for the actual value.", false);
            const record = encryptedSecret(sessionKey, `environment:${variable.id}:actual`, value, variable.secretId ?? undefined);
            tx.insert(secrets).values(record).onConflictDoUpdate({ target: secrets.id, set: record }).run();
            tx.update(variables).set({ secretId: record.id }).where(eq(variables.id, variable.id)).run();
          } else if (variable.secretId) {
            tx.update(variables).set({ secretId: null }).where(eq(variables.id, variable.id)).run();
            tx.delete(secrets).where(eq(secrets.id, variable.secretId)).run();
          }
        } else {
          throw new RequestError(400, "Choose a setup action.");
        }
      }
    }
    markEdited(tx, repositoryId, new Date().toISOString());
    return { saved: true };
  });
}

export function actualEnvironmentValue(db: AppDatabase, fields: Record<string, unknown>, key: Buffer) {
  const repositoryId = identity(fields.repositoryId, "repository");
  const profileId = identity(fields.profileId, "profile");
  matchProfile(db, repositoryId, profileId);
  const variable = matchVariable(db, profileId, identity(fields.variableId, "environment variable"));
  if (!variable.secretId) throw new RequestError(404, "This variable has no stored actual value.");
  return readSecret(db, key, variable.secretId, `environment:${variable.id}:actual`);
}
