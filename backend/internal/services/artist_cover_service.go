package services

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"songloft/internal/database"
)

var ErrInvalidSource = errors.New("invalid source")
var ErrMissingField = errors.New("missing required field")

type ArtistCoverService struct {
	repo    *database.ArtistCoverRepository
	dataDir string
}

func NewArtistCoverService(repo *database.ArtistCoverRepository, dataDir string) *ArtistCoverService {
	return &ArtistCoverService{repo: repo, dataDir: dataDir}
}

func (s *ArtistCoverService) Get(ctx context.Context, name string) (*database.ArtistCover, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("artist name required")
	}
	return s.repo.Get(ctx, name)
}

func (s *ArtistCoverService) SetPick(ctx context.Context, name string, songID int64) error {
	name = strings.TrimSpace(name)
	if name == "" || songID <= 0 {
		return ErrMissingField
	}
	c := &database.ArtistCover{
		ArtistName: name,
		Source:     database.ArtistCoverSourcePick,
		SongID:     sql.NullInt64{Int64: songID, Valid: true},
		UpdatedAt:  time.Now().Unix(),
	}
	return s.repo.Upsert(ctx, c)
}

func (s *ArtistCoverService) SetURL(ctx context.Context, name, url string) error {
	name = strings.TrimSpace(name)
	url = strings.TrimSpace(url)
	if name == "" || url == "" {
		return ErrMissingField
	}
	c := &database.ArtistCover{
		ArtistName: name,
		Source:     database.ArtistCoverSourceURL,
		CoverURL:   sql.NullString{String: url, Valid: true},
		UpdatedAt:  time.Now().Unix(),
	}
	return s.repo.Upsert(ctx, c)
}

func (s *ArtistCoverService) SetUpload(ctx context.Context, name string, file io.Reader, ext string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return ErrMissingField
	}

	safe := sanitizeFilename(name)
	dir := filepath.Join(s.dataDir, "artists")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("mkdir artist cover dir: %w", err)
	}

	fp := filepath.Join(dir, safe+ext)
	f, err := os.Create(fp)
	if err != nil {
		return fmt.Errorf("create cover file: %w", err)
	}
	defer f.Close()

	if _, err := io.Copy(f, file); err != nil {
		os.Remove(fp)
		return fmt.Errorf("write cover file: %w", err)
	}

	c := &database.ArtistCover{
		ArtistName: name,
		Source:     database.ArtistCoverSourceUpload,
		CoverPath:  sql.NullString{String: fp, Valid: true},
		UpdatedAt:  time.Now().Unix(),
	}
	return s.repo.Upsert(ctx, c)
}

func (s *ArtistCoverService) Delete(ctx context.Context, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return fmt.Errorf("artist name required")
	}
	existing, err := s.repo.Get(ctx, name)
	if err != nil {
		return err
	}
	if existing == nil {
		return nil
	}
	if existing.Source == database.ArtistCoverSourceUpload && existing.CoverPath.Valid {
		_ = os.Remove(existing.CoverPath.String)
	}
	return s.repo.Delete(ctx, name)
}

type SongCoverLookup func(id int64) (coverURL string, coverPath string, ok bool)

func (s *ArtistCoverService) Fetch(ctx context.Context, c *database.ArtistCover, songsLookup SongCoverLookup) (contentType string, data []byte, err error) {
	if c == nil {
		return "", nil, fmt.Errorf("nil cover")
	}
	switch c.Source {
	case database.ArtistCoverSourceUpload:
		if !c.CoverPath.Valid {
			return "", nil, fmt.Errorf("upload cover missing path")
		}
		data, err = os.ReadFile(c.CoverPath.String)
		if err != nil {
			return "", nil, fmt.Errorf("read cover file: %w", err)
		}
		return detectImageContentType(data), data, nil

	case database.ArtistCoverSourceURL:
		if !c.CoverURL.Valid {
			return "", nil, fmt.Errorf("url cover missing url")
		}
		return s.fetchRemote(c.CoverURL.String)

	case database.ArtistCoverSourcePick:
		if !c.SongID.Valid {
			return "", nil, fmt.Errorf("pick cover missing song_id")
		}
		coverURL, coverPath, ok := songsLookup(c.SongID.Int64)
		if !ok {
			return "", nil, fmt.Errorf("song not found")
		}
		if coverPath != "" {
			data, err = os.ReadFile(coverPath)
			if err != nil {
				return "", nil, fmt.Errorf("read song cover file: %w", err)
			}
			return detectImageContentType(data), data, nil
		}
		if coverURL != "" {
			return s.fetchRemote(coverURL)
		}
		return "", nil, fmt.Errorf("song has no cover")
	}
	return "", nil, fmt.Errorf("unknown source")
}

func (s *ArtistCoverService) fetchRemote(url string) (string, []byte, error) {
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return "", nil, fmt.Errorf("fetch remote cover: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", nil, fmt.Errorf("remote cover status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", nil, fmt.Errorf("read remote body: %w", err)
	}
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = detectImageContentType(body)
	}
	return ct, body, nil
}

func detectImageContentType(data []byte) string {
	if len(data) < 4 {
		return "application/octet-stream"
	}
	switch {
	case data[0] == 0xFF && data[1] == 0xD8:
		return "image/jpeg"
	case data[0] == 0x89 && data[1] == 'P' && data[2] == 'N' && data[3] == 'G':
		return "image/png"
	case data[0] == 'G' && data[1] == 'I' && data[2] == 'F':
		return "image/gif"
	case data[0] == 'R' && data[1] == 'I' && data[2] == 'F' && data[3] == 'F' && len(data) > 11 && string(data[8:12]) == "WEBP":
		return "image/webp"
	}
	return "application/octet-stream"
}

func sanitizeFilename(s string) string {
	s = strings.TrimSpace(s)
	r := strings.NewReplacer("/", "_", "\\", "_", ":", "_", "*", "_", "?", "_", "\"", "_", "<", "_", ">", "_", "|", "_")
	return r.Replace(s)
}
