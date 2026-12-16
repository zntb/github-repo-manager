CREATE TABLE bulk_sync_run_backup AS SELECT * FROM bulk_sync_run;
--> statement-breakpoint
CREATE TABLE bulk_sync_item_backup AS SELECT * FROM bulk_sync_item;
--> statement-breakpoint
DROP TABLE bulk_sync_item;
--> statement-breakpoint
DROP TABLE bulk_sync_run;
--> statement-breakpoint
CREATE TABLE bulk_sync_run (
  id TEXT PRIMARY KEY NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('linked', 'connections', 'connections-full', 'selected', 'visible')),
  status TEXT NOT NULL CHECK (status IN ('running', 'paused', 'completed', 'cancelled')),
  phase TEXT NOT NULL CHECK (phase IN ('discovery', 'repositories')),
  runner_pid INTEGER,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  pause_reason TEXT
);
--> statement-breakpoint
INSERT INTO bulk_sync_run SELECT * FROM bulk_sync_run_backup;
--> statement-breakpoint
CREATE UNIQUE INDEX bulk_single_run ON bulk_sync_run ((1));
--> statement-breakpoint
CREATE TABLE bulk_sync_item (
  run_id TEXT NOT NULL REFERENCES bulk_sync_run(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('connection', 'repository')),
  target_id TEXT NOT NULL,
  label TEXT NOT NULL,
  position INTEGER NOT NULL,
  result TEXT,
  PRIMARY KEY (run_id, kind, target_id)
);
--> statement-breakpoint
INSERT INTO bulk_sync_item SELECT * FROM bulk_sync_item_backup;
--> statement-breakpoint
DROP TABLE bulk_sync_run_backup;
--> statement-breakpoint
DROP TABLE bulk_sync_item_backup;
--> statement-breakpoint
CREATE INDEX bulk_pending_item ON bulk_sync_item (run_id, kind, position) WHERE result IS NULL;
