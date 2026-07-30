package handlers

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"songloft/internal/services"
)

type AlbumHandler struct {
	service *services.AlbumService
}

func NewAlbumHandler(service *services.AlbumService) *AlbumHandler {
	return &AlbumHandler{service: service}
}

func (h *AlbumHandler) ListAlbums(w http.ResponseWriter, r *http.Request) {
	albums, err := h.service.List(r.Context())
	if err != nil {
		slog.Error("list albums failed", "error", err)
		respondError(w, http.StatusInternalServerError, "获取专辑列表失败", err)
		return
	}
	respondJSON(w, http.StatusOK, albums)
}

func (h *AlbumHandler) GetAlbum(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(chi.URLParam(r, "name"))
	if name == "" {
		respondError(w, http.StatusBadRequest, "专辑名不能为空", nil)
		return
	}

	album, songs, err := h.service.Get(r.Context(), name)
	if err != nil {
		if errors.Is(err, services.ErrAlbumNotFound) {
			respondError(w, http.StatusNotFound, "专辑不存在", nil)
			return
		}
		slog.Error("get album failed", "error", err, "name", name)
		respondError(w, http.StatusInternalServerError, "获取专辑失败", err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]interface{}{
		"album": album,
		"songs": songs,
	})
}

func (h *AlbumHandler) RenameAlbum(w http.ResponseWriter, r *http.Request) {
	oldName := strings.TrimSpace(chi.URLParam(r, "name"))
	if oldName == "" {
		respondError(w, http.StatusBadRequest, "专辑名不能为空", nil)
		return
	}

	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "请求体格式错误", err)
		return
	}
	newName := strings.TrimSpace(req.Name)
	if newName == "" {
		respondError(w, http.StatusBadRequest, "新专辑名不能为空", nil)
		return
	}

	affected, err := h.service.Rename(r.Context(), oldName, newName)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrAlbumNotFound):
			respondError(w, http.StatusNotFound, "专辑不存在", nil)
		case errors.Is(err, services.ErrAlbumNameConflict):
			respondError(w, http.StatusConflict, "已存在同名专辑", nil)
		default:
			slog.Error("rename album failed", "error", err, "old", oldName, "new", newName)
			respondError(w, http.StatusInternalServerError, "改名失败", err)
		}
		return
	}

	respondJSON(w, http.StatusOK, map[string]interface{}{
		"success":        true,
		"name":           newName,
		"affected_songs": affected,
	})
}