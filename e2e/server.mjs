import "../scripts/next-env.mjs";
import { createServer } from "node:http";
import next from "next";
import { installGitHubFixture } from "./github-fixture.mjs";

const hostname = "127.0.0.1";
installGitHubFixture();
const now = Date.now.bind(Date);
let offset = 0;
Date.now = () => now() + offset;
process.on("message", (value) => {
  if (value && typeof value.advance === "number") {
    offset += value.advance;
    process.send("clock advanced");
  }
});
const server = createServer();
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, hostname, resolve);
});
const { port } = server.address();
process.env.REPO_MANAGER_ORIGIN = `http://${hostname}:${port}`;
const app = next({ dev: false, hostname, port, httpServer: server });
await app.prepare();
server.on("request", app.getRequestHandler());
process.send(port);
process.once("disconnect", () => process.exit());
