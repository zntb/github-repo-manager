const users = {
  github_pat_fixture_alpha: { node_id: "fixture-alpha", login: "alpha", name: "Alpha" },
  github_pat_fixture_alpha_replacement: { node_id: "fixture-alpha", login: "alpha", name: "Alpha" },
  github_pat_fixture_org: { node_id: "fixture-alpha", login: "alpha", name: "Alpha" },
  github_pat_fixture_beta: { node_id: "fixture-beta", login: "beta", name: "Beta" },
};

function repo(owner, name, node, visibility = "public") {
  return {
    name, node_id: node, full_name: `${owner}/${name}`, owner: { login: owner },
    html_url: `https://github.com/${owner}/${name}`, visibility,
    description: `Fixture for ${owner}/${name}`, archived: false, fork: false, default_branch: "main",
    created_at: "2025-01-01T10:00:00Z", updated_at: "2025-11-01T10:00:00Z", pushed_at: null,
  };
}

const core = repo("alpha", "core", "node-core", "private");
const extra = repo("alpha", "extra", "node-extra");
const hidden = repo("alpha", "hidden", "node-hidden");
const renamed = repo("workspace", "core-renamed", "node-core", "private");
const beta = repo("beta", "public", "node-beta");

export function installGitHubFixture() {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "api.github.com") return original(input, init);
    const state = await readFile(`${process.env.REPO_MANAGER_DB_PATH}.github.json`, "utf8")
      .then(JSON.parse, (error) => { if (error.code !== "ENOENT") throw error; return {}; });
    if (state.offline) throw new TypeError("GitHub fixture is offline");
    const request = new Request(input, init);
    if (request.method !== "GET") throw new Error("Unexpected fixture request");
    const token = request.headers.get("authorization")?.slice("Bearer ".length);
    const user = Object.hasOwn(users, token) ? users[token] : undefined;
    if (!user) return Response.json({ message: "Bad credentials" }, { status: 401 });
    if (url.pathname === "/user") return Response.json(user);
    if (url.pathname === "/user/repos" && token !== "github_pat_fixture_org") {
      if (user.login === "beta") return Response.json([beta]);
      if (url.searchParams.get("per_page") === "1") return Response.json([core]);
      if (url.searchParams.get("page") === "2") return Response.json([extra]);
      return Response.json([core, hidden], {
        headers: { link: '<https://api.github.com/user/repos?per_page=30&page=2>; rel="next"' },
      });
    }
    if (url.pathname === "/orgs/workspace/repos" && token === "github_pat_fixture_org") {
      return Response.json([renamed]);
    }
    if (url.pathname.startsWith("/repos/")) {
      const candidates = token === "github_pat_fixture_org" ? [renamed] :
        token === "github_pat_fixture_beta" ? [beta] : [core, extra, hidden];
      const repository = candidates.find(({ full_name }) => url.pathname === `/repos/${full_name}`);
      return repository ? Response.json(repository) : Response.json({}, { status: 404 });
    }
    return Response.json({ message: "Forbidden" }, { status: 403 });
  };
}
import { readFile } from "node:fs/promises";

