import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base } from "@playwright/test";

export async function launchTestServer(path: string) {
  const child = fork(fileURLToPath(new URL("./server.mjs", import.meta.url)), {
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { ...process.env, REPO_MANAGER_DB_PATH: path },
  });
  let logs = "";
  const collect = (chunk: Buffer) => { logs = (logs + chunk.toString("utf8")).slice(-128_000); };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);

  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  };
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Test server startup timed out")), 60_000);
      timeout.unref();
      child.once("error", reject);
      child.once("exit", (code) => reject(new Error(`Test server exited during startup (${code})\n${logs}`)));
      child.once("message", (value) => {
        clearTimeout(timeout);
        if (typeof value !== "number") {
          reject(new Error("Missing test server port"));
          return;
        }
        resolve(value);
      });
    });
    return {
      origin: `http://127.0.0.1:${port}`, stop, logs: () => logs,
      async advance(ms: number) {
        const reply = once(child, "message");
        child.send({ advance: ms });
        await reply;
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

export const test = base.extend<{
  app: { readonly origin: string; path: string; restart: () => Promise<void>;
    advance: (ms: number) => Promise<void>; logs: () => string };
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring for fixture dependencies.
  app: async ({}, provide) => {
    const directory = await mkdtemp(join(tmpdir(), "repo-manager-playwright-"));
    const path = join(directory, "fixture.sqlite3");
    let server: Awaited<ReturnType<typeof launchTestServer>> | undefined;
    try {
      server = await launchTestServer(path);
      await provide({
        get origin() { return server!.origin; },
        path,
        advance: (ms) => server!.advance(ms),
        logs: () => server!.logs(),
        async restart() {
          await server!.stop();
          server = await launchTestServer(path);
        },
      });
    } finally {
      await server?.stop();
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  },
});
