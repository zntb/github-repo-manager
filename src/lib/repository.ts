export interface RepositoryLocator {
  owner: string;
  name: string;
}

export interface ForkParent {
  fullName: string;
  webUrl: string;
}

export interface RemoteRepository extends RepositoryLocator {
  nodeId: string;
  fullName: string;
  description: string | null;
  visibility: "public" | "private" | "internal";
  webUrl: string;
  archived: boolean;
  fork: boolean;
  forkParent?: ForkParent | null;
  defaultBranch: string;
  githubCreatedAt: string;
  githubUpdatedAt: string | null;
  githubPushedAt: string | null;
}

export interface DiscoveryEntry extends RemoteRepository {
  imported: boolean;
}
