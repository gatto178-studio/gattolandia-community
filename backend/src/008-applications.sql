BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS application_control (
  id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  message TEXT NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL, updated_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS application_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  message TEXT NOT NULL, changed INTEGER NOT NULL, changed_by TEXT NOT NULL
);
INSERT OR IGNORE INTO application_control VALUES(1,0,'Le candidature apriranno il 7 gennaio 2027.',1,0,'system');
PRAGMA user_version=8;
COMMIT;
