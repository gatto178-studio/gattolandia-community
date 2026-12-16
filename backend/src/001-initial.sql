BEGIN IMMEDIATE;
CREATE TABLE sessions (token TEXT PRIMARY KEY, actor TEXT NOT NULL, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE oauth_states (state TEXT PRIMARY KEY, binding TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE rates (id TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE drafts (
  id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, doc TEXT NOT NULL,
  updated INTEGER NOT NULL
);
CREATE TABLE versions (
  id TEXT NOT NULL REFERENCES drafts(id), version INTEGER NOT NULL, doc TEXT NOT NULL,
  actor TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (id, version)
);
CREATE TABLE media (
  id TEXT PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL,
  actor TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE submissions (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, digest TEXT NOT NULL,
  idem TEXT NOT NULL UNIQUE, created INTEGER NOT NULL
);
CREATE INDEX recent_submissions ON submissions(kind, digest, created DESC);
CREATE TABLE deliveries (
  submission TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  target TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued', dest TEXT DEFAULT '',
  remote TEXT DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, note TEXT DEFAULT '',
  next INTEGER NOT NULL, PRIMARY KEY (submission, target)
);
CREATE INDEX queue ON deliveries(state, next);
CREATE TABLE releases (
  id TEXT PRIMARY KEY, article TEXT NOT NULL REFERENCES drafts(id), version INTEGER NOT NULL,
  status TEXT NOT NULL, phase TEXT NOT NULL, catalog TEXT NOT NULL, digest TEXT NOT NULL,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, next INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX one_release ON releases(status) WHERE status = 'pending';
CREATE INDEX release_by_article ON releases(article, created DESC);
CREATE TABLE simulated (
  key TEXT PRIMARY KEY, result TEXT NOT NULL
);
PRAGMA user_version = 1;
COMMIT;
