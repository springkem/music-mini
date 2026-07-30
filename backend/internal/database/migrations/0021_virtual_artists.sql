-- +goose Up
CREATE TABLE IF NOT EXISTS virtual_artists (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_virtual_artists_name ON virtual_artists(name COLLATE NOCASE);

-- +goose Down
DROP INDEX IF EXISTS idx_virtual_artists_name;
DROP TABLE IF EXISTS virtual_artists;
