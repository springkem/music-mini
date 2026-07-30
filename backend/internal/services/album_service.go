package services

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"songloft/internal/database"
	"songloft/internal/models"
)

var (
	ErrAlbumNotFound     = errors.New("album not found")
	ErrAlbumNameConflict = errors.New("album name already exists")
)

type Album struct {
	Name      string   `json:"name"`
	Artists   []string `json:"artists"`
	CoverURL  string   `json:"cover_url"`
	SongCount int      `json:"song_count"`
}

type AlbumAggregateRow = database.AlbumAggregateRow

type AlbumService struct {
	songRepo       SongRepository
	artistCoverSvc *ArtistCoverService
}

func NewAlbumService(songRepo SongRepository, artistCoverSvc *ArtistCoverService) *AlbumService {
	return &AlbumService{songRepo: songRepo, artistCoverSvc: artistCoverSvc}
}

func (s *AlbumService) List(ctx context.Context) ([]Album, error) {
	rows, err := s.songRepo.AlbumAggregate(ctx)
	if err != nil {
		return nil, fmt.Errorf("album aggregate: %w", err)
	}

	out := make([]Album, 0, len(rows))
	for _, row := range rows {
		artists := splitArtists(row.ArtistsCSV)
		out = append(out, Album{
			Name:      row.Name,
			Artists:   artists,
			CoverURL:  s.resolveAlbumCover(ctx, row.Name, artists),
			SongCount: row.SongCount,
		})
	}
	return out, nil
}

func (s *AlbumService) Get(ctx context.Context, name string) (*Album, []*models.Song, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, nil, fmt.Errorf("album name required")
	}

	songs, err := s.songRepo.ListByAlbum(ctx, name)
	if err != nil {
		return nil, nil, fmt.Errorf("list songs by album %q: %w", name, err)
	}
	if len(songs) == 0 {
		return nil, nil, ErrAlbumNotFound
	}

	artists := uniqueArtists(songs)
	coverURL := s.firstSongCover(songs)
	if coverURL == "" {
		coverURL = s.firstArtistCustomCover(ctx, artists)
	}

	return &Album{
		Name:      name,
		Artists:   artists,
		CoverURL:  coverURL,
		SongCount: len(songs),
	}, songs, nil
}

func (s *AlbumService) Rename(ctx context.Context, oldName, newName string) (int, error) {
	oldName = strings.TrimSpace(oldName)
	newName = strings.TrimSpace(newName)
	if oldName == "" || newName == "" {
		return 0, fmt.Errorf("old name and new name must not be empty")
	}
	if oldName == newName {
		count, err := s.songRepo.CountByAlbum(ctx, oldName)
		if err != nil {
			return 0, fmt.Errorf("count album %q: %w", oldName, err)
		}
		return count, nil
	}

	exists, err := s.songRepo.AlbumExists(ctx, newName)
	if err != nil {
		return 0, fmt.Errorf("check new name exists: %w", err)
	}
	if exists {
		return 0, ErrAlbumNameConflict
	}

	count, err := s.songRepo.RenameAlbum(ctx, oldName, newName)
	if err != nil {
		return 0, fmt.Errorf("rename album %q -> %q: %w", oldName, newName, err)
	}
	if count == 0 {
		return 0, ErrAlbumNotFound
	}
	slog.Info("album renamed", "old", oldName, "new", newName, "affected", count)
	return count, nil
}

func (s *AlbumService) resolveAlbumCover(ctx context.Context, albumName string, artists []string) string {
	cover, err := s.songRepo.FirstSongCoverByAlbum(ctx, albumName)
	if err != nil {
		slog.Warn("first song cover by album failed", "album", albumName, "error", err)
	}
	if cover != "" {
		return cover
	}
	return s.firstArtistCustomCover(ctx, artists)
}

func (s *AlbumService) firstSongCover(songs []*models.Song) string {
	for _, sg := range songs {
		if sg.CoverURL != "" {
			return sg.CoverURL
		}
	}
	return ""
}

func (s *AlbumService) firstArtistCustomCover(ctx context.Context, artists []string) string {
	for _, name := range artists {
		if name == "" {
			continue
		}
		cover, err := s.artistCoverSvc.Get(ctx, name)
		if err != nil || cover == nil {
			continue
		}
		return fmt.Sprintf("/api/v1/artists/%s/cover", name)
	}
	return ""
}

func splitArtists(csv string) []string {
	if csv == "" {
		return nil
	}
	parts := strings.Split(csv, ",")
	out := make([]string, 0, len(parts))
	seen := make(map[string]struct{}, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if _, ok := seen[p]; ok {
			continue
		}
		seen[p] = struct{}{}
		out = append(out, p)
	}
	return out
}

func uniqueArtists(songs []*models.Song) []string {
	seen := make(map[string]struct{})
	out := make([]string, 0)
	for _, sg := range songs {
		name := strings.TrimSpace(sg.Artist)
		if name == "" {
			continue
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		out = append(out, name)
	}
	return out
}