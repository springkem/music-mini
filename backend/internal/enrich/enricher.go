package enrich

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"
	"golang.org/x/sync/semaphore"
)

// UpdateSongMetaFunc updates a song's artist, album, and cover URL.
// Empty values are preserved (NOT overwritten) by the implementation.
type UpdateSongMetaFunc func(ctx context.Context, id int64, artist, album, coverURL string) error

// UpdateLyricsFunc persists lyrics text for a song.
type UpdateLyricsFunc func(ctx context.Context, id int64, lyrics string) error

// SongFetcher retrieves SongInput records by IDs (used by EnrichSong/EnrichBatch
// when auto-enriching freshly scanned songs).
type SongFetcher func(songIDs []int64, onlyMissing bool) ([]SongInput, error)

var log = slog.Default()

// Enricher coordinates background enrichment tasks with bounded concurrency.
type Enricher struct {
	itunes *ITunesProvider
	lyrics *LyricsProvider

	mu    sync.RWMutex
	tasks map[string]*EnrichTask
	// cancel functions keyed by task ID, so CancelTask can signal workers.
	cancels map[string]context.CancelFunc

	// SongFetcher retrieves SongInput records by IDs, used by EnrichSong/EnrichBatch
	// for direct (non-HTTP) invocation, e.g. from the auto-enrich hook.
	SongFetcher SongFetcher

	UpdateSongMeta UpdateSongMetaFunc
	UpdateLyrics   UpdateLyricsFunc
}

// NewEnricher constructs a new Enricher.
func NewEnricher() *Enricher {
	return &Enricher{
		itunes:  NewITunesProvider(),
		lyrics:  NewLyricsProvider(),
		tasks:   make(map[string]*EnrichTask),
		cancels: make(map[string]context.CancelFunc),
	}
}

// SetSongFetcher wires the DB-backed song fetcher into the enricher.
func (e *Enricher) SetSongFetcher(f SongFetcher) {
	e.SongFetcher = f
}

// SetCallbacks wires the DB-backed update functions into the enricher.
func (e *Enricher) SetCallbacks(
	updateMeta UpdateSongMetaFunc,
	updateLyrics UpdateLyricsFunc,
) {
	e.UpdateSongMeta = updateMeta
	e.UpdateLyrics = updateLyrics
}

// StartTask launches a background enrichment task over the given songs
// and returns the task ID immediately.
func (e *Enricher) StartTask(songs []SongInput) string {
	taskID := uuid.New().String()
	task := &EnrichTask{
		ID:        taskID,
		Status:    "running",
		Total:     len(songs),
		StartedAt: time.Now(),
		Errors:    []string{},
	}

	ctx, cancel := context.WithCancel(context.Background())

	e.mu.Lock()
	e.tasks[taskID] = task
	e.cancels[taskID] = cancel
	e.mu.Unlock()

	go e.runTask(ctx, task, songs)
	return taskID
}

// runTask processes all songs with a bounded worker pool (10 concurrent).
func (e *Enricher) runTask(ctx context.Context, task *EnrichTask, songs []SongInput) {
	defer func() {
		now := time.Now()
		task.FinishedAt = &now
		e.mu.Lock()
		if task.Status == "running" {
			task.Status = "completed"
		}
		// cleanup cancel entry
		delete(e.cancels, task.ID)
		e.mu.Unlock()
	}()

	sem := semaphore.NewWeighted(10)
	var wg sync.WaitGroup

	for _, song := range songs {
		// honour cancellation before scheduling
		if err := ctx.Err(); err != nil {
			e.mu.Lock()
			if task.Status == "running" {
				task.Status = "cancelled"
			}
			e.mu.Unlock()
			break
		}

		wg.Add(1)
		if err := sem.Acquire(ctx, 1); err != nil {
			// context cancelled while waiting for a slot
			wg.Done()
			continue
		}

		go func(s SongInput) {
			defer wg.Done()
			defer sem.Release(1)

			// check cancellation inside worker too
			if ctx.Err() != nil {
				return
			}

			e.mu.Lock()
			task.CurrentSong = s.Title + " - " + s.Artist
			e.mu.Unlock()

			e.enrichSong(ctx, task, s)
		}(song)
	}
	wg.Wait()
}

