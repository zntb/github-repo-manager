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

function present(repository, state) {
  const fork = repository.fork || state.fork === repository.full_name;
  const archived = repository.archived || state.archived === repository.full_name;
  if (!fork && !archived) return repository;
  return {
    ...repository, fork, archived,
    ...(fork ? { parent: { full_name: "upstream/original", html_url: "https://github.com/upstream/original" } } : {}),
  };
}

function conditionalFixture(request, etag, data) {
  const headers = { etag };
  return request.headers.get("if-none-match") === etag
    ? new Response(null, { status: 304, headers }) : Response.json(data, { headers });
}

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
    if (state.echoRejectedToken) return Response.json({ message: `upstream fixture ${token}` }, { status: 403 });
    const user = Object.hasOwn(users, token) ? users[token] : undefined;
    if (!user) return Response.json({ message: "Bad credentials" }, { status: 401 });
    if (url.pathname === "/user") return Response.json(user);
    if (url.pathname === "/user/repos" && token !== "github_pat_fixture_org") {
      if (user.login === "beta") return state.rejectBetaDiscovery ? Response.json({}, { status: 401 }) : Response.json([present(beta, state)]);
      if (url.searchParams.get("per_page") === "1") return Response.json([present(core, state)]);
      if (url.searchParams.get("page") === "2") return Response.json(state.missingExtra ? [] : [present(extra, state)]);
      const perPage = url.searchParams.get("per_page") ?? "30";
      return Response.json([present(core, state), present(hidden, state)], {
        headers: { link: `<https://api.github.com/user/repos?per_page=${perPage}&page=2>; rel="next"` },
      });
    }
    if (url.pathname === "/orgs/workspace/repos" && token === "github_pat_fixture_org") {
      return Response.json([present(renamed, state)]);
    }
    if (url.pathname.startsWith("/repos/")) {
      const candidates = token === "github_pat_fixture_org" ? [renamed] :
        token === "github_pat_fixture_beta" ? (state.shareCore ? [beta, core] : [beta]) : [core, extra, hidden];
      const repository = candidates.find(({ full_name }) =>
        url.pathname === `/repos/${full_name}` || url.pathname.startsWith(`/repos/${full_name}/`));
      if (!repository) return Response.json({}, { status: 404 });
      if (state.missingExtra && repository === extra) return Response.json({}, { status: 404 });
      if (state.rejected === repository.full_name) return Response.json({}, { status: 401 });
      if (state.rateLimit === repository.full_name) {
        return Response.json({}, { status: 429, headers: { "retry-after": String(state.retryAfter ?? 1) } });
      }
      const branch = state.branch ?? repository.default_branch;
      if (url.pathname.endsWith("/commits")) {
        if (state.commitDelay && (!state.delayFor || state.delayFor === repository.full_name)) {
          await new Promise(resolve => setTimeout(resolve, state.commitDelay));
        }
        if (state.empty) return Response.json({ message: "Git Repository is empty." }, { status: 409 });
        if (state.failCommits || url.searchParams.get("sha") !== branch) return Response.json({}, { status: 404 });
        if (url.searchParams.get("per_page") !== "1") throw new Error("Unbounded commit request");
        const sha = state.sha ?? "a".repeat(40);
        return conditionalFixture(request, `"commit-${sha}"`, [{ sha, html_url: `${repository.html_url}/commit/${sha}`,
          commit: { message: "Fixture commit\nSecond line", committer: { date: "2026-12-01T10:00:00Z" } } }]);
      }
      if (url.pathname.endsWith("/languages")) return Response.json({});
      if (url.pathname.includes("/contents")) {
        if (url.searchParams.get("ref") !== (state.sha ?? "a".repeat(40))) throw new Error("Unpinned scan request");
        const content = Buffer.from(JSON.stringify({ dependencies: { next: "16", react: "19" } }));
        if (url.pathname.endsWith("/contents")) {
          if (state.partialScan || state.partialFor === repository.full_name) {
            return Response.json([{ name: "package.json", path: "package.json", type: "file", size: 1_000_000 }]);
          }
          return Response.json([
            { name: "package.json", path: "package.json", type: "file", size: content.length },
            { name: "tsconfig.json", path: "tsconfig.json", type: "file", size: 20 },
          ]);
        }
        if (state.denyFile) return Response.json({}, { status: 403 });
        if (url.pathname.endsWith("/contents/package.json")) return Response.json({
          path: "package.json", type: "file", size: content.length, encoding: "base64", content: content.toString("base64"),
        });
        throw new Error("Unexpected evidence path");
      }
      if (url.pathname !== `/repos/${repository.full_name}`) throw new Error("Unexpected repository request");
      const updatedAt = state.updatedAt ?? (state.sha ? "2026-12-02T10:00:00Z" : repository.updated_at);
      return conditionalFixture(request, `"metadata-${repository.node_id}-${branch}-${updatedAt}"`,
        { ...present(repository, state), default_branch: branch, updated_at: updatedAt });
    }
    return Response.json({ message: "Forbidden" }, { status: 403 });
  };
}
import { readFile } from "node:fs/promises";

