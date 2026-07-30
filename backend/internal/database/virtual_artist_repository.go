package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"songloft/internal/models"
)

// ErrVirtualArtistNotFound is returned when no virtual artist matches the query.
var ErrVirtualArtistNotFound = errors.New("virtual artist not found")

// VirtualArtistRepository handles persistence for user-created virtual artists.
type VirtualArtistRepository struct {
	db *sql.DB
}

// NewVirtualArtistRepository constructs a repository backed by the given DB.
func NewVirtualArtistRepository(db *sql.DB) *VirtualArtistRepository {
	return &VirtualArtistRepository{db: db}
}

const virtualArtistCols = "id, name, created_at"

// parseCreatedAt converts SQLite datetime text to time.Time. SQLite returns
// either "YYYY-MM-DD HH:MM:SS" or RFC3339 depending on column type. Empty
// strings stay as zero time.
func parseCreatedAt(s string) time.Time {
	if s == "" {
		return time.Time{}
	}
	// Try the common SQLite default format first.
	if t, err := time.Parse("2006-01-02 15:04:05", s); err == nil {
		return t
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t
	}
	return time.Time{}
}

func scanVirtualArtist(scan func(dest ...any) error) (*models.VirtualArtist, error) {
	var va models.VirtualArtist
	var createdAt string
	err := scan(&va.ID, &va.Name, &createdAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	va.CreatedAt = parseCreatedAt(createdAt)
	return &va, nil
}

// List returns all virtual artists sorted alphabetically (case-insensitive).
func (r *VirtualArtistRepository) List(ctx context.Context) ([]models.VirtualArtist, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+virtualArtistCols+` FROM virtual_artists ORDER BY name COLLATE NOCASE ASC`)
	if err != nil {
		return nil, fmt.Errorf("list virtual artists: %w", err)
	}
	defer rows.Close()

	out := make([]models.VirtualArtist, 0)
	for rows.Next() {
		va, err := scanVirtualArtist(rows.Scan)
		if err != nil {
			return nil, fmt.Errorf("scan virtual artist row: %w", err)
		}
		if va != nil {
			out = append(out, *va)
		}
	}
	return out, rows.Err()
}

// GetByName returns a virtual artist by name (case-insensitive).
func (r *VirtualArtistRepository) GetByName(ctx context.Context, name string) (*models.VirtualArtist, error) {
	return scanVirtualArtist(r.db.QueryRowContext(ctx,
		`SELECT `+virtualArtistCols+` FROM virtual_artists WHERE name = ? COLLATE NOCASE`, name).Scan)
}

// GetByID returns a virtual artist by primary key.
func (r *VirtualArtistRepository) GetByID(ctx context.Context, id int64) (*models.VirtualArtist, error) {
	return scanVirtualArtist(r.db.QueryRowContext(ctx,
		`SELECT `+virtualArtistCols+` FROM virtual_artists WHERE id = ?`, id).Scan)
}

// Create inserts a new virtual artist with the given (already validated) name.
// Returns ErrVirtualArtistNotFound-like behavior wrapped by SQLite UNIQUE errors
// which the service layer translates to ErrVirtualArtistDuplicate.
func (r *VirtualArtistRepository) Create(ctx context.Context, name string) (*models.VirtualArtist, error) {
	res, err := r.db.ExecContext(ctx,
		`INSERT INTO virtual_artists(name) VALUES (?)`, name)
	if err != nil {
		return nil, fmt.Errorf("insert virtual artist: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, fmt.Errorf("last insert id: %w", err)
	}
	return r.GetByID(ctx, id)
}

// Delete removes a virtual artist by id. Returns ErrVirtualArtistNotFound if
// the row did not exist.
func (r *VirtualArtistRepository) Delete(ctx context.Context, id int64) error {
	res, err := r.db.ExecContext(ctx, `DELETE FROM virtual_artists WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete virtual artist: %w", err)
	}
	rows, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected: %w", err)
	}
	if rows == 0 {
		return ErrVirtualArtistNotFound
	}
	return nil
}
