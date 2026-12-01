import "server-only";
import type { RemoteRepository, RepositoryLocator } from "../../lib/repository";
import type { CommitSnapshot } from "../../lib/sync";
import { allowedContents, evidenceLimit } from "./stack-paths";

const api = "https://api.github.com";
const apiVersion = "2026-03-10";
const redirects = new Set([301, 302, 303, 307, 308]);

export type ResourceKind = "personal" | "organization";

export interface GitHubUser {
  nodeId: string;
  login: string;
  name: string | null;
}

export interface ContentEntry {
  name: string;
  path: string;
  type: string;
  size: number;
}

export type RepositoryContents = ContentEntry[] | { text: string; size: number };

export type GitHubErrorCode = "auth" | "permission" | "unavailable" | "conflict" | "rate-limit" |
  "timeout" | "offline" | "upstream" | "invalid-response" | "empty";

const errorMessages: Record<GitHubErrorCode, string> = {
  auth: "GitHub rejected this token. Check its expiration or replace it.",
  permission: "GitHub denied access. Check repository selection, token permissions, and any required organization approval.",
  unavailable: "GitHub could not confirm access or availability. Check the owner, repository, and token scope.",
  conflict: "GitHub reported a conflict while reading the repository.",
  "rate-limit": "GitHub asked this credential to wait before making more requests.",
  timeout: "GitHub took too long to respond. Try again.",
  offline: "GitHub could not be reached. Check the connection and try again.",
  upstream: "GitHub returned an error. Try again later.",
  "invalid-response": "GitHub returned an unexpected response.",
  empty: "GitHub confirmed that the repository is empty.",
};

export class GitHubFailure extends Error {
  constructor(readonly code: GitHubErrorCode, readonly status?: number, readonly retryAt?: number) {
    super(errorMessages[code]);
  }
}

export function validOwner(value: string) {
  return /^[a-z\d](?:[a-z\d-]{0,98}[a-z\d])?$/i.test(value);
}

export function validRepository(value: string) {
  return /^(?!\.{1,2}$)[a-z\d._-]{1,100}$/i.test(value);
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new GitHubFailure("invalid-response");
  return value as Record<string, unknown>;
}

export function nonEmpty(value: unknown, length = 256): string {
  if (typeof value !== "string" || value.length === 0 || value.length > length) {
    throw new GitHubFailure("invalid-response");
  }
  return value;
}

export function optionalText(value: unknown, length: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.length > length) throw new GitHubFailure("invalid-response");
  return value;
}

export function repositoryLocator(value: string): RepositoryLocator | undefined {
  const raw = value.trim();
  let path = raw;
  if (raw.startsWith("https://")) {
    try {
      const url = new URL(raw);
      if (url.origin !== "https://github.com" || url.username || url.password || url.search || url.hash ||
        !/^https:\/\/github\.com\/[a-z\d._-]+\/[a-z\d._-]+\/?$/i.test(raw)) return undefined;
      path = url.pathname.slice(1).replace(/\/$/, "");
    } catch { return undefined; }
  }
  const parts = path.split("/");
  if (parts.length !== 2 || !validOwner(parts[0]) || !validRepository(parts[1])) return undefined;
  return { owner: parts[0], name: parts[1] };
}

export function githubDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))) throw new GitHubFailure("invalid-response");
  return new Date(value).toISOString();
}

function readRepository(data: unknown): RemoteRepository {
  const row = object(data);
  const owner = nonEmpty(object(row.owner).login, 100);
  const name = nonEmpty(row.name, 100);
  const fullName = nonEmpty(row.full_name);
  const webUrl = nonEmpty(row.html_url, 500);
  const link = repositoryLocator(webUrl);
  const created = githubDate(row.created_at);
  if (!validOwner(owner) || !validRepository(name) || !created || !webUrl.startsWith("https://") || !link ||
    `${owner}/${name}`.toLowerCase() !== fullName.toLowerCase() ||
    `${link.owner}/${link.name}`.toLowerCase() !== fullName.toLowerCase() ||
    typeof row.archived !== "boolean" || typeof row.fork !== "boolean" ||
    (row.visibility !== "public" && row.visibility !== "private" && row.visibility !== "internal")) {
    throw new GitHubFailure("invalid-response");
  }
  return {
    nodeId: nonEmpty(row.node_id), owner, name, fullName, webUrl,
    description: optionalText(row.description, 4096), visibility: row.visibility, archived: row.archived, fork: row.fork,
    defaultBranch: typeof row.default_branch === "string" && row.default_branch.length <= 1024
      ? row.default_branch : nonEmpty(row.default_branch, 1024),
    githubCreatedAt: created, githubUpdatedAt: githubDate(row.updated_at), githubPushedAt: githubDate(row.pushed_at),
  };
}

export function validSha(value: string) {
  return /^[a-f\d]{40}$/i.test(value);
}

