package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"songloft/internal/database"
	"songloft/internal/models"
	"songloft/internal/services"
	"github.com/go-chi/chi/v5"
)

// VirtualArtistHandler exposes the user-facing virtual artist CRUD endpoints.
type VirtualArtistHandler struct {
	svc *services.VirtualArtistService
}

// NewVirtualArtistHandler constructs a handler backed by the service.
func NewVirtualArtistHandler(svc *services.VirtualArtistService) *VirtualArtistHandler {
	return &VirtualArtistHandler{svc: svc}
}

// List returns all virtual artists with a count.
func (h *VirtualArtistHandler) List(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.List(r.Context())
	if err != nil {
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if items == nil {
		items = []models.VirtualArtist{}
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"data":  items,
		"count": len(items),
	})
}

// Create persists a new virtual artist. Distinguishes 422 (validation) and
// 409 (duplicate) for the frontend.
func (h *VirtualArtistHandler) Create(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	item, err := h.svc.Create(r.Context(), body.Name)
	switch {
	case err == nil:
		respondJSON(w, http.StatusCreated, item)
	case errors.Is(err, services.ErrVirtualArtistNameInvalid):
		respondJSON(w, http.StatusUnprocessableEntity, map[string]string{
			"error": err.Error(),
			"code":  "name_invalid",
		})
	case errors.Is(err, services.ErrVirtualArtistNameReserved):
		respondJSON(w, http.StatusUnprocessableEntity, map[string]string{
			"error": err.Error(),
			"code":  "name_reserved",
		})
	case errors.Is(err, services.ErrVirtualArtistDuplicate):
		respondJSON(w, http.StatusConflict, map[string]string{
			"error": err.Error(),
			"code":  "duplicate",
		})
	default:
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
	}
}

// Delete removes a virtual artist by id.
func (h *VirtualArtistHandler) Delete(w http.ResponseWriter, r *http.Request) {
	idStr := chi.URLParam(r, "id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid id"})
		return
	}
	if err := h.svc.Delete(r.Context(), id); err != nil {
		if errors.Is(err, database.ErrVirtualArtistNotFound) {
			respondJSON(w, http.StatusNotFound, map[string]string{
				"error": err.Error(),
				"code":  "not_found",
			})
			return
		}
		respondJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	respondJSON(w, http.StatusOK, map[string]string{"success": "true"})
}
