package database

import (
	"context"
	"database/sql"
	"fmt"
)

// UpdateSongEnrichMeta updates a song's artist, album and cover_url in one shot.
// This is used by the enrichment pipeline (iTunes metadata fill-in).
// Empty values are preserved (NOT overwritten) to avoid clobbering existing tags.
func (r *SongRepository) UpdateSongEnrichMeta(ctx context.Context, id int64, artist, album, coverURL string) error {
	res, err := r.db.ExecContext(ctx, `
UPDATE songs SET
    artist    = CASE WHEN ? != '' THEN ? ELSE artist END,
    album     = CASE WHEN ? != '' THEN ? ELSE album END,
    cover_url = CASE WHEN ? != '' THEN ? ELSE cover_url END,
    updated_at = CURRENT_TIMESTAMP
WHERE id = ?`,
		artist, artist,
		album, album,
		coverURL, coverURL,
		id,
	)
	if err != nil {
		return fmt.Errorf("update song enrich meta %d: %w", id, err)
	}
	rows, _ := res.RowsAffected()
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdateSongEnrichLyrics persists plain-text lyrics fetched by the enrichment pipeline.
// The text is wrapped into the LyricPayload JSON shape used by the rest of the codebase.
func (r *SongRepository) UpdateSongEnrichLyrics(ctx context.Context, id int64, lyricText string) error {
	// Use the models.LyricPayload shape: {"lyric": "..."}.
	// We avoid importing models here to dodge a cycle; inline the JSON manually.
	payload := `{"lyric":` + jsonString(lyricText) + `}`

	res, err := r.db.ExecContext(ctx, `
UPDATE songs SET
    lyric = ?,
    lyric_source = 'scraped',
    lyric_remote_url = '',
    updated_at = CURRENT_TIMESTAMP
WHERE id = ?`,
		payload, id,
	)
	if err != nil {
		return fmt.Errorf("update song enrich lyrics %d: %w", id, err)
	}
	rows, _ := res.RowsAffected()
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

// jsonString quotes a string for embedding into a JSON value.
// It is a minimal JSON string encoder to avoid importing encoding/json here.
func jsonString(s string) string {
	if s == "" {
		return `""`
	}
	var b []byte
	b = append(b, '"')
	for _, r := range s {
		switch r {
		case '"':
			b = append(b, '\\', '"')
		case '\\':
			b = append(b, '\\', '\\')
		case '\n':
			b = append(b, '\\', 'n')
		case '\r':
			b = append(b, '\\', 'r')
		case '\t':
			b = append(b, '\\', 't')
		default:
			if r < 0x20 {
				b = append(b, '?')
			} else {
				b = append(b, string(r)...)
			}
		}
	}
	b = append(b, '"')
	return string(b)
}

// silence unused import if sql ever unused (ExecContext uses database/sql.DB)
var _ = sql.ErrNoRows