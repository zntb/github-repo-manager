export interface ManagedBackup {
  id: string;
  path: string;
  createdAt: string;
  verifiedAt: string | null;
  availability: "available" | "missing" | "unavailable";
  size: number | null;
}

export interface BackupStatus {
  databasePath: string;
  backups: ManagedBackup[];
}

export const restoreSteps = {
  copy: "Copy and verify the backup",
  migrations: "Apply catalogue migrations",
  integrity: "Check SQLite integrity",
  foreignKeys: "Check foreign keys",
  counts: "Compare record counts",
};

export interface RestoreReport {
  failed?: keyof typeof restoreSteps;
  counts: { label: string; before: number; after: number }[];
  vault?: "absent" | "unchecked" | "unlocked" | "failed";
}