function readCommit(value: unknown, repository: RemoteRepository): CommitSnapshot {
  const row = object(value);
  const sha = nonEmpty(row.sha, 40);
  const link = nonEmpty(row.html_url, 500);
  if (!validSha(sha) || link.toLowerCase() !== `https://github.com/${repository.fullName}/commit/${sha}`.toLowerCase()) {
    throw new GitHubFailure("invalid-response");
  }
  const commit = object(row.commit);
  const message = optionalText(commit.message, 65_536) ?? "";
  const timestamp = commit.committer === null || commit.committer === undefined ? null : githubDate(object(commit.committer).date);
  return { sha: sha.toLowerCase(), subject: message.split(/\r?\n/, 1)[0].trim().slice(0, 250), date: timestamp, url: link };
}

function readUser(data: unknown): GitHubUser {
  const { node_id, login, name } = object(data);
  const user = { nodeId: nonEmpty(node_id), login: nonEmpty(login), name: optionalText(name, 256) };
  if (!validOwner(user.login)) throw new GitHubFailure("invalid-response");
  return user;
}

function retryAt(headers: Headers): number | undefined {
  const now = Date.now();
  const after = headers.get("retry-after");
  const reset = Number(headers.get("x-ratelimit-reset")) * 1000;
  const next = after?.match(/^\d+$/) ? now + Number(after) * 1000 : Date.parse(after ?? "");
  const retry = Math.max(reset || 0, Number.isFinite(next) ? next : 0);
  return retry > now && Number.isFinite(retry) ? retry : undefined;
}

function failure(response: Response) {
  const status = response.status;
  if (status === 429 || (status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" ||
    response.headers.has("retry-after")))) return new GitHubFailure("rate-limit", status, retryAt(response.headers));
  if (status === 401) return new GitHubFailure("auth", status);
  if (status === 403) return new GitHubFailure("permission", status);
  if (status === 404) return new GitHubFailure("unavailable", status);
  if (status === 409) return new GitHubFailure("conflict", status);
  return new GitHubFailure("upstream", status);
}

async function responseJson(response: Response): Promise<unknown> {
  if (!response.body) throw new GitHubFailure("invalid-response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > 2 * 1024 * 1024) {
        await reader.cancel();
        throw new GitHubFailure("invalid-response");
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } catch (error) {
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) throw error;
    throw new GitHubFailure("invalid-response");
  } finally {
    reader.releaseLock();
  }
}

type Allowed = (target: URL) => boolean;

export class GitHubClient {
  constructor(private readonly request: typeof fetch = (input, init) => fetch(input, init),
    private readonly timeout = 8_000) {}

  async user(token: string): Promise<GitHubUser> {
    const url = new URL("/user", api);
    const result = await this.get(token, url, (target) => target.pathname === "/user" && !target.search);
    return readUser(result.data);
  }

  async checkDiscovery(token: string, kind: ResourceKind, owner: string) {
    const result = await this.list(token, kind, owner, 1, 1);
    return { observed: result.repositories.length };
  }

