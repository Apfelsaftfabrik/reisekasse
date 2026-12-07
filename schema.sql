-- Datenbankschema (Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS records (
  group_id   TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  updated_at INTEGER NOT NULL,
  seq        INTEGER NOT NULL,
  data       TEXT    NOT NULL,
  PRIMARY KEY (group_id, id)
);
CREATE INDEX IF NOT EXISTS idx_records_seq ON records (group_id, seq);
