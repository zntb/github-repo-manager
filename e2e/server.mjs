import "../scripts/next-env.mjs";
import { createServer } from "node:http";
import next from "next";

const hostname = "127.0.0.1";
const server = createServer();
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, hostname, resolve);
});
const { port } = server.address();
const app = next({ dev: true, hostname, port, httpServer: server });
await app.prepare();
server.on("request", app.getRequestHandler());
process.send(port);
process.once("disconnect", () => process.exit());
