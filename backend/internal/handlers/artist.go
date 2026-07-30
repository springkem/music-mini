package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"songloft/internal/services"
)

type ArtistHandler struct {
	coverService *services.ArtistCoverService
	songService  *services.SongService
}

func NewArtistHandler(coverService *services.ArtistCoverService, songService *services.SongService) *ArtistHandler {
	return &ArtistHandler{coverService: coverService, songService: songService}
}

func (h *ArtistHandler) GetArtistCover(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(chi.URLParam(r, "name"))
	if name == "" {
		http.Error(w, "artist name required", http.StatusBadRequest)
		return
	}

	cover, err := h.coverService.Get(r.Context(), name)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if cover == nil {
		http.Error(w, "no custom cover", http.StatusNotFound)
		return
	}

	ct, data, err := h.coverService.Fetch(r.Context(), cover, func(id int64) (string, string, bool) {
		song, err := h.songService.Get(r.Context(), id)
		if err != nil || song == nil {
			return "", "", false
		}
		return song.CoverURL, song.CoverPath, true
	})
	if err != nil {
		http.Error(w, "cover unavailable: "+err.Error(), http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Write(data)
}

func (h *ArtistHandler) PutArtistCover(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(chi.URLParam(r, "name"))
	if name == "" {
		http.Error(w, "artist name required", http.StatusBadRequest)
		return
	}

	contentType := r.Header.Get("Content-Type")
	if strings.HasPrefix(contentType, "multipart/form-data") {
		h.handleUpload(w, r, name)
		return
	}
	h.handleJSON(w, r, name)
}

func (h *ArtistHandler) handleJSON(w http.ResponseWriter, r *http.Request, name string) {
	var req struct {
		Source string `json:"source"`
		SongID int64  `json:"song_id"`
		URL    string `json:"url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json: "+err.Error(), http.StatusBadRequest)
		return
	}

	var err error
	switch req.Source {
	case "pick":
		if req.SongID <= 0 {
			http.Error(w, "song_id required for pick", http.StatusBadRequest)
			return
		}
		err = h.coverService.SetPick(r.Context(), name, req.SongID)
	case "url":
		if req.URL == "" {
			http.Error(w, "url required for url source", http.StatusBadRequest)
			return
		}
		err = h.coverService.SetURL(r.Context(), name, req.URL)
	default:
		http.Error(w, "source must be 'pick' or 'url' (use multipart for upload)", http.StatusBadRequest)
		return
	}

	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	respondJSON(w, http.StatusOK, map[string]interface{}{
		"success":   true,
		"cover_url": fmt.Sprintf("/api/v1/artists/%s/cover?t=%d", name, time.Now().Unix()),
	})
}

func (h *ArtistHandler) handleUpload(w http.ResponseWriter, r *http.Request, name string) {
	const maxSize = 5 << 20
	r.Body = http.MaxBytesReader(w, r.Body, maxSize)

	if err := r.ParseMultipartForm(maxSize); err != nil {
		http.Error(w, "upload too large or malformed: "+err.Error(), http.StatusBadRequest)
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "file field required: "+err.Error(), http.StatusBadRequest)
		return
	}
	defer file.Close()

	ext := strings.ToLower(filepath.Ext(header.Filename))
	allowed := map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".gif": true, ".webp": true}
	if !allowed[ext] {
		http.Error(w, "unsupported file type: "+ext, http.StatusBadRequest)
		return
	}

	if err := h.coverService.SetUpload(r.Context(), name, file, ext); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	respondJSON(w, http.StatusOK, map[string]interface{}{
		"success":   true,
		"cover_url": fmt.Sprintf("/api/v1/artists/%s/cover?t=%d", name, time.Now().Unix()),
	})
}

func (h *ArtistHandler) DeleteArtistCover(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(chi.URLParam(r, "name"))
	if name == "" {
		http.Error(w, "artist name required", http.StatusBadRequest)
		return
	}
	if err := h.coverService.Delete(r.Context(), name); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"success": true})
}