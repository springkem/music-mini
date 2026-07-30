-- +goose Up
CREATE TABLE IF NOT EXISTS artist_covers (
    artist_name TEXT PRIMARY KEY,
    source      TEXT NOT NULL CHECK(source IN ('pick', 'upload', 'url')),
    song_id     INTEGER,
    cover_path  TEXT,
    cover_url   TEXT,
    updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_artist_covers_song_id ON artist_covers(song_id);

-- +goose Down
DROP INDEX IF EXISTS idx_artist_covers_song_id;
DROP TABLE IF EXISTS artist_covers;