// enrichSong fetches metadata + lyrics for one song and writes results via callbacks.
// Failures are recorded but do NOT abort the task.
func (e *Enricher) enrichSong(ctx context.Context, task *EnrichTask, song SongInput) {
	// per-song timeout so a slow API call cannot stall the whole task
	songCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	var errs []string
	metaWritten := false
	lyricsWritten := false

	needsMeta := song.Artist == "" || song.Album == "" || song.CoverURL == ""
	if needsMeta {
		meta, err := e.itunes.SearchMetadata(songCtx, song.Title, song.Artist)
		if err == nil && meta != nil {
			newArtist := song.Artist
			if newArtist == "" {
				newArtist = meta.ArtistName
			}
			newAlbum := song.Album
			if newAlbum == "" {
				newAlbum = meta.CollectionName
			}
			cover := getHighResArtwork(meta.ArtworkUrl100)

			if e.UpdateSongMeta != nil {
				if uerr := e.UpdateSongMeta(songCtx, song.ID, newArtist, newAlbum, cover); uerr != nil {
					errs = append(errs, fmt.Sprintf("update meta: %v", uerr))
				} else {
					metaWritten = true
				}
			}
		} else if err != nil {
			errs = append(errs, fmt.Sprintf("itunes: %v", err))
		}
	}

	if !song.HasLyric {
		lyrics, err := e.lyrics.SearchLyrics(songCtx, song.Title, song.Artist)
		if err == nil && lyrics != "" {
			log.Info("lyrics fetched", "song_id", song.ID, "title", song.Title, "len", len(lyrics))
			if e.UpdateLyrics != nil {
				if uerr := e.UpdateLyrics(songCtx, song.ID, lyrics); uerr != nil {
					errs = append(errs, fmt.Sprintf("update lyrics: %v", uerr))
				} else {
					lyricsWritten = true
				}
			}
		} else if err != nil {
			log.Warn("lyrics fallback failed", "song_id", song.ID, "title", song.Title, "err", err)
			errs = append(errs, fmt.Sprintf("lyrics: %v", err))
		}
	}

	e.mu.Lock()
	// Count as completed if at least metadata OR lyrics was written.
	// Only count as failed if nothing succeeded.
	if metaWritten || lyricsWritten {
		task.Completed++
	} else {
		task.Failed++
		for _, msg := range errs {
			if len(task.Errors) < 50 {
				task.Errors = append(task.Errors, fmt.Sprintf("#%d %s: %s", song.ID, song.Title, msg))
			}
		}
	}
	e.mu.Unlock()
}

// GetTask returns the task by ID.
func (e *Enricher) GetTask(id string) (*EnrichTask, bool) {
	e.mu.RLock()
	defer e.mu.RUnlock()
	t, ok := e.tasks[id]
	return t, ok
}

// ListTasks returns all tasks (newest first).
func (e *Enricher) ListTasks() []*EnrichTask {
	e.mu.RLock()
	defer e.mu.RUnlock()
	list := make([]*EnrichTask, 0, len(e.tasks))
	for _, t := range e.tasks {
		list = append(list, t)
	}
	return list
}

// CancelTask signals a running task to stop.
func (e *Enricher) CancelTask(id string) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	t, ok := e.tasks[id]
	if !ok || t.Status != "running" {
		return false
	}
	t.Status = "cancelled"
	if cancel, ok := e.cancels[id]; ok {
		cancel()
	}
	return true
}

// CleanupOldTasks removes finished tasks older than 1 hour.
func (e *Enricher) CleanupOldTasks() {
	e.mu.Lock()
	defer e.mu.Unlock()
	cutoff := time.Now().Add(-1 * time.Hour)
	for id, t := range e.tasks {
		if t.Status != "running" && t.FinishedAt != nil && t.FinishedAt.Before(cutoff) {
			delete(e.tasks, id)
			delete(e.cancels, id)
		}
	}
}

// ─── Single-song & batch enrichment for auto-hook ────────────────────────────

// EnrichSong enriches a single song by ID asynchronously.
// It fetches the song via the configured SongFetcher and starts a background task.
// Returns the task ID (empty if the song could not be fetched).
func (e *Enricher) EnrichSong(ctx context.Context, songID int64) error {
	if e.SongFetcher == nil {
		return fmt.Errorf("enricher: SongFetcher not configured")
	}
	songs, err := e.SongFetcher([]int64{songID}, false)
	if err != nil {
		return fmt.Errorf("fetch song %d: %w", songID, err)
	}
	if len(songs) == 0 {
		return nil // song not found; nothing to do
	}
	e.StartTask(songs)
	return nil
}

// EnrichBatch enriches a list of songs by ID asynchronously.
// It fetches the songs via the configured SongFetcher and starts a background task.
func (e *Enricher) EnrichBatch(ctx context.Context, songIDs []int64) error {
	if len(songIDs) == 0 {
		return nil
	}
	if e.SongFetcher == nil {
		return fmt.Errorf("enricher: SongFetcher not configured")
	}
	songs, err := e.SongFetcher(songIDs, false)
	if err != nil {
		return fmt.Errorf("fetch songs: %w", err)
	}
	if len(songs) == 0 {
		return nil
	}
	e.StartTask(songs)
	return nil
}

