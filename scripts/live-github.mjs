import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

class CheckFailure extends Error {}

/** @param {{origin: string, databasePath: string, token: string, repository: string, ownerKind: "personal" | "organization"}} options */
export async function verifyGitHubWorkflow({ origin, databasePath, token, repository, ownerKind }) {
  const [resourceOwner] = repository.split("/");
  let cookie;
  let stage = "vault initialization";
  async function post(path, body) {
    const response = await fetch(origin + path, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
      headers: { origin, "content-type": "application/json", ...(cookie && { cookie }) },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new CheckFailure(`Failed at ${stage} (HTTP ${response.status}).`);
    const session = response.headers.getSetCookie().find(value => value.startsWith("repo_manager_vault="));
    if (session) cookie = session.split(";", 1)[0];
    return response.json();
  }

  try {
    const vault = await post("/api/vault", { action: "create", passphrase: randomBytes(32).toString("base64url") });
    if (!vault.unlocked || !cookie) throw new Error();
    stage = "credential connection";
    const credentials = await post("/api/credentials", { label: "Live check", ownerKind, resourceOwner, token });
    const credentialId = credentials[0]?.id;
    if (typeof credentialId !== "string") throw new Error();
    stage = "repository lookup";
    const { entries } = await post("/api/import", { action: "lookup", credentialId, lookup: repository });
    const candidate = entries[0];
    if (entries.length !== 1 || candidate.fullName.toLowerCase() !== repository.toLowerCase()) throw new Error();
    stage = "repository import";
    const imported = await post("/api/import", {
      action: "import", credentialId, entries: [{ nodeId: candidate.nodeId, fullName: candidate.fullName }],
    });
    if (imported.saved.length !== 1 || imported.saved[0] !== candidate.nodeId) throw new Error();

    const db = new Database(databasePath, { readonly: true, fileMustExist: true });
    try {
      const local = db.prepare("SELECT id FROM repository WHERE node_id = ?").get(candidate.nodeId);
      if (!local?.id) throw new Error();
      stage = "default-branch commit sync";
      const sync = await post("/api/sync", { repositoryId: local.id });
      const record = db.prepare("SELECT commit_sha, commit_state FROM repository_sync WHERE repository_id = ?").get(local.id);
      if (record?.commit_state !== "current" || !/^[a-f0-9]{40}$/i.test(record.commit_sha)) throw new Error();
      stage = "stack detection";
      const scan = db.prepare(`
        SELECT status, source_sha, primary_stack, json_array_length(evidence) AS evidence_count
        FROM stack_detection WHERE repository_id = ?
      `).get(local.id);
      if (sync.status !== "complete" || scan?.status !== "complete" || scan.source_sha !== record.commit_sha ||
        scan.primary_stack === "Unclassified" || scan.evidence_count < 1) throw new Error();
    } finally { db.close(); }
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
    throw new CheckFailure(`Failed at ${stage}.`);
  }
}

async function main() {
  const { REPO_MANAGER_LIVE_TOKEN: token, REPO_MANAGER_LIVE_REPOSITORY: repository,
    REPO_MANAGER_LIVE_OWNER_KIND: ownerKind = "personal" } = process.env;
  if (!token || !/^github_pat_[a-z\d_]{1,490}$/i.test(token) ||
    !repository || !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d_.-]{1,100}$/i.test(repository) ||
    [".", ".."].includes(repository.split("/")[1]) || (ownerKind !== "personal" && ownerKind !== "organization")) {
    throw new CheckFailure("Set a fine-grained test token, an authorized OWNER/REPO, and a valid owner kind before running the live check.");
  }

  const directory = await mkdtemp(join(tmpdir(), "repo-manager-live-"));
  const databasePath = join(directory, "catalogue.sqlite3");
  try {
    const env = { ...process.env, REPO_MANAGER_DB_PATH: databasePath };
    for (const name of Object.keys(env)) if (/^REPO_MANAGER_LIVE_/i.test(name)) delete env[name];
    const child = fork(fileURLToPath(new URL("./check-server.mjs", import.meta.url)), {
      execArgv: [], env, stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const exited = once(child, "exit").catch(() => undefined);
    try {
      const [port] = await Promise.race([
        once(child, "message", { signal: AbortSignal.timeout(60_000) }),
        exited.then(() => null),
      ]) ?? [];
      if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new CheckFailure("Temporary app failed to start. Build the production app first.");
      }
      await verifyGitHubWorkflow({ origin: `http://127.0.0.1:${port}`, databasePath, token, repository, ownerKind });
    } finally {
      if (child.exitCode === null && child.signalCode === null && child.pid) child.kill();
      await exited;
    }
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
}

if (import.meta.main) {
  const label = `Live GitHub check (${process.platform})`;
  try {
    await main();
    console.log(`${label}: repository import, commit sync, and stack detection passed.`);
  } catch (error) {
    console.error(`${label}: ${error instanceof CheckFailure ? error.message : "The temporary app or its cleanup failed."}`);
    process.exitCode = 1;
  }
}
