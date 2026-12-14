import "server-only";
import type Database from "better-sqlite3";

export interface CatalogueCheck {
  ok: boolean;
  detail?: string;
}

const state = globalThis as typeof globalThis & { repositoryManagerCatalogueCheck?: CatalogueCheck };

/** The result of the startup quick check, or undefined before the first database open. */
export function catalogueCheck() {
  return state.repositoryManagerCatalogueCheck;
}

/** Turns the rows of `PRAGMA quick_check` into one result with a short detail. */
export function summarizeCheck(rows: unknown[]): CatalogueCheck {
  const messages = rows.map((row) => {
    if (row && typeof row === "object") {
      const values = Object.values(row as Record<string, unknown>);
      if (values.length) return String(values[0]);
    }
    return String(row);
  });
  if (messages.length === 1 && messages[0] === "ok") return { ok: true };
  return { ok: false, detail: messages.slice(0, 3).join("; ") || "The check returned no result." };
}

/** Fast SQLite check at startup. It reads the b-tree structure but not every row. */
export function checkCatalogue(client: Database.Database) {
  try {
    const result = summarizeCheck(client.pragma("quick_check") as unknown[]);
    state.repositoryManagerCatalogueCheck = result;
    return result;
  } catch (error) {
    const result = { ok: false, detail: error instanceof Error ? error.message : "The check could not run." };
    state.repositoryManagerCatalogueCheck = result;
    return result;
  }
}
