package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"songloft/internal/database"
	"songloft/internal/models"
)

// Sentinel errors for virtual artist operations.
var (
	ErrVirtualArtistNameInvalid  = errors.New("virtual artist name invalid")
	ErrVirtualArtistNameReserved = errors.New("virtual artist name is a placeholder")
	ErrVirtualArtistDuplicate    = errors.New("virtual artist with this name already exists")
)

// PlaceholderArtists lists names that conflict with the music library's
// auto-extracted placeholder artist names. This list MUST stay in sync with
// PLACEHOLDER_ARTISTS in frontend/src/pages/Artists.tsx.
var PlaceholderArtists = map[string]bool{
	"歌曲":            true,
	"Unknown Artist": true,
	"未知歌手":         true,
	"未知艺术家":       true,
}

// VirtualArtistService orchestrates validation, persistence, and cleanup of
// user-created virtual artists.
type VirtualArtistService struct {
	repo        *database.VirtualArtistRepository
	artistCover *ArtistCoverService
}

// NewVirtualArtistService wires the repo and the cover service used to clean
// up custom covers on delete.
func NewVirtualArtistService(repo *database.VirtualArtistRepository, artistCover *ArtistCoverService) *VirtualArtistService {
	return &VirtualArtistService{repo: repo, artistCover: artistCover}
}

// ValidateAndNormalizeName enforces 1-100 chars after trim and rejects
// placeholder names. Returns the normalized name or a sentinel error.
func (s *VirtualArtistService) ValidateAndNormalizeName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(name)
	if n == 0 || n > 100 {
		return "", fmt.Errorf("%w: must be 1-100 chars after trim", ErrVirtualArtistNameInvalid)
	}
	if PlaceholderArtists[name] {
		return "", fmt.Errorf("%w: %s", ErrVirtualArtistNameReserved, name)
	}
	return name, nil
}

// List returns all virtual artists.
func (s *VirtualArtistService) List(ctx context.Context) ([]models.VirtualArtist, error) {
	return s.repo.List(ctx)
}

// Create validates the name, then persists. The DB UNIQUE constraint is the
// ultimate gate; the pre-flight check exists to give a friendly error in the
// common case.
func (s *VirtualArtistService) Create(ctx context.Context, rawName string) (*models.VirtualArtist, error) {
	name, err := s.ValidateAndNormalizeName(rawName)
	if err != nil {
		return nil, err
	}
	existing, _ := s.repo.GetByName(ctx, name)
	if existing != nil {
		return nil, fmt.Errorf("%w: %s", ErrVirtualArtistDuplicate, name)
	}
	created, err := s.repo.Create(ctx, name)
	if err != nil {
		if isUniqueViolation(err) {
			return nil, fmt.Errorf("%w: %s", ErrVirtualArtistDuplicate, name)
		}
		return nil, err
	}
	return created, nil
}

// Delete removes the virtual artist and cleans up any custom cover associated
// with its name. The cover cleanup is best-effort and logged but never blocks
// the row deletion.
func (s *VirtualArtistService) Delete(ctx context.Context, id int64) error {
	item, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return err
	}
	if item == nil {
		return database.ErrVirtualArtistNotFound
	}
	if err := s.repo.Delete(ctx, id); err != nil {
		return err
	}
	if s.artistCover != nil {
		_ = s.artistCover.Delete(ctx, item.Name)
	}
	return nil
}

// isUniqueViolation matches common SQLite UNIQUE constraint error patterns.
// The library does not expose typed errors, so we string-match.
func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "UNIQUE") || strings.Contains(msg, "unique")
}
