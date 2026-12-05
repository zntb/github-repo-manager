CREATE TABLE latest_backup (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  path TEXT NOT NULL,
  verified_at TEXT
);
