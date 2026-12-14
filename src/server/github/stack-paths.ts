import "server-only";
import type { StackTag } from "../../lib/stack";

export const manifestNames = ["package.json", "composer.json"] as const;
export const markerTags: Record<string, StackTag> = {
  "tsconfig.json": "TypeScript",
  "pyproject.toml": "Python",
  "requirements.txt": "Python",
  "Cargo.toml": "Rust",
  "go.mod": "Go",
  "foundry.toml": "Solidity",
};

export const manifestRules = {
  package: { next: "Next.js", react: "React", typescript: "TypeScript" } as Record<string, StackTag>,
  composer: { "laravel/framework": "Laravel" } as Record<string, StackTag>,
};

export const workspaceRoots = ["apps", "packages"] as const;
export const evidenceLimit = 48 * 1024;
export const safeDirectory = (value: string) => /^(?!\.{1,2}$)[a-z\d._-]{1,100}$/i.test(value);
export const allowedFile = (name: string) => (manifestNames as readonly string[]).includes(name) || Object.hasOwn(markerTags, name);

export function allowedContents(path: string) {
  if (!path) return true;
  const [root, child, file, ...extra] = path.split("/");
  if (child === undefined) return allowedFile(root) || (workspaceRoots as readonly string[]).includes(root);
  return (workspaceRoots as readonly string[]).includes(root) && safeDirectory(child) &&
    (file === undefined || allowedFile(file)) && extra.length === 0;
}
