package enrich

import (
	"context"
	"log/slog"
	"time"
)

// AutoEnrichHook listens for song additions/imports and triggers background
// enrichment (cover + lyrics) automatically.
//
// It wraps an *Enricher and fires enrichment tasks in a goroutine so callers
// (scan, DAV import, single-song add) never block on enrichment.
type AutoEnrichHook struct {
	enricher *Enricher
	log      *slog.Logger
}

// NewAutoEnrichHook constructs an AutoEnrichHook bound to the given enricher.
func NewAutoEnrichHook(enricher *Enricher, log *slog.Logger) *AutoEnrichHook {
	if log == nil {
		log = slog.Default()
	}
	return &AutoEnrichHook{enricher: enricher, log: log}
}

// TriggerEnrich is called after a single song is added/imported.
// It runs asynchronously and never panics into the caller.
func (h *AutoEnrichHook) TriggerEnrich(ctx context.Context, songID int64) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				h.log.Error("[AutoEnrich] panic",
					"song_id", songID, "panic", r)
			}
		}()

		// Give the DB write a moment to commit before we fetch the song.
		select {
		case <-time.After(2 * time.Second):
		case <-ctx.Done():
			return
		}

		bgCtx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()

		if err := h.enricher.EnrichSong(bgCtx, songID); err != nil {
			h.log.Warn("[AutoEnrich] song failed",
				"song_id", songID, "error", err)
		} else {
			h.log.Info("[AutoEnrich] song queued",
				"song_id", songID)
		}
	}()
}

// TriggerEnrichBatch is called after a batch of songs is added/imported (e.g.
// after a full library scan).
func (h *AutoEnrichHook) TriggerEnrichBatch(songIDs []int64) {
	if len(songIDs) == 0 {
		return
	}
	go func() {
		defer func() {
			if r := recover(); r != nil {
				h.log.Error("[AutoEnrich] batch panic",
					"count", len(songIDs), "panic", r)
			}
		}()

		// Small delay to let the scan transaction fully commit.
		time.Sleep(3 * time.Second)

		bgCtx, cancel := context.WithTimeout(context.Background(),
			30*time.Minute)
		defer cancel()

		h.log.Info("[AutoEnrich] starting batch",
			"count", len(songIDs))
		if err := h.enricher.EnrichBatch(bgCtx, songIDs); err != nil {
			h.log.Warn("[AutoEnrich] batch failed",
				"count", len(songIDs), "error", err)
		}
	}()
}
