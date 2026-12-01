const users = {
  github_pat_fixture_alpha: { node_id: "fixture-alpha", login: "alpha", name: "Alpha" },
  github_pat_fixture_org: { node_id: "fixture-alpha", login: "alpha", name: "Alpha" },
  github_pat_fixture_beta: { node_id: "fixture-beta", login: "beta", name: "Beta" },
};

export function installGitHubFixture() {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "api.github.com") return original(input, init);
    const request = new Request(input, init);
    if (request.method !== "GET") throw new Error("Unexpected fixture request");
    const token = request.headers.get("authorization")?.slice("Bearer ".length);
    const user = Object.hasOwn(users, token) ? users[token] : undefined;
    if (!user) return Response.json({ message: "Bad credentials" }, { status: 401 });
    if (url.pathname === "/user") return Response.json(user);
    if (url.pathname === "/user/repos" && token !== "github_pat_fixture_org") {
      return Response.json([{ node_id: `node-${user.login}` }]);
    }
    if (url.pathname === "/orgs/workspace/repos" && token === "github_pat_fixture_org") {
      return Response.json([{ node_id: "node-organization" }]);
    }
    return Response.json({ message: "Forbidden" }, { status: 403 });
  };
}
