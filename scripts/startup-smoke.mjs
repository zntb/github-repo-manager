import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const host = "127.0.0.1";
const listener = createServer();
const listening = once(listener, "listening");
listener.listen(0, host);
await listening;
const { port } = listener.address();
await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));

const directory = await mkdtemp(join(tmpdir(), "repo-manager-smoke-"));
const env = { ...process.env, PORT: String(port), REPO_MANAGER_DB_PATH: join(directory, "fixture.sqlite3") };
delete env.REPO_MANAGER_ORIGIN;
const child = spawn(process.execPath, [
  "--import", "./scripts/next-env.mjs", "./node_modules/next/dist/bin/next", "start", "--hostname", host,
], { env, stdio: ["ignore", "pipe", "pipe"] });
const exited = once(child, "exit").catch(() => undefined);
let logs = "";
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", chunk => { logs = (logs + chunk.toString("utf8")).slice(-4000); });
}

try {
  const origin = `http://${host}:${port}`;
  const deadline = Date.now() + 30_000;
  let response;
  while (Date.now() < deadline && child.exitCode === null) {
    response = await fetch(origin, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
    if (response?.ok) break;
    await delay(100);
  }
  if (!response?.ok || !(await response.text()).includes("Repository catalogue")) {
    throw new Error(`The production catalogue did not start on loopback.\n${logs}`);
  }
  const vault = await fetch(`${origin}/api/vault`, { signal: AbortSignal.timeout(3000) });
  if (!vault.ok || (await vault.json()).exists !== false) throw new Error("The new catalogue did not initialize.");
  console.log("Production loopback startup, catalogue migration, and vault status verified.");
} finally {
  if (child.exitCode === null && child.signalCode === null && child.pid) child.kill();
  await exited;
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
}
