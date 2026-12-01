import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

export default async function startTestServer() {
  const child = fork(fileURLToPath(new URL("./server.mjs", import.meta.url)), {
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });

  const stop = () => { child.kill(); };
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Test server startup timed out")), 60_000);
      timeout.unref();
      child.once("error", reject);
      child.once("exit", (code) => reject(new Error(`Test server exited during startup (${code})`)));
      child.once("message", (value) => {
        clearTimeout(timeout);
        if (typeof value !== "number") {
          reject(new Error("Missing test server port"));
          return;
        }
        resolve(value);
      });
    });
    process.env.E2E_ORIGIN = `http://127.0.0.1:${port}`;
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}
