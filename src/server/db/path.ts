import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export function databasePath(
  env: Record<string, string | undefined> = process.env,
  platform = process.platform,
  home = homedir(),
): string {
  const override = env.REPO_MANAGER_DB_PATH;
  if (override) return resolve(override);

  const defaultDataDir = platform === "win32" ? join(home, "AppData", "Local") : join(home, ".local", "share");
  const configuredDir = platform === "win32" ? env.LOCALAPPDATA : env.XDG_DATA_HOME;
  const dataDir = configuredDir && isAbsolute(configuredDir) ? configuredDir : defaultDataDir;
  return join(dataDir, "github-repo-manager", "catalogue.sqlite3");
}
