CREATE TABLE managed_backup (
  path TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL,
  verified_at TEXT
);
--> statement-breakpoint
INSERT INTO managed_backup (path, created_at, verified_at)
SELECT path, COALESCE(verified_at, ''), verified_at FROM latest_backup;
--> statement-breakpoint
DROP TABLE latest_backup;
