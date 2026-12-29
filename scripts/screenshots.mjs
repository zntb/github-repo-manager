import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "docs", "screenshots");
const passphrase = "fixture words for the vault";
const repositories = [
  { id: "core", owner: "alpha", name: "core", stack: "Next.js", updated: "2026-12-08T09:00:00Z", visibility: "private" },
  { id: "site", owner: "alpha", name: "site", stack: "Laravel", updated: "2026-12-04T09:00:00Z", visibility: "public" },
  { id: "api", owner: "workspace", name: "api", stack: "Rust", updated: "2026-11-27T09:00:00Z", visibility: "private" },
];

async function startServer(path) {
  const child = fork(fileURLToPath(new URL("../e2e/server.mjs", import.meta.url)), {
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    env: { ...process.env, REPO_MANAGER_DB_PATH: path },
  });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  };
  try {
    const port = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", code => reject(new Error(`Server exited during startup (${code})`)));
      child.once("message", resolve);
    });
    return { origin: `http://127.0.0.1:${port}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

function seed(path) {
  const db = new Database(path, { fileMustExist: true });
  try {
    const insert = db.prepare(`INSERT INTO repository
      (id, node_id, name, full_name, owner, visibility, web_url, archived, fork, default_branch, github_created_at, github_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'main', '2025-01-01T10:00:00Z', ?)`);
    for (const row of repositories) {
      insert.run(row.id, `node-${row.id}`, row.name, `${row.owner}/${row.name}`, row.owner, row.visibility,
        `https://github.com/${row.owner}/${row.name}`, row.updated);
    }
    const override = db.prepare("INSERT INTO stack_override (repository_id, primary_stack, additions, suppressions) VALUES (?, ?, '[]', '[]')");
    for (const row of repositories) override.run(row.id, row.stack);
  } finally { db.close(); }
}

await mkdir(output, { recursive: true });
const directory = join(root, ".local", "screenshots");
await rm(directory, { recursive: true, force: true, maxRetries: 3 });
await mkdir(directory, { recursive: true });
const path = join(directory, "catalogue.sqlite3");
const server = await startServer(path);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`${server.origin}/vault`);
  const response = await page.request.post(`${server.origin}/api/vault`, {
    headers: { origin: server.origin }, data: { action: "create", passphrase },
  });
  if (!response.ok()) throw new Error(`Vault setup returned ${response.status()}`);
  seed(path);
  const post = async (pathname, data) => {
    const reply = await page.request.post(`${server.origin}${pathname}`, { headers: { origin: server.origin }, data });
    if (!reply.ok()) throw new Error(`${pathname} returned ${reply.status()}`);
    return reply;
  };
  await post("/api/credentials", {
    ownerKind: "personal", label: "Personal", resourceOwner: "alpha", token: "github_pat_fixture_alpha",
  });
  await post("/api/backup", { action: "create" });
  const shots = [
    { name: "catalogue", path: "/" },
    { name: "repository-overview", path: "/repositories/core" },
    { name: "import", path: "/import" },
    { name: "connections", path: "/connections" },
    { name: "vault", path: "/vault" },
    { name: "recovery", path: "/recovery" },
  ];
  for (const shot of shots) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(shot.name)) continue;
    await page.goto(`${server.origin}${shot.path}`);
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: join(output, `${shot.name}.png`), fullPage: true });
    console.log(`Wrote docs/screenshots/${shot.name}.png`);
    if (shot.name === "catalogue") {
      await page.getByRole("button", { name: "Export catalogue" }).click();
      await page.getByLabel("Exclude personal tags").check();
      await page.getByRole("dialog").screenshot({ path: join(output, "catalogue-export.png") });
      console.log("Wrote docs/screenshots/catalogue-export.png");
    }
  }
} finally {
  await browser.close();
  await server.stop();
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
}
