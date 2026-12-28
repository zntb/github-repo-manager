ALTER TABLE bulk_sync_run ADD COLUMN started_at TEXT;
--> statement-breakpoint
ALTER TABLE bulk_sync_run ADD COLUMN logins TEXT;
--> statement-breakpoint
ALTER TABLE bulk_sync_result ADD COLUMN unchanged INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE bulk_sync_result SET unchanged = 1
WHERE status = 'complete' AND message = 'No changes since the last sync.';
