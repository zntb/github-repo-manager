export interface SyncAccount {
  id: string;
  login: string;
  credentialCount: number;
  repositoryIds: string[];
  version: string;
}

export function syncSelection(accounts: SyncAccount[], selected?: string[]) {
  const ids = selected && new Set(selected);
  const included = ids ? accounts.filter(account => ids.has(account.id)) : accounts;
  return {
    accounts: included,
    credentials: included.reduce((sum, account) => sum + account.credentialCount, 0),
    repositories: new Set(included.flatMap(account => account.repositoryIds)).size,
    missing: selected !== undefined && selected.length !== included.length,
  };
}
