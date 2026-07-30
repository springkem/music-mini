package handlers

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"

	"songloft/internal/models"
	"songloft/internal/services"
)

// OnlineHandler serves the /api/v1/online/* routes. The async download
// endpoints (download / tasks / cancel) are wired up in Task 4 when the
// task manager + downloader become available; for now the handler only
// exposes the three read endpoints: platforms / search / play.
type OnlineHandler struct {
	xmo *services.XiaoMusicOnline
	tm  *services.OnlineTaskManager // nil until Task 4 wires it
}

func NewOnlineHandler(xmo *services.XiaoMusicOnline, tm *services.OnlineTaskManager) *OnlineHandler {
	return &OnlineHandler{xmo: xmo, tm: tm}
}

// GET /api/v1/online/platforms
func (h *OnlineHandler) ListPlatforms(w http.ResponseWriter, r *http.Request) {
	platforms, err := h.xmo.ListPlatforms(r.Context())
	if err != nil {
		respondJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error": err.Error(),
		})
		return
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"data": platforms,
	})
}

// GET /api/v1/online/search?keyword=&plugin=&page=&limit=
func (h *OnlineHandler) Search(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	keyword := q.Get("keyword")
	if keyword == "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{
			"error": "keyword is required",
		})
		return
	}
	plugin := q.Get("plugin")
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))

	results, total, err := h.xmo.Search(r.Context(), keyword, plugin, page, limit)
	if err != nil {
		respondJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error": err.Error(),
		})
		return
	}

	respondJSON(w, http.StatusOK, map[string]interface{}{
		"data":  results,
		"total": total,
		"page":  page,
		"limit": limit,
	})
}

// POST /api/v1/online/play  body: { item: OnlineSong }
// Returns: { streamUrl, expiresAt }
func (h *OnlineHandler) Play(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Item models.OnlineSong `json:"item"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	streamUrl, err := h.xmo.GetMediaSource(r.Context(), body.Item)
	if err != nil {
		respondJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	// Probe upstream URL with HEAD to surface CDN-rejected (403/404/5xx) links
	// before we hand them to the browser — otherwise Howler silently fails and
	// the user sees a stuck "loading" UI (黑屏).
	if !probeStreamURL(streamUrl) {
		respondJSON(w, http.StatusBadGateway, map[string]string{
			"error": "upstream stream URL rejected (CDN 返回 403/404, 可能需 Referer 或防盗链)",
		})
		return
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"streamUrl": streamUrl,
		"expiresAt": time.Now().Add(5 * time.Minute).Unix(),
	})
}

// probeStreamURL performs a GET request (with Range: bytes=0-0 for light probe)
// with browser-like headers to detect CDN-rejected upstream URLs. Returns true
// if upstream returns 2xx/206; false on 403/404/5xx or network error.
// NOTE: Some CDNs (bilibili, etc.) reject HEAD requests but accept GET.
func probeStreamURL(rawURL string) bool {
	client := &http.Client{Timeout: 8 * time.Second}
	req, err := http.NewRequest("GET", rawURL, nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
	req.Header.Set("Referer", "https://www.bilibili.com/")
	req.Header.Set("Accept", "*/*")
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Range", "bytes=0-0") // minimal range probe
	req.Header.Set("Origin", "https://www.bilibili.com")
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 400
}

// ---- async download endpoints (Task 4) -----------------------------------

// POST /api/v1/online/download  body: { item: OnlineSong }
func (h *OnlineHandler) Download(w http.ResponseWriter, r *http.Request) {
	if h.tm == nil {
		respondJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "download feature not configured"})
		return
	}
	var body struct {
		Item models.OnlineSong `json:"item"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	taskID := h.tm.Enqueue(body.Item)
	respondJSON(w, http.StatusAccepted, map[string]string{"task_id": taskID})
}

// GET /api/v1/online/tasks/{id}
func (h *OnlineHandler) GetTask(w http.ResponseWriter, r *http.Request) {
	if h.tm == nil {
		respondJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "download feature not configured"})
		return
	}
	id := chi.URLParam(r, "id")
	t, ok := h.tm.Get(id)
	if !ok {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": "task not found"})
		return
	}
	respondJSON(w, http.StatusOK, t)
}

// GET /api/v1/online/tasks
func (h *OnlineHandler) ListTasks(w http.ResponseWriter, r *http.Request) {
	if h.tm == nil {
		respondJSON(w, http.StatusOK, map[string]interface{}{"data": []interface{}{}})
		return
	}
	tasks := h.tm.List()
	respondJSON(w, http.StatusOK, map[string]interface{}{"data": tasks})
}

// DELETE /api/v1/online/tasks/{id}
func (h *OnlineHandler) CancelTask(w http.ResponseWriter, r *http.Request) {
	if h.tm == nil {
		respondJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "download feature not configured"})
		return
	}
	id := chi.URLParam(r, "id")
	if err := h.tm.Cancel(id); err != nil {
		respondJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	respondJSON(w, http.StatusOK, map[string]string{"success": "true"})
}