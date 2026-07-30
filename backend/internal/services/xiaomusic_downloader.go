package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"time"

	"songloft/internal/config"
)

var ErrXiaoMusicDownloadNotConfigured = errors.New("xiaomusic download backend not configured (set XIAOMUSIC_ONLINE_URL in .env)")

// DownloadTask 下载任务
type DownloadTask struct {
	TaskID      string `json:"task_id"`
	TaskType    string `json:"task_type"` // "playlist" or "single"
	Name        string `json:"name"`      // 歌单名或歌曲名
	Url         string `json:"url"`
	Dirname     string `json:"dirname"`
	Total       int    `json:"total"`
	Completed   int    `json:"completed"`
	Progress    int    `json:"progress"`     // 0-100
	Status      string `json:"status"`       // pending/downloading/paused/completed/failed/stopped
	CurrentSong string `json:"current_song"` // "稻香 (12/20)"
	Error       string `json:"error,omitempty"`
	CreatedAt   int64  `json:"created_at"`
}

// taskMeta stores the original submission parameters for fallback re-submission.
// xiaomusic's /restart_download may return "任务不存在" if the task has been
// lost (e.g. after a container restart). In that case, Music Pro can re-submit
// the same URL using DownloadPlaylist/DownloadSingle and create an internal
// alias from the old task_id → new task_id, so the UI continues to work.
type taskMeta struct {
	TaskType string // "playlist" or "single"
	URL      string
	Dirname  string
	Name     string
}

// XiaoMusicDownloader is an HTTP client for the xiaomusic 8090 download API.
type XiaoMusicDownloader struct {
	cfg        *config.AppConfig
	hc         *http.Client
	alias      map[string]string   // oldID -> newID
	submitMeta map[string]*taskMeta // taskID -> submission params
	mu         sync.RWMutex        // protects alias + submitMeta
	dataDir    string              // directory where metadata is persisted
}

func NewXiaoMusicDownloader(cfg *config.AppConfig) *XiaoMusicDownloader {
	x := &XiaoMusicDownloader{
		cfg:        cfg,
		hc:         &http.Client{Timeout: 30 * time.Second},
		alias:      make(map[string]string),
		submitMeta: make(map[string]*taskMeta),
		// Data dir follows the same convention as the rest of Music Pro
		// (DATABASE_DIR env or current dir). We try /app/data first then CWD/data.
		dataDir: pickDataDir(),
	}
	// Best-effort load of previously persisted metadata so restarts keep working.
	x.loadPersisted()
	return x
}

// pickDataDir finds the directory used by the rest of Music Pro's services.
func pickDataDir() string {
	candidates := []string{"/app/data", "./data"}
	for _, d := range candidates {
		if info, err := os.Stat(d); err == nil && info.IsDir() {
			return d
		}
	}
	return "./"
}

func (x *XiaoMusicDownloader) metaFilePath() string {
	return filepath.Join(x.dataDir, "online_tasks.json")
}

