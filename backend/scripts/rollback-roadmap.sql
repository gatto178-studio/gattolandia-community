-- Run offline. Refuse to discard release history after a roadmap publication.
BEGIN IMMEDIATE;
CREATE TEMP TABLE guard (n INTEGER CHECK(n=0));
INSERT INTO guard SELECT count(*) FROM releases WHERE kind='roadmap';
DROP TABLE guard;
ALTER TABLE releases DROP COLUMN roadmap;
-- Retain the compatible extra table so reapplying 007 restores the draft.
PRAGMA user_version=6;
COMMIT;
