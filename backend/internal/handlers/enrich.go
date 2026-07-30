package handlers

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"songloft/internal/enrich"
)

// EnrichHandler exposes HTTP endpoints for cover/lyrics enrichment.
type EnrichHandler struct {
	enricher *enrich.Enricher

	// getSongsForEnrich retrieves songs from DB by IDs or all missing songs.
	getSongs func(songIDs []int64, onlyMissing bool) ([]enrich.SongInput, error)
}

// NewEnrichHandler creates a new EnrichHandler.
func NewEnrichHandler(enricher *enrich.Enricher, getSongs func([]int64, bool) ([]enrich.SongInput, error)) *EnrichHandler {
	return &EnrichHandler{
		enricher: enricher,
		getSongs: getSongs,
	}
}

// BatchEnrich starts enrichment for specified songs or all songs with missing data.
// POST /api/v1/songs/enrich
func (h *EnrichHandler) BatchEnrich(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SongIDs     []int64 `json:"song_ids"`
		OnlyMissing bool    `json:"only_missing"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		req.OnlyMissing = true
	}

	if h.getSongs == nil {
		respondError(w, http.StatusInternalServerError, "enricher not wired", nil)
		return
	}

	songs, err := h.getSongs(req.SongIDs, req.OnlyMissing)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to fetch songs", err)
		return
	}

	if len(songs) == 0 {
		respondJSON(w, http.StatusOK, map[string]interface{}{
			"task_id": nil,
			"total":   0,
			"message": "no songs to enrich",
		})
		return
	}

	taskID := h.enricher.StartTask(songs)
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"task_id": taskID,
		"total":   len(songs),
	})
}

// SingleEnrich starts enrichment for a single song.
// POST /api/v1/songs/{id}/enrich
func (h *EnrichHandler) SingleEnrich(w http.ResponseWriter, r *http.Request) {
	idStr := chi.URLParam(r, "id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		respondError(w, http.StatusBadRequest, "invalid song ID", err)
		return
	}

	if h.getSongs == nil {
		respondError(w, http.StatusInternalServerError, "enricher not wired", nil)
		return
	}

	songs, err := h.getSongs([]int64{id}, true)
	if err != nil {
		respondError(w, http.StatusInternalServerError, "failed to fetch song", err)
		return
	}

	if len(songs) == 0 {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "song not found"})
		return
	}

	taskID := h.enricher.StartTask(songs)
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"task_id": taskID,
		"total":   1,
	})
}

// ListTasks returns all enrichment tasks.
// GET /api/v1/enrich/tasks
func (h *EnrichHandler) ListTasks(w http.ResponseWriter, r *http.Request) {
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"tasks": h.enricher.ListTasks(),
	})
}

// GetTask returns a single enrichment task by ID.
// GET /api/v1/enrich/tasks/{id}
func (h *EnrichHandler) GetTask(w http.ResponseWriter, r *http.Request) {
	taskID := chi.URLParam(r, "id")
	if task, ok := h.enricher.GetTask(taskID); ok {
		respondJSON(w, http.StatusOK, task)
		return
	}
	respondError(w, http.StatusNotFound, "task not found", nil)
}

// CancelTask signals a running task to stop.
// DELETE /api/v1/enrich/tasks/{id}
func (h *EnrichHandler) CancelTask(w http.ResponseWriter, r *http.Request) {
	taskID := chi.URLParam(r, "id")
	if h.enricher.CancelTask(taskID) {
		respondJSON(w, http.StatusOK, map[string]bool{"cancelled": true})
		return
	}
	respondError(w, http.StatusNotFound, "task not found or already finished", nil)
}