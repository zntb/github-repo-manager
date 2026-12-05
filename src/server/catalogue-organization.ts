import "server-only";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { catalogueQuery, normalizePersonalTag, readFilters } from "../lib/catalogue";
import type { AppDatabase } from "./db";
import { catalogueViews, repositoryOrganization } from "./db/schema";
import { RequestError } from "./http";
import { markEdited, requireRepository } from "./repository-local";

export function savedCatalogueViews(db: AppDatabase) {
  return db.select({ id: catalogueViews.id, name: catalogueViews.name, query: catalogueViews.query })
    .from(catalogueViews).orderBy(catalogueViews.nameKey, catalogueViews.id).all();
}

export function organizeCatalogue(db: AppDatabase, fields: Record<string, unknown>, now = new Date().toISOString()) {
  const { action, repositoryId, favorite, tag, query, viewId } = fields;
  if (action === "saveView") {
    const name = typeof fields.name === "string" ? fields.name.trim().normalize("NFC") : "";
    if (!name || name.length > 80 || /\p{C}/u.test(name)) throw new RequestError(400, "Enter a view name of up to 80 characters.");
    if (typeof query !== "string" || query.length > 8192) throw new RequestError(400, "Apply the catalogue filters again before saving this view.");
    const filters = readFilters(Object.fromEntries(new URLSearchParams(query)));
    const view = { id: randomUUID(), name, nameKey: name.toLowerCase(), query: catalogueQuery(filters) };
    if (!db.insert(catalogueViews).values(view).onConflictDoNothing().run().changes) {
      throw new RequestError(409, "A saved view already uses this name.");
    }
    return { saved: true };
  }
  if (action === "removeView") {
    if (typeof viewId !== "string" || !viewId || viewId.length > 128) throw new RequestError(400, "Select a saved view.");
    return { removed: db.delete(catalogueViews).where(eq(catalogueViews.id, viewId)).run().changes > 0 };
  }
  if (action !== "favorite" && action !== "addTag" && action !== "removeTag") {
    throw new RequestError(400, "Choose a catalogue organization action.");
  }
  if (typeof repositoryId !== "string" || !repositoryId) throw new RequestError(400, "Select a repository.");
  return db.transaction((tx) => {
    requireRepository(tx, repositoryId);
    const current = tx.select().from(repositoryOrganization).where(eq(repositoryOrganization.repositoryId, repositoryId)).get();
    const save = (values: { favorite: boolean } | { personalTags: string[] }) => {
      tx.insert(repositoryOrganization).values({ repositoryId, ...values })
        .onConflictDoUpdate({ target: repositoryOrganization.repositoryId, set: values }).run();
      markEdited(tx, repositoryId, now);
    };
    if (action === "favorite") {
      if (typeof favorite !== "boolean") throw new RequestError(400, "Choose whether to favorite this repository.");
      if ((current?.favorite ?? false) !== favorite) save({ favorite });
      return { favorite };
    }
    const name = normalizePersonalTag(tag);
    if (!name) throw new RequestError(400, "Use up to 48 letters, numbers, spaces, hyphens, or underscores for a personal tag.");
    const existing = current?.personalTags ?? [];
    const tags = new Set(existing);
    if (action === "addTag") {
      if (tags.has(name)) return { personalTags: existing };
      if (tags.size >= 24) throw new RequestError(400, "A repository can have up to 24 personal tags.");
      tags.add(name);
    } else if (!tags.delete(name)) return { personalTags: existing };
    const personalTags = [...tags].sort((a, b) => a.localeCompare(b, "en"));
    save({ personalTags });
    return { personalTags };
  }, { behavior: "immediate" });
}