func (x *XiaoMusicDownloader) loadPersisted() {
	data, err := os.ReadFile(x.metaFilePath())
	if err != nil {
		return
	}
	var payload struct {
		Aliases map[string]string   `json:"aliases"`
		Meta    map[string]*taskMeta `json:"meta"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	if payload.Aliases != nil {
		for k, v := range payload.Aliases {
			x.alias[k] = v
		}
	}
	if payload.Meta != nil {
		for k, v := range payload.Meta {
			x.submitMeta[k] = v
		}
	}
}

func (x *XiaoMusicDownloader) savePersisted() {
	x.mu.RLock()
	payload := struct {
		Aliases map[string]string   `json:"aliases"`
		Meta    map[string]*taskMeta `json:"meta"`
	}{
		Aliases: x.alias,
		Meta:    x.submitMeta,
	}
	x.mu.RUnlock()
	data, err := json.MarshalIndent(&payload, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(x.metaFilePath(), data, 0644)
}

// resolveAlias returns the current task_id for a given task_id, following
// any aliases that have been established by RestartTask fallbacks.
func (x *XiaoMusicDownloader) resolveAlias(taskID string) string {
	if taskID == "" {
		return taskID
	}
	x.mu.RLock()
	defer x.mu.RUnlock()
	// Limit alias hops to prevent infinite loops
	for i := 0; i < 8; i++ {
		next, ok := x.alias[taskID]
		if !ok {
			return taskID
		}
		taskID = next
	}
	return taskID
}

func (x *XiaoMusicDownloader) baseURL() string {
	return x.cfg.XiaoMusicOnlineURL
}

func (x *XiaoMusicDownloader) Available() bool {
	return x.baseURL() != ""
}

// ---- DownloadPlaylist -------------------------------------------------------

// xiaomusic 8090 actual response: {"ret":"OK","task_id":"..."} or {"ret":"FAIL","msg":"..."}
type xmoDownloadPlaylistResponse struct {
	Ret    string `json:"ret"` // "OK" or "FAIL"
	TaskID string `json:"task_id"`
	Msg    string `json:"msg"`
}

func (x *XiaoMusicDownloader) DownloadPlaylist(ctx context.Context, reqURL, dirname string) (string, error) {
	if !x.Available() {
		return "", ErrXiaoMusicDownloadNotConfigured
	}
	body := map[string]string{"url": reqURL, "dirname": dirname}
	taskID, err := x.postWithTaskID(ctx, "/downloadplaylist", body)
	if err == nil && taskID != "" {
		x.mu.Lock()
		x.submitMeta[taskID] = &taskMeta{
			TaskType: "playlist",
			URL:      reqURL,
			Dirname:  dirname,
		}
		x.mu.Unlock()
		x.savePersisted()
	}
	return taskID, err
}

// ---- DownloadSingle ---------------------------------------------------------

func (x *XiaoMusicDownloader) DownloadSingle(ctx context.Context, reqURL, name, dirname, playlistName string) (string, error) {
	if !x.Available() {
		return "", ErrXiaoMusicDownloadNotConfigured
	}
	body := map[string]string{
		"url":           reqURL,
		"name":          name,
		"dirname":       dirname,
		"playlist_name": playlistName,
	}
	taskID, err := x.postWithTaskID(ctx, "/downloadonemusic", body)
	if err == nil && taskID != "" {
		x.mu.Lock()
		x.submitMeta[taskID] = &taskMeta{
			TaskType: "single",
			URL:      reqURL,
			Dirname:  dirname,
			Name:     name,
		}
		x.mu.Unlock()
		x.savePersisted()
	}
	return taskID, err
}

// ---- GetProgress ------------------------------------------------------------

// xiaomusic 8090 actual response without task_id:
//   {"ret":"OK","tasks":{...}}  (all tasks)
// with task_id:
//   {"ret":"OK","task_id":"...","total":N,"completed":N,"progress":N,"status":"...","current_song":"..."}
type xmoProgressResponse struct {
	Ret    string                 `json:"ret"`
	Tasks  map[string]DownloadTask `json:"tasks"`  // when no task_id
	TaskID string                 `json:"task_id"` // when task_id provided
	Total       int    `json:"total"`
	Completed   int    `json:"completed"`
	Progress    int    `json:"progress"`
	Status      string `json:"status"`
	CurrentSong string `json:"current_song"`
	ErrorMsg    string `json:"error"`
	Msg         string `json:"msg"`
}

func (x *XiaoMusicDownloader) GetProgress(ctx context.Context, taskID string) ([]DownloadTask, error) {
	if !x.Available() {
		return nil, ErrXiaoMusicDownloadNotConfigured
	}
	// Follow internal aliases established by RestartTask fallback, so the UI
	// can keep polling with the original task_id.
	if taskID != "" {
		taskID = x.resolveAlias(taskID)
	}
	q := url.Values{}
	if taskID != "" {
		q.Set("task_id", taskID)
	}
	u := x.baseURL() + "/download_progress?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := x.hc.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("xmo download_progress returned %d", resp.StatusCode)
	}
	var body xmoProgressResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, err
	}
	if body.Ret != "OK" {
		return nil, fmt.Errorf("xmo download_progress failed: %s", body.Msg)
	}
	// 单 task 模式：with task_id → flat object in body
	if taskID != "" {
		t := DownloadTask{
			TaskID:      body.TaskID,
			Total:       body.Total,
			Completed:   body.Completed,
			Progress:    body.Progress,
			Status:      body.Status,
			CurrentSong: body.CurrentSong,
			Error:       body.ErrorMsg,
		}
		return []DownloadTask{t}, nil
	}
	// 多 task 模式：no task_id → map in body.Tasks
	out := make([]DownloadTask, 0, len(body.Tasks))
	for id, t := range body.Tasks {
		if t.TaskID == "" {
			t.TaskID = id
		}
		out = append(out, t)
	}
	return out, nil
}

// ---- Pause / Resume / Stop / Restart / Delete -------------------------------

// xiaomusic 8090 actual response: {"ret":"OK"} or {"ret":"FAIL","msg":"..."}
type xmoActionResponse struct {
	Ret string `json:"ret"`
	Msg string `json:"msg"`
}

func (x *XiaoMusicDownloader) PauseTask(ctx context.Context, taskID string) error {
	return x.taskAction(ctx, "/pause_download", x.resolveAlias(taskID))
}

func (x *XiaoMusicDownloader) ResumeTask(ctx context.Context, taskID string) error {
	return x.taskAction(ctx, "/resume_download", x.resolveAlias(taskID))
}

func (x *XiaoMusicDownloader) StopTask(ctx context.Context, taskID string) error {
	return x.taskAction(ctx, "/stop_download", x.resolveAlias(taskID))
}

// RestartTask tries /restart_download first; if xiaomusic returns "任务不存在"
// (task no longer in its DB), it falls back to re-submitting the original URL
// via DownloadPlaylist/DownloadSingle and creates an alias from the old
// task_id → new task_id so callers can keep using the old id.
func (x *XiaoMusicDownloader) RestartTask(ctx context.Context, taskID string) error {
	realID := x.resolveAlias(taskID)
	err := x.taskAction(ctx, "/restart_download", realID)
	if err == nil {
		return nil
	}
	// Fallback: re-submit from the cached submission metadata.
	x.mu.RLock()
	meta, ok := x.submitMeta[taskID]
	if !ok {
		// Also look up by the resolved id in case the alias was set without metadata copy.
		meta, ok = x.submitMeta[realID]
	}
	x.mu.RUnlock()
	if !ok {
		return err
	}
	var newID string
	var resubmitErr error
	switch meta.TaskType {
	case "single":
		newID, resubmitErr = x.DownloadSingle(ctx, meta.URL, meta.Name, meta.Dirname, "")
	default: // "playlist" or unknown — default to playlist.
		newID, resubmitErr = x.DownloadPlaylist(ctx, meta.URL, meta.Dirname)
	}
	if resubmitErr != nil || newID == "" {
		// Wrap the original error so the handler still reports context.
		if resubmitErr != nil {
			return fmt.Errorf("restart failed (task not found in xiaomusic) and re-submit failed: %w", resubmitErr)
		}
		return fmt.Errorf("restart failed and re-submit returned empty id: %w", err)
	}
	// Make future operations on both oldID and realID go to newID.
	x.mu.Lock()
	x.alias[taskID] = newID
	if realID != taskID {
		x.alias[realID] = newID
	}
	x.mu.Unlock()
	x.savePersisted()
	return nil
}

func (x *XiaoMusicDownloader) DeleteTask(ctx context.Context, taskID string) error {
	realID := x.resolveAlias(taskID)
	err := x.taskAction(ctx, "/delete_download_task", realID)
	// Best-effort cleanup of local caches.
	x.mu.Lock()
	delete(x.submitMeta, taskID)
	delete(x.submitMeta, realID)
	delete(x.alias, taskID)
	delete(x.alias, realID)
	x.mu.Unlock()
	x.savePersisted()
	return err
}

// ---- ClearCompleted ---------------------------------------------------------

func (x *XiaoMusicDownloader) ClearCompleted(ctx context.Context) error {
	if !x.Available() {
		return ErrXiaoMusicDownloadNotConfigured
	}
	u := x.baseURL() + "/clear_completed_tasks"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, nil)
	if err != nil {
		return err
	}
	resp, err := x.hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return fmt.Errorf("xmo clear_completed_tasks returned %d", resp.StatusCode)
	}
	var body xmoActionResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return err
	}
	if body.Ret != "OK" {
		return fmt.Errorf("xmo %s failed: %s", "/clear_completed_tasks", body.Msg)
	}
	return nil
}

// ---- helpers ----------------------------------------------------------------

func (x *XiaoMusicDownloader) postWithTaskID(ctx context.Context, path string, body map[string]string) (string, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	u := x.baseURL() + path
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := x.hc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		bodyBytes, _ := io.ReadAll(resp.Body)
		return "", fmt.Errorf("xmo %s returned %d: %s", path, resp.StatusCode, string(bodyBytes))
	}
	var out xmoDownloadPlaylistResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", err
	}
	if out.Ret != "OK" {
		return "", fmt.Errorf("xmo %s failed: %s", path, out.Msg)
	}
	return out.TaskID, nil
}

func (x *XiaoMusicDownloader) taskAction(ctx context.Context, path, taskID string) error {
	if !x.Available() {
		return ErrXiaoMusicDownloadNotConfigured
	}
	q := url.Values{}
	q.Set("task_id", taskID)
	u := x.baseURL() + path + "?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, nil)
	if err != nil {
		return err
	}
	resp, err := x.hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return fmt.Errorf("xmo %s returned %d", path, resp.StatusCode)
	}
	var body xmoActionResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return err
	}
	if body.Ret != "OK" {
		return fmt.Errorf("xmo %s failed: %s", path, body.Msg)
	}
	return nil
}
