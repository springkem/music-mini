package handlers

import (
	"encoding/json"
	"net/http"

	"songloft/internal/services"
)

// ExternalDownloadHandler serves /api/v1/online/external-download/* routes.
type ExternalDownloadHandler struct {
	dl *services.BilibiliDownloader
}

func NewExternalDownloadHandler(dl *services.BilibiliDownloader) *ExternalDownloadHandler {
	return &ExternalDownloadHandler{dl: dl}
}

// POST /api/v1/online/external-download/playlist  body: {url, dirname}
func (h *ExternalDownloadHandler) DownloadPlaylist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Url     string `json:"url"`
		Dirname string `json:"dirname"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.Url == "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "url is required"})
		return
	}
	if body.Dirname == "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "dirname is required"})
		return
	}
	taskID, err := h.dl.DownloadPlaylist(r.Context(), body.Url, body.Dirname)
	if err != nil {
		respondError(w, http.StatusServiceUnavailable, "下载歌单失败", err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"task_id":   taskID,
		"task_type": "playlist",
		"name":      body.Dirname,
		"url":       body.Url,
		"status":    "pending",
		"progress":  0,
		"total":     0,
		"completed": 0,
	})
}

// POST /api/v1/online/external-download/single  body: {url, name, dirname?, playlist_name?}
func (h *ExternalDownloadHandler) DownloadSingle(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Url          string `json:"url"`
		Name         string `json:"name"`
		Dirname      string `json:"dirname"`
		PlaylistName string `json:"playlist_name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.Url == "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "url is required"})
		return
	}
	if body.Name == "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "name is required"})
		return
	}
	taskID, err := h.dl.DownloadSingle(r.Context(), body.Url, body.Name, body.Dirname, body.PlaylistName)
	if err != nil {
		respondError(w, http.StatusServiceUnavailable, "下载单曲失败", err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"task_id":   taskID,
		"task_type": "single",
		"name":      body.Name,
		"url":       body.Url,
		"status":    "pending",
		"progress":  0,
		"total":     0,
		"completed": 0,
	})
}

// GET /api/v1/online/external-download/progress?task_id= (optional)
func (h *ExternalDownloadHandler) GetProgress(w http.ResponseWriter, r *http.Request) {
	taskID := r.URL.Query().Get("task_id")
	tasks := h.dl.GetProgress(taskID)
	respondJSON(w, http.StatusOK, map[string]interface{}{
		"data":  tasks,
		"total": len(tasks),
	})
}

// POST /api/v1/online/external-download/pause  body: {task_id}
func (h *ExternalDownloadHandler) PauseTask(w http.ResponseWriter, r *http.Request) {
	taskID, ok := decodeTaskID(w, r)
	if !ok {
		return
	}
	if err := h.dl.PauseTask(taskID); err != nil {
		respondError(w, http.StatusServiceUnavailable, "暂停失败", err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// POST /api/v1/online/external-download/resume  body: {task_id}
func (h *ExternalDownloadHandler) ResumeTask(w http.ResponseWriter, r *http.Request) {
	taskID, ok := decodeTaskID(w, r)
	if !ok {
		return
	}
	if err := h.dl.ResumeTask(taskID); err != nil {
		respondError(w, http.StatusServiceUnavailable, "恢复失败", err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// POST /api/v1/online/external-download/stop  body: {task_id}
func (h *ExternalDownloadHandler) StopTask(w http.ResponseWriter, r *http.Request) {
	taskID, ok := decodeTaskID(w, r)
	if !ok {
		return
	}
	if err := h.dl.StopTask(taskID); err != nil {
		respondError(w, http.StatusServiceUnavailable, "停止失败", err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// POST /api/v1/online/external-download/restart  body: {task_id}
func (h *ExternalDownloadHandler) RestartTask(w http.ResponseWriter, r *http.Request) {
	taskID, ok := decodeTaskID(w, r)
	if !ok {
		return
	}
	if err := h.dl.RestartTask(taskID); err != nil {
		respondError(w, http.StatusServiceUnavailable, "重试失败", err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// POST /api/v1/online/external-download/delete  body: {task_id}
func (h *ExternalDownloadHandler) DeleteTask(w http.ResponseWriter, r *http.Request) {
	taskID, ok := decodeTaskID(w, r)
	if !ok {
		return
	}
	if err := h.dl.DeleteTask(taskID); err != nil {
		respondError(w, http.StatusServiceUnavailable, "删除失败: "+err.Error(), err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// POST /api/v1/online/external-download/clear-completed  body: empty
func (h *ExternalDownloadHandler) ClearCompleted(w http.ResponseWriter, r *http.Request) {
	if err := h.dl.ClearCompleted(); err != nil {
		respondError(w, http.StatusServiceUnavailable, "清理失败: "+err.Error(), err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// decodeTaskID extracts task_id from request body, supports both JSON body and query param
func decodeTaskID(w http.ResponseWriter, r *http.Request) (string, bool) {
	// Try JSON body first
	var body struct {
		TaskID string `json:"task_id"`
	}
	if r.Body != nil {
		if err := json.NewDecoder(r.Body).Decode(&body); err == nil && body.TaskID != "" {
			return body.TaskID, true
		}
	}
	// Fallback to query param
	taskID := r.URL.Query().Get("task_id")
	if taskID == "" {
		respondJSON(w, http.StatusBadRequest, map[string]string{"error": "task_id is required"})
		return "", false
	}
	return taskID, true
}
