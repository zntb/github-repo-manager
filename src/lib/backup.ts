export interface BackupStatus {
  databasePath: string;
  latest?: { path: string; verifiedAt: string | null };
  lastVerified?: { path: string; verifiedAt: string };
}
