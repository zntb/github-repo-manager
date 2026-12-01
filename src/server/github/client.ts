import "server-only";

const api = "https://api.github.com";
const apiVersion = "2026-03-10";
const redirects = new Set([301, 302, 303, 307, 308]);

export type ResourceKind = "personal" | "organization";

export interface GitHubUser {
  nodeId: string;
  login: string;
  name: string | null;
}

export type GitHubErrorCode = "auth" | "permission" | "unavailable" | "conflict" | "rate-limit" |
  "timeout" | "offline" | "upstream" | "invalid-response";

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
    return { observed: (result.data as unknown[]).length };
  }

  async list(token: string, kind: ResourceKind, owner: string, page: number, perPage = 30) {
    const pathname = kind === "personal" ? "/user/repos" : `/orgs/${owner}/repos`;
    if (!validOwner(owner)) throw new GitHubFailure("invalid-response");
    const url = new URL(pathname, api);
    url.searchParams.set("per_page", String(perPage));
    url.searchParams.set("page", String(page));
    const allowed = (target: URL) => target.pathname === pathname &&
      [...target.searchParams.keys()].every((key) => key === "page" || key === "per_page");
    const result = await this.get(token, url, allowed);
    if (!Array.isArray(result.data) || result.data.length > perPage) throw new GitHubFailure("invalid-response");
    for (const repository of result.data) nonEmpty(object(repository).node_id);
    return { ...result, data: result.data as unknown[] };
  }

  private async get(token: string, original: URL, allowed: Allowed) {
    const signal = AbortSignal.timeout(this.timeout);
    let url = original;
    try {
      for (let followed = 0; followed <= 3; followed++) {
        if (url.origin !== api || url.username || url.password || url.hash || !allowed(url)) {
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
          await response.body?.cancel();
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
