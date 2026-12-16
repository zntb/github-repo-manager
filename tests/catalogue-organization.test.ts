import { expect, test } from "vitest";
import { openDatabase } from "../src/server/db";
import { repositories } from "../src/server/db/schema";
import { organizeCatalogue, savedCatalogueViews } from "../src/server/catalogue-organization";

function seed() {
  const { orm, client } = openDatabase(":memory:");
  const repository = (id: string) => orm.insert(repositories).values({
    id, nodeId: `node-${id}`, name: id, fullName: `alpha/${id}`, owner: "alpha",
    visibility: "private" as const, webUrl: `https://github.com/alpha/${id}`, archived: false, fork: false,
    defaultBranch: "main", githubCreatedAt: "2025-01-01",
  }).run();
  repository("local");
  repository("limit");
  return { orm, client };
}

test("saved views validate input, keep canonical filters, reject duplicate names, and sort", () => {
  const { orm, client } = seed();
  try {
    expect(() => organizeCatalogue(orm, { action: "saveView", name: " ", query: "" })).toThrow(/view name/);
    expect(() => organizeCatalogue(orm, { action: "saveView", name: "x".repeat(81), query: "" })).toThrow(/view name/);
    expect(() => organizeCatalogue(orm, { action: "saveView", name: "bad\u0001name", query: "" })).toThrow(/view name/);
    expect(() => organizeCatalogue(orm, { action: "saveView", name: "View" })).toThrow(/Apply the catalogue filters/);
    expect(() => organizeCatalogue(orm, { action: "saveView", name: "View", query: "x".repeat(8193) }))
      .toThrow(/Apply the catalogue filters/);
    expect(organizeCatalogue(orm, {
      action: "saveView", name: "  Favorites  ", query: "favorites=true&page=2&sort=modified&search=A+B&ignored=yes",
    })).toEqual({ saved: true });
    expect(organizeCatalogue(orm, { action: "saveView", name: "Beta", query: "" })).toEqual({ saved: true });
    expect(organizeCatalogue(orm, { action: "saveView", name: "alpha", query: "forked=true" })).toEqual({ saved: true });
    expect(() => organizeCatalogue(orm, { action: "saveView", name: "favorites", query: "" }))
      .toThrow(/already uses this name/);
    const views = savedCatalogueViews(orm);
    expect(views.map(view => view.name)).toEqual(["alpha", "Beta", "Favorites"]);
    expect(views.find(view => view.name === "Favorites")?.query)
      .toBe("search=A+B&favorites=true&sort=modified");
    expect(views.find(view => view.name === "alpha")?.query).toBe("forked=true");
    expect(() => organizeCatalogue(orm, { action: "removeView", viewId: "" })).toThrow(/Select a saved view/);
    expect(organizeCatalogue(orm, { action: "removeView", viewId: "missing" })).toEqual({ removed: false });
    expect(organizeCatalogue(orm, { action: "removeView", viewId: views[0].id })).toEqual({ removed: true });
    expect(savedCatalogueViews(orm).map(view => view.name)).toEqual(["Beta", "Favorites"]);
  } finally { client.close(); }
});

test("favorites and personal tags validate input, avoid redundant edits, and enforce limits", () => {
  const { orm, client } = seed();
  try {
    expect(() => organizeCatalogue(orm, { action: "favorite", repositoryId: "missing", favorite: true }))
      .toThrow(/no longer in the catalogue/);
    expect(() => organizeCatalogue(orm, { action: "favorite", repositoryId: "local", favorite: "yes" }))
      .toThrow(/Choose whether/);
    expect(() => organizeCatalogue(orm, { action: "unknown", repositoryId: "local" }))
      .toThrow(/Choose a catalogue organization action/);
    expect(organizeCatalogue(orm, { action: "favorite", repositoryId: "local", favorite: true }, "2026-01-01"))
      .toEqual({ favorite: true });
    expect(orm.select().from(repositories).all().find(row => row.id === "local")?.localEditedAt)
      .toBe("2026-01-01");
    expect(organizeCatalogue(orm, { action: "favorite", repositoryId: "local", favorite: true }, "2026-02-01"))
      .toEqual({ favorite: true });
    expect(orm.select().from(repositories).all().find(row => row.id === "local")?.localEditedAt)
      .toBe("2026-01-01");
    expect(organizeCatalogue(orm, { action: "favorite", repositoryId: "local", favorite: false }, "2026-03-01"))
      .toEqual({ favorite: false });
    expect(orm.select().from(repositories).all().find(row => row.id === "local")?.localEditedAt)
      .toBe("2026-03-01");

    expect(() => organizeCatalogue(orm, { action: "addTag", repositoryId: "local", tag: "bad!" }))
      .toThrow(/personal tag/);
    expect(organizeCatalogue(orm, { action: "addTag", repositoryId: "local", tag: "  Follow-Up " }, "2026-04-01"))
      .toEqual({ personalTags: ["follow-up"] });
    expect(organizeCatalogue(orm, { action: "addTag", repositoryId: "local", tag: "FOLLOW-UP" }, "2026-05-01"))
      .toEqual({ personalTags: ["follow-up"] });
    expect(orm.select().from(repositories).all().find(row => row.id === "local")?.localEditedAt)
      .toBe("2026-04-01");
    expect(organizeCatalogue(orm, { action: "addTag", repositoryId: "local", tag: "Alpha" }, "2026-05-01"))
      .toEqual({ personalTags: ["alpha", "follow-up"] });
    expect(organizeCatalogue(orm, { action: "removeTag", repositoryId: "local", tag: "missing" }, "2026-06-01"))
      .toEqual({ personalTags: ["alpha", "follow-up"] });
    expect(organizeCatalogue(orm, { action: "removeTag", repositoryId: "local", tag: "ALPHA" }, "2026-06-01"))
      .toEqual({ personalTags: ["follow-up"] });

    for (let index = 1; index <= 24; index++) {
      organizeCatalogue(orm, { action: "addTag", repositoryId: "limit", tag: `tag-${index}` }, "2026-07-01");
    }
    expect(() => organizeCatalogue(orm, { action: "addTag", repositoryId: "limit", tag: "too-many" }))
      .toThrow(/up to 24 personal tags/);
  } finally { client.close(); }
});
