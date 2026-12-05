import { startCheckServer } from "../scripts/check-server.mjs";
import { installGitHubFixture } from "./github-fixture.mjs";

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
await startCheckServer();
