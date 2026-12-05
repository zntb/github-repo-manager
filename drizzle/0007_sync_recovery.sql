ALTER TABLE repository_sync ADD COLUMN failure_code TEXT;
--> statement-breakpoint
ALTER TABLE repository_sync ADD COLUMN retry_at INTEGER;
--> statement-breakpoint
ALTER TABLE bulk_sync_result ADD COLUMN failure_code TEXT;
--> statement-breakpoint
ALTER TABLE bulk_sync_result ADD COLUMN retry_at INTEGER;
--> statement-breakpoint
-- Historical rows use the original messages to recover codes that were never stored.
UPDATE repository_sync SET failure_code = CASE
  WHEN message = 'Review needed. GitHub could not confirm access or availability with any linked credential.' THEN 'access-review'
  WHEN message IN ('GitHub rejected this token. Check its expiration or replace it.',
    'Stack scan was partial. GitHub rejected this token. Check its expiration or replace it.') THEN 'auth'
  WHEN message IN ('GitHub denied access. Check repository selection, token permissions, and any required organization approval.',
    'Stack scan was partial. GitHub denied access. Check repository selection, token permissions, and any required organization approval.') THEN 'permission'
  WHEN message IN ('GitHub asked this credential to wait before making more requests.',
    'Stack scan was partial. GitHub asked this credential to wait before making more requests.') THEN 'rate-limit'
  WHEN status = 'partial' AND message LIKE 'Stack scan was partial.%' THEN 'scan-partial'
END WHERE status <> 'complete';
--> statement-breakpoint
UPDATE bulk_sync_result SET failure_code = CASE
  WHEN status = 'deferred' AND message = 'Unlock the vault and try again.' THEN 'vault-locked'
  ELSE (SELECT failure_code FROM repository_sync
    WHERE repository_sync.repository_id = bulk_sync_result.repository_id
      AND repository_sync.attempted_at = bulk_sync_result.attempted_at)
END WHERE status <> 'complete';
