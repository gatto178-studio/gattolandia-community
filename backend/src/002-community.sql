BEGIN IMMEDIATE;
ALTER TABLE sessions ADD COLUMN purpose TEXT NOT NULL DEFAULT 'studio';
ALTER TABLE oauth_states ADD COLUMN purpose TEXT NOT NULL DEFAULT 'studio';
CREATE TABLE editor_grants (
  actor TEXT PRIMARY KEY, label TEXT NOT NULL DEFAULT '', byline TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL CHECK(active IN (0,1)), changed INTEGER NOT NULL, changed_by TEXT NOT NULL
);
CREATE TABLE editor_audit (
  actor TEXT NOT NULL, changed_by TEXT NOT NULL, changed INTEGER NOT NULL, active INTEGER NOT NULL
);
CREATE TABLE followers (
  actor TEXT PRIMARY KEY, generation TEXT NOT NULL, confirm_hash TEXT UNIQUE,
  revoke_hash TEXT UNIQUE, state TEXT NOT NULL, updated INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE announcements (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, article TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft', updated INTEGER NOT NULL
);
CREATE TABLE notice_jobs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, actor TEXT NOT NULL, generation TEXT NOT NULL,
  announcement TEXT REFERENCES announcements(id), state TEXT NOT NULL DEFAULT 'queued',
  created INTEGER NOT NULL, next INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  dest TEXT NOT NULL DEFAULT '', remote TEXT NOT NULL DEFAULT '', preview_doc TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX notice_once ON notice_jobs(announcement,actor) WHERE kind='announcement';
CREATE INDEX notice_queue ON notice_jobs(state,next);
PRAGMA user_version = 2;
COMMIT;
