package services

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"songloft/internal/models"

	"github.com/hanxi/tag"
)

// ScanTrigger is a callback that imports a single audio file into the local
// library and returns the new song ID. Its signature may vary across
// implementations; the caller provides a closure that adapts to the
// concrete scanner / repository API.
type ScanTrigger func(path string) (int64, error)

// OnlineDownloader is the full download pipeline: resolve media source
// → stream to file → write ID3 tags → trigger scanner → capture song ID.
type OnlineDownloader struct {
	xmo         *XiaoMusicOnline
	dataDir     string
	scanTrigger ScanTrigger
	hc          *http.Client
}

func NewOnlineDownloader(xmo *XiaoMusicOnline, dataDir string, scanTrigger ScanTrigger) *OnlineDownloader {
	return &OnlineDownloader{
		xmo:         xmo,
		dataDir:     dataDir,
		scanTrigger: scanTrigger,
		hc:          &http.Client{Timeout: 5 * time.Minute},
	}
}

// Run executes the full download pipeline. Task state is updated in place
// so the caller (OnlineTaskManager) can poll it.
func (d *OnlineDownloader) Run(t *models.OnlineTask) error {
	ctx := context.Background()

	// 1. Get real stream URL from xiaomusic-online
	t.Status = "searching_source"
	streamUrl, err := d.xmo.GetMediaSource(ctx, t.Item)
	if err != nil {
		return fmt.Errorf("get media source: %w", err)
	}

	// 2. Compute safe path
	relPath, err := d.buildPath(t.Item)
	if err != nil {
		return fmt.Errorf("build path: %w", err)
	}
	fullPath := filepath.Join(d.dataDir, relPath)
	if err := os.MkdirAll(filepath.Dir(fullPath), 0o755); err != nil {
		return fmt.Errorf("mkdir: %w", err)
	}

	// 3. Download stream to file
	t.Status = "downloading"
	if err := d.fetchStream(streamUrl, fullPath, &t.Progress, &t.Cancelled); err != nil {
		os.Remove(fullPath) // cleanup partial file
		return fmt.Errorf("download: %w", err)
	}

	// 4. Write ID3 tags (non-fatal)
	t.Status = "writing_id3"
	if err := d.writeID3(fullPath, t.Item); err != nil {
		// log but continue — song still playable without ID3
		slog.Info("[online] id3 write failed (non-fatal)", "err", err)
	}

	// 5. Trigger scanner and capture new song ID
	t.Status = "scanning"
	songID, err := d.scanTrigger(fullPath)
	if err != nil {
		return fmt.Errorf("scan failed: %w", err)
	}

	t.SongID = songID
	t.Status = "done"
	t.Progress = 100
	t.DoneAt = time.Now()
	return nil
}

// buildPath returns safe relative path: online/<artist>/<title>.mp3
func (d *OnlineDownloader) buildPath(item models.OnlineSong) (string, error) {
	sanitize := func(s string) string {
		s = strings.ReplaceAll(s, "/", "_")
		s = strings.ReplaceAll(s, `\`, "_")
		s = strings.ReplaceAll(s, "..", "_")
		s = strings.ReplaceAll(s, "\x00", "")
		return strings.TrimSpace(s)
	}
	artist := sanitize(item.Artist)
	title := sanitize(item.Title)
	if artist == "" || title == "" {
		return "", fmt.Errorf("artist and title must not be empty")
	}
	return filepath.Join("online", artist, title+".mp3"), nil
}

// fetchStream downloads url → dst, updating progress (0-100) periodically.
// Respects cancelled flag.
func (d *OnlineDownloader) fetchStream(url, dst string, progress *int, cancelled *bool) error {
	resp, err := d.hc.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return fmt.Errorf("upstream returned %d", resp.StatusCode)
	}

	f, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer f.Close()

	var total int64
	if resp.ContentLength > 0 {
		total = resp.ContentLength
	}
	var written int64
	buf := make([]byte, 32*1024)
	for {
		if cancelled != nil && *cancelled {
			return fmt.Errorf("cancelled")
		}
		n, err := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := f.Write(buf[:n]); werr != nil {
				return werr
			}
			written += int64(n)
			if total > 0 {
				*progress = int(written * 100 / total)
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	if total > 0 {
		*progress = 100
	}
	return nil
}

// writeID3 attaches title/artist/album + cover to mp3 file using hanxi/tag.
func (d *OnlineDownloader) writeID3(path string, item models.OnlineSong) error {
	opts := tag.WriteOptions{
		Title:  item.Title,
		Artist: item.Artist,
		Album:  item.Album,
	}
	if item.Artwork != "" {
		if coverData, mimeType, err := d.downloadCover(item.Artwork); err == nil && len(coverData) > 0 {
			opts.Picture = &tag.Picture{
				MIMEType: mimeType,
				Type:     "Cover (front)",
				Data:     coverData,
			}
		}
	}
	return tag.WriteTag(path, opts)
}

func (d *OnlineDownloader) downloadCover(url string) ([]byte, string, error) {
	resp, err := d.hc.Get(url)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, "", fmt.Errorf("cover returned %d", resp.StatusCode)
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, "", err
	}
	mimeType := resp.Header.Get("Content-Type")
	if mimeType == "" {
		mimeType = "image/jpeg"
	}
	return data, mimeType, nil
}

// ---- helpers (shared with online_task.go) ----

func newTaskID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func nowUTC() time.Time {
	return time.Now().UTC()
}