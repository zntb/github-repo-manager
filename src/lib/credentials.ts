import type { GitHubErrorCode } from "./sync";

export type AccessCheck =
  | { status: "failed"; code: GitHubErrorCode; repository?: string }
  | { status: "no-sample" }
  | { status: "empty" | "no-file"; repository: string }
  | { status: "read"; repository: string; file: string };

export interface Connection {
  id: string;
  label: string;
  login: string;
  ownerKind: "personal" | "organization";
  resourceOwner: string;
  validation: string;
  validatedAt: string;
  accessCheck: AccessCheck | null;
  rateLimitedUntil: number | null;
}

export interface DisconnectPreview {
  localOnly: number;
  shared: number;
  version: string;
}
