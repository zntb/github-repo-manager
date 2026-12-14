import "server-only";
import { createHash } from "node:crypto";
import type { RepositoryLocator } from "../../lib/repository";
import {
  normalizeTag, rankTags, stackTags, tagAliases, type Detection, type StackEvidence, type StackTag,
} from "../../lib/stack";
import { GitHubFailure, type ContentEntry, type GitHubClient, type Token } from "./client";
import { allowedFile, evidenceLimit, manifestNames, manifestRules, markerTags, safeDirectory, workspaceRoots } from "./stack-paths";

/**
 * Bump this in the same change as any detection rule: marker files, manifest
 * dependencies, workspace roots, a scan limit, tag order, or a tag alias.
 * A saved scan is reused only when its version matches, so an old result does
 * not hide a new rule. Then update the version and the fingerprint in
 * `tests/detector-version.test.ts`.
 */
export const detectorVersion = 1;
const maxRequests = 22;
const maxFiles = 18;
const maxBytes = 256 * 1024;
const maxChildProjects = 3;

/** Every input of a detection result. The fingerprint test guards it. */
export function detectionRules() {
  return {
    version: detectorVersion,
    limits: { requests: maxRequests, files: maxFiles, bytes: maxBytes, childProjects: maxChildProjects, fileBytes: evidenceLimit },
    manifests: manifestNames,
    manifestRules,
    markers: markerTags,
    workspaces: workspaceRoots,
    tags: stackTags,
    aliases: tagAliases,
  };
}

export function rulesFingerprint() {
  return createHash("sha256").update(JSON.stringify(detectionRules())).digest("hex");
}

type EvidenceClient = Pick<GitHubClient, "contents" | "languages">;

export function emptyDetection(checkedAt: string): Detection {
  return { primary: "Unclassified", tags: [], evidence: [], sourceSha: null, version: detectorVersion, status: "empty", checkedAt };
}

export function reusableDetection(previous: Detection | undefined, sourceSha: string) {
  return previous?.status === "complete" && previous.sourceSha === sourceSha && previous.version === detectorVersion;
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid manifest data");
  return value as Record<string, unknown>;
}

function manifestEvidence(entry: ContentEntry, content: string, hasTsConfig: boolean): StackEvidence[] {
  const parsed = asObject(JSON.parse(content));
  const result: StackEvidence[] = [];
  function add(tag: StackTag, signal: string) { result.push({ path: entry.path, tag, signal }); }
  if (entry.name === "package.json") {
    const fields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
    const dependencies = new Set(fields.flatMap(field => parsed[field] === undefined ? [] : Object.keys(asObject(parsed[field]))));
    for (const [name, tag] of Object.entries(manifestRules.package)) {
      if (dependencies.has(name)) add(tag, `Dependency ${name}`);
    }
    if (!dependencies.has("typescript") && !hasTsConfig) add("JavaScript", "JavaScript package manifest");
  } else {
    add("PHP", "PHP package manifest");
    const required = parsed.require === undefined ? {} : asObject(parsed.require);
    for (const [name, tag] of Object.entries(manifestRules.composer)) {
      if (Object.hasOwn(required, name)) add(tag, `Dependency ${name}`);
    }
  }
  return result;
}

export async function scanStack(client: EvidenceClient, token: Token, repository: RepositoryLocator, sourceSha: string) {
  const evidence: StackEvidence[] = [];
  let requests = 0;
  let files = 0;
  let bytes = 0;
  let partialReason: string | undefined;
  let stopped: GitHubFailure | undefined;

  async function fetchContents(path: string) {
    if (stopped) return undefined;
    if (requests >= maxRequests) {
      partialReason ??= `The scan reached its limit of ${maxRequests} contents requests.`;
      return undefined;
    }
    requests++;
    try { return await client.contents(token, repository, sourceSha, path); }
    catch (error) {
      partialReason ??= `Could not read ${path || "the repository root"}.`;
      if (GitHubFailure.is(error) && ["auth", "permission", "rate-limit", "offline"].includes(error.code)) stopped = error;
      return undefined;
    }
  }

  async function directory(path: string) {
    const entries = await fetchContents(path);
    if (!Array.isArray(entries)) {
      partialReason ??= `Expected a directory listing for ${path || "the repository root"}.`;
      return [];
    }
    if (entries.length >= 1000) partialReason ??= `The directory listing for ${path || "the repository root"} reached 1,000 entries.`;
    return [...entries].sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
  }

  async function filesIn(entries: ContentEntry[]) {
    const candidates = entries.filter(entry => allowedFile(entry.name));
    const tsConfig = candidates.some(entry => entry.name === "tsconfig.json" && entry.type === "file" && entry.size <= evidenceLimit);
    for (const entry of candidates) {
      if (++files > maxFiles) {
        partialReason ??= `The scan reached its limit of ${maxFiles} evidence files.`;
        continue;
      }
      if (entry.type !== "file" || entry.size > evidenceLimit) {
        partialReason ??= entry.type !== "file" ? `${entry.path} is not a regular file.` :
          `${entry.path} exceeds the ${evidenceLimit / 1024} KiB per-file scan limit.`;
        continue;
      }
      if (bytes + entry.size > maxBytes) {
        partialReason ??= `The scan reached its total evidence limit of ${maxBytes / 1024} KiB.`;
        continue;
      }
      bytes += entry.size;
      if (Object.hasOwn(markerTags, entry.name)) {
        evidence.push({ path: entry.path, tag: markerTags[entry.name], signal: "Marker file" });
        continue;
      }
      const payload = await fetchContents(entry.path);
      if (!payload || Array.isArray(payload) || payload.size !== entry.size) {
        partialReason ??= `GitHub returned unexpected contents for ${entry.path}.`;
        continue;
      }
      try { evidence.push(...manifestEvidence(entry, payload.text, tsConfig)); }
      catch { partialReason ??= `${entry.path} could not be parsed as a dependency manifest.`; }
    }
  }

  const root = await directory("");
  await filesIn(root);
  for (const scope of workspaceRoots) {
    if (!root.some(entry => entry.name === scope && entry.type === "dir")) continue;
    const children = (await directory(scope)).filter(entry => entry.type === "dir");
    const eligible = children.filter(entry => safeDirectory(entry.name));
    if (eligible.length !== children.length) partialReason ??= `Some directories under ${scope}/ have names the scanner cannot read.`;
    for (const child of eligible.slice(0, maxChildProjects)) await filesIn(await directory(child.path));
  }
  if (!evidence.length && !stopped && requests < maxRequests) {
    try {
      const languages = await client.languages(token, repository);
      for (const tag of rankTags(languages.map(normalizeTag).filter((tag): tag is StackTag => Boolean(tag)))) {
        evidence.push({ path: "GitHub languages", tag, signal: "Lower-confidence language inventory" });
      }
    } catch (error) {
      partialReason ??= "Could not read the repository's language list from GitHub.";
      if (GitHubFailure.is(error)) stopped = error;
    }
  }
  const tags = rankTags(evidence.map(entry => entry.tag));
  const detection: Detection = {
    primary: tags[0] ?? "Unclassified", tags, evidence,
    sourceSha, version: detectorVersion, status: partialReason ? "partial" : "complete", checkedAt: new Date().toISOString(),
  };
  return { detection, failure: stopped, partialReason: stopped?.message ?? partialReason };
}
