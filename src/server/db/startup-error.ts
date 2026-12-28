import "server-only";

const guidance = {
  backup: {
    title: "Catalogue update paused",
    detail: "The backup could not be created or verified. Check folder permissions and free space, then retry.",
  },
  locked: {
    title: "Catalogue database is locked",
    detail: "Close other Repository Manager instances or SQLite tools using this file, then try again.",
  },
  path: {
    title: "Catalogue path is unavailable",
    detail: "Check that the database file and its folder are writable. If you need a different location, stop the app, set REPO_MANAGER_DB_PATH to a writable path, and restart.",
  },
  migration: {
    title: "Catalogue migration could not finish",
    detail: "Stop the app and check that this installation includes the catalogue’s migrations. Keep the existing file. If you need to restore a verified backup, restore it into a new database path.",
  },
  damaged: {
    title: "Catalogue database could not be read",
    detail: "Keep the existing file. Stop the app and restore a verified backup into a new database path.",
  },
  open: {
    title: "Catalogue database could not open",
    detail: "Check the database location and available disk space, then try again. Keep the existing file for recovery.",
  },
};

type StartupIssue = keyof typeof guidance;

export class DatabaseStartupError extends Error {
  readonly detail: string;

  constructor(readonly issue: StartupIssue, readonly path: string, detail?: string, readonly backupFolder?: string) {
    super(guidance[issue].title);
    this.detail = detail ?? guidance[issue].detail;
  }
}

function errorCode(error: unknown) {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";
}

export function databaseStartupError(error: unknown, path: string, migrating: boolean) {
  if (error instanceof DatabaseStartupError) return error;
  const code = errorCode(error) || (error instanceof Error ? errorCode(error.cause) : "");
  let issue: StartupIssue = migrating ? "migration" : "open";
  if (/^SQLITE_(BUSY|LOCKED)/.test(code)) issue = "locked";
  else if (/^SQLITE_(CANTOPEN|READONLY|PERM)/.test(code) ||
    ["EACCES", "EPERM", "ENOENT", "ENOTDIR", "EISDIR", "EEXIST", "EROFS"].includes(code)) issue = "path";
  else if (/^SQLITE_(CORRUPT|NOTADB)/.test(code)) issue = "damaged";
  return new DatabaseStartupError(issue, path);
}
