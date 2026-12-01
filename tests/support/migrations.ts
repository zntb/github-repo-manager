import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function makeHistoricalMigrations(directory: string, count: number) {
  const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as {
    entries: Array<{ tag: string }>;
  };
  const entries = journal.entries.slice(0, count);
  await mkdir(join(directory, "meta"), { recursive: true });
  await Promise.all([
    writeFile(join(directory, "meta", "_journal.json"), JSON.stringify({ ...journal, entries })),
    ...entries.map(({ tag }) => copyFile(`drizzle/${tag}.sql`, join(directory, `${tag}.sql`))),
  ]);
  return journal.entries.length;
}
