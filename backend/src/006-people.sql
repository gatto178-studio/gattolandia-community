BEGIN IMMEDIATE;
DROP INDEX IF EXISTS one_release;
DROP INDEX IF EXISTS release_by_article;
ALTER TABLE releases RENAME TO releases_before_people;
CREATE TABLE releases (
  id TEXT PRIMARY KEY, article TEXT REFERENCES drafts(id), version INTEGER NOT NULL,
  status TEXT NOT NULL, phase TEXT NOT NULL, catalog TEXT NOT NULL, digest TEXT NOT NULL,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, next INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0,
  workflow_run_id INTEGER, workflow_run_attempt INTEGER, storage_deleted_at INTEGER,
  kind TEXT NOT NULL CHECK(kind IN ('article','gallery','people')), gallery TEXT NOT NULL DEFAULT '[]', people TEXT,
  CHECK((kind='article' AND article IS NOT NULL) OR (kind IN ('gallery','people') AND article IS NULL))
);
INSERT INTO releases
  (id,article,version,status,phase,catalog,digest,created,updated,next,note,attempts,workflow_run_id,workflow_run_attempt,storage_deleted_at,kind,gallery,people)
SELECT id,article,version,status,phase,catalog,digest,created,updated,next,note,attempts,workflow_run_id,workflow_run_attempt,storage_deleted_at,kind,gallery,NULL
FROM releases_before_people;
DROP TABLE releases_before_people;
CREATE UNIQUE INDEX one_release ON releases(status) WHERE status = 'pending';
CREATE INDEX release_by_article ON releases(article, created DESC);
CREATE TABLE people_draft (
  id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, doc TEXT NOT NULL, updated INTEGER NOT NULL
);
PRAGMA user_version = 6;
COMMIT;