  async list(token: string, kind: ResourceKind, owner: string, page: number, perPage = 30) {
    const pathname = kind === "personal" ? "/user/repos" : `/orgs/${owner}/repos`;
    if (!validOwner(owner)) throw new GitHubFailure("invalid-response");
    const url = new URL(pathname, api);
    url.searchParams.set("per_page", String(perPage));
    url.searchParams.set("page", String(page));
    const allowed = (target: URL) => (target.pathname === pathname ||
      (kind === "organization" && /^\/organizations\/\d+\/repos$/.test(target.pathname))) &&
      [...target.searchParams.keys()].every((key) => key === "page" || key === "per_page") &&
      target.searchParams.get("per_page") === String(perPage);
    const result = await this.get(token, url, allowed);
    if (!Array.isArray(result.data) || result.data.length > perPage) throw new GitHubFailure("invalid-response");
    let next: number | null = null;
    for (const match of result.headers.get("link")?.matchAll(/<([^>]+)>\s*;\s*rel="([^"]+)"/g) ?? []) {
      if (match[2] !== "next") continue;
      let linked: URL;
      try { linked = new URL(match[1], url); } catch { throw new GitHubFailure("invalid-response"); }
      const linkedPage = Number(linked.searchParams.get("page"));
      if (!this.allowed(linked, allowed) || !Number.isSafeInteger(linkedPage) || linkedPage <= page || next !== null) {
        throw new GitHubFailure("invalid-response");
      }
      next = linkedPage;
    }
    return { repositories: result.data.map(readRepository), next };
  }

  async repository(token: string, locator: RepositoryLocator) {
    const { owner, name } = locator;
    if (!validOwner(owner) || !validRepository(name)) throw new GitHubFailure("invalid-response");
    const path = `/repos/${owner}/${name}`;
    const permitted = (target: URL) => !target.search && (target.pathname === path ||
      /^\/repositories\/\d+$/.test(target.pathname) ||
      /^\/repos\/[a-z\d-]+\/[a-z\d._-]+$/i.test(target.pathname));
    const result = await this.get(token, new URL(path, api), permitted);
    return readRepository(result.data);
  }

  async latestCommit(token: string, repository: RemoteRepository): Promise<CommitSnapshot | null> {
    if (!validOwner(repository.owner) || !validRepository(repository.name)) throw new GitHubFailure("invalid-response");
    const url = new URL(`/repos/${repository.owner}/${repository.name}/commits`, api);
    if (repository.defaultBranch) url.searchParams.set("sha", repository.defaultBranch);
    url.searchParams.set("per_page", "1");
    try {
      const { data } = await this.get(token, url, (target) => target.href === url.href);
      if (!Array.isArray(data) || data.length > 1) throw new GitHubFailure("invalid-response");
      return data.length ? readCommit(data[0], repository) : null;
    } catch (error) {
      if (error instanceof GitHubFailure && error.code === "empty") return null;
      throw error;
    }
  }

  async contents(token: string, repository: RepositoryLocator, sha: string, path: string): Promise<RepositoryContents> {
    if (!validOwner(repository.owner) || !validRepository(repository.name) || !validSha(sha) || !allowedContents(path)) {
      throw new GitHubFailure("invalid-response");
    }
    const url = new URL(`/repos/${repository.owner}/${repository.name}/contents${path ? `/${path}` : ""}`, api);
    url.searchParams.set("ref", sha);
    const { data } = await this.get(token, url, (target) => target.href === url.href);
    function size(value: unknown) {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new GitHubFailure("invalid-response");
      return value;
    }
    if (Array.isArray(data)) {
      if (data.length > 1000) throw new GitHubFailure("invalid-response");
      return data.map(value => {
        const row = object(value);
        const name = nonEmpty(row.name, 255);
        if (row.path !== (path ? `${path}/${name}` : name) || name.includes("/")) throw new GitHubFailure("invalid-response");
        return { name, path: row.path, type: nonEmpty(row.type, 50), size: size(row.size) };
      });
    }
    const row = object(data);
    const bytes = size(row.size);
    const content = optionalText(row.content, 80_000)?.replace(/[\r\n]/g, "") ?? "";
    if (row.type !== "file" || row.path !== path || row.encoding !== "base64" ||
      typeof row.content !== "string" || bytes > evidenceLimit || !/^[a-z\d+/]*={0,2}$/i.test(content)) {
      throw new GitHubFailure("invalid-response");
    }
    const buffer = Buffer.from(content, "base64");
    if (buffer.length !== bytes || buffer.toString("base64") !== content) throw new GitHubFailure("invalid-response");
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buffer), size: bytes };
  }

  async languages(token: string, repository: RepositoryLocator) {
    if (!validOwner(repository.owner) || !validRepository(repository.name)) throw new GitHubFailure("invalid-response");
    const url = new URL(`/repos/${repository.owner}/${repository.name}/languages`, api);
    const { data } = await this.get(token, url, (target) => target.href === url.href);
    const languages = Object.entries(object(data));
    if (languages.length > 100 || languages.some(([, count]) =>
      typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)) throw new GitHubFailure("invalid-response");
    return languages.filter(([, count]) => count !== 0).map(([name]) => name);
  }

  private allowed(url: URL, allowed: Allowed) {
    return url.origin === api && !url.username && !url.password && !url.hash && allowed(url);
  }

  private async get(token: string, original: URL, allowed: Allowed) {
    const signal = AbortSignal.timeout(this.timeout);
    let url = original;
    try {
      for (let followed = 0; followed <= 3; followed++) {
        if (!this.allowed(url, allowed)) {
          throw new GitHubFailure("invalid-response");
        }
        const response = await this.request(url, {
          method: "GET",
          redirect: "manual",
          cache: "no-store",
          signal,
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${token}`,
            "X-GitHub-Api-Version": apiVersion,
          },
        });
        if (redirects.has(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location) break;
          try { url = new URL(location, url); } catch { break; }
          continue;
        }
        if (!response.ok) {
          if (response.status === 409) {
            const body = await responseJson(response).catch(() => undefined);
            if (body && typeof body === "object" && "message" in body &&
              typeof body.message === "string" && /^git repository is empty\.?$/i.test(body.message.trim())) {
              throw new GitHubFailure("empty", 409);
            }
          } else await response.body?.cancel();
          throw failure(response);
        }
        return { data: await responseJson(response), headers: response.headers };
      }
    } catch (error) {
      if (error instanceof GitHubFailure) throw error;
      throw new GitHubFailure(signal.aborted ? "timeout" : "offline");
    }
    throw new GitHubFailure("invalid-response");
  }
}

export const github = new GitHubClient();
