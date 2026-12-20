BEGIN IMMEDIATE;
CREATE TABLE diary_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  archived INTEGER NOT NULL CHECK(archived IN (0,1)),
  version INTEGER NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
INSERT INTO diary_categories(id,name,name_key,archived,version,created,updated) VALUES
  ('mondo','Mondo','mondo',0,1,0,0),
  ('sviluppo','Sviluppo','sviluppo',0,1,0,0),
  ('test','Test','test',0,1,0,0),
  ('annunci','Annunci','annunci',0,1,0,0);
PRAGMA user_version = 5;
COMMIT;
