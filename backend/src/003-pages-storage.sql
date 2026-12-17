BEGIN IMMEDIATE;
ALTER TABLE releases ADD COLUMN workflow_run_id INTEGER;
ALTER TABLE releases ADD COLUMN workflow_run_attempt INTEGER;
ALTER TABLE releases ADD COLUMN storage_deleted_at INTEGER;
PRAGMA user_version = 3;
COMMIT;
