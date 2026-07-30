package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

type ArtistCoverSource string

const (
	ArtistCoverSourcePick   ArtistCoverSource = "pick"
	ArtistCoverSourceUpload ArtistCoverSource = "upload"
	ArtistCoverSourceURL    ArtistCoverSource = "url"
)

type ArtistCover struct {
	ArtistName string
	Source     ArtistCoverSource
	SongID     sql.NullInt64
	CoverPath  sql.NullString
	CoverURL   sql.NullString
	UpdatedAt  int64
}

type ArtistCoverRepository struct {
	db *sql.DB
}

func NewArtistCoverRepository(db *sql.DB) *ArtistCoverRepository {
	return &ArtistCoverRepository{db: db}
}

func (r *ArtistCoverRepository) Get(ctx context.Context, artistName string) (*ArtistCover, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT artist_name, source, song_id, cover_path, cover_url, updated_at
		FROM artist_covers
		WHERE artist_name = ?
	`, artistName)

	var c ArtistCover
	var source string
	err := row.Scan(&c.ArtistName, &source, &c.SongID, &c.CoverPath, &c.CoverURL, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get artist cover: %w", err)
	}
	c.Source = ArtistCoverSource(source)
	return &c, nil
}

func (r *ArtistCoverRepository) Upsert(ctx context.Context, c *ArtistCover) error {
	if c.UpdatedAt == 0 {
		c.UpdatedAt = time.Now().Unix()
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO artist_covers (artist_name, source, song_id, cover_path, cover_url, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(artist_name) DO UPDATE SET
			source = excluded.source,
			song_id = excluded.song_id,
			cover_path = excluded.cover_path,
			cover_url = excluded.cover_url,
			updated_at = excluded.updated_at
	`, c.ArtistName, string(c.Source), c.SongID, c.CoverPath, c.CoverURL, c.UpdatedAt)
	if err != nil {
		return fmt.Errorf("upsert artist cover: %w", err)
	}
	return nil
}

func (r *ArtistCoverRepository) Delete(ctx context.Context, artistName string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM artist_covers WHERE artist_name = ?`, artistName)
	if err != nil {
		return fmt.Errorf("delete artist cover: %w", err)
	}
	return nil
}

func (r *ArtistCoverRepository) DeleteBySongID(ctx context.Context, songID int64) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM artist_covers WHERE song_id = ?`, songID)
	if err != nil {
		return fmt.Errorf("delete artist cover by song: %w", err)
	}
	return nil
}
