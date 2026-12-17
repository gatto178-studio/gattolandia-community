BEGIN IMMEDIATE;
CREATE TABLE gallery_draft (
  id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, doc TEXT NOT NULL
);
INSERT INTO gallery_draft VALUES(1,1,'[]');
ALTER TABLE releases RENAME TO releases_v3;
CREATE TABLE releases (
  id TEXT PRIMARY KEY, article TEXT REFERENCES drafts(id), version INTEGER NOT NULL,
  status TEXT NOT NULL, phase TEXT NOT NULL, catalog TEXT NOT NULL, digest TEXT NOT NULL,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, next INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0,
  workflow_run_id INTEGER, workflow_run_attempt INTEGER, storage_deleted_at INTEGER,
  kind TEXT NOT NULL CHECK(kind IN ('article','gallery')), gallery TEXT NOT NULL DEFAULT '[]',
  CHECK((kind='article' AND article IS NOT NULL) OR (kind='gallery' AND article IS NULL))
);
INSERT INTO releases SELECT *, 'article', '[]' FROM releases_v3;
DROP TABLE releases_v3;
CREATE UNIQUE INDEX one_release ON releases(status) WHERE status = 'pending';
CREATE INDEX release_by_article ON releases(article, created DESC);
PRAGMA user_version = 4;
COMMIT;
