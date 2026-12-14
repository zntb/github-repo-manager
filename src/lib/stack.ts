export const stackTags = ["Next.js", "Laravel", "React", "Solidity", "Rust", "Go", "Python", "TypeScript", "JavaScript", "PHP"] as const;
export type StackTag = typeof stackTags[number];
export type PrimaryStack = StackTag | "Unclassified";

/** Extra names GitHub can report, mapped to a stack tag. */
export const tagAliases: Record<string, StackTag> = { ts: "TypeScript", js: "JavaScript", golang: "Go" };

export interface StackEvidence {
  tag: StackTag;
  path: string;
  signal: string;
}

export interface Detection {
  primary: PrimaryStack;
  tags: StackTag[];
  evidence: StackEvidence[];
  sourceSha: string | null;
  version: number;
  status: "complete" | "partial" | "empty";
  checkedAt: string;
}

export interface Overrides {
  primary: PrimaryStack | null;
  additions: StackTag[];
  suppressions: StackTag[];
}

const stackKey = (name: string) => name.toLowerCase().replace(/[\s._-]/g, "");
const tagsByKey = new Map<string, StackTag>(stackTags.map(tag => [stackKey(tag), tag]));
for (const [alias, tag] of Object.entries(tagAliases)) tagsByKey.set(alias, tag);

export function normalizeTag(name: string) {
  return tagsByKey.get(stackKey(name));
}

export function rankTags(tags: Iterable<StackTag>): StackTag[] {
  const set = new Set(tags);
  return stackTags.filter(tag => set.has(tag));
}

export function effectiveStack(detected?: Detection, manual?: Overrides) {
  const primary = manual?.primary ?? detected?.primary ?? "Unclassified";
  const tags = new Set([...(detected?.tags ?? []), ...(manual?.additions ?? [])]);
  for (const tag of manual?.suppressions ?? []) tags.delete(tag);
  if (primary !== "Unclassified") tags.add(primary);
  return { primary, tags: rankTags(tags) };
}
