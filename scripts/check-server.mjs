import "./next-env.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import next from "next";

export async function startCheckServer() {
  const hostname = "127.0.0.1";
  const server = createServer();
  const listening = once(server, "listening");
  server.listen(0, hostname);
  await listening;
  const { port } = server.address();
  process.env.REPO_MANAGER_ORIGIN = `http://${hostname}:${port}`;
  const app = next({ dev: false, hostname, port, httpServer: server });
  await app.prepare();
  server.on("request", app.getRequestHandler());
  process.send(port);
  process.once("disconnect", () => process.exit());
}

if (import.meta.main) await startCheckServer();
