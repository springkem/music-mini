package services

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"

	"songloft/internal/config"

	"github.com/google/uuid"
)

// BilibiliDownloader 直接调用 bilibili-audio-tool Docker 容器下载音频
type BilibiliDownloader struct {
	cfg        *config.AppConfig
	tasks      map[string]*DownloadTask
	taskMeta   map[string]*taskMeta
	cancelFunc map[string]context.CancelFunc
	mu         sync.RWMutex
	dataDir    string
	baseDir    string
}

func NewBilibiliDownloader(cfg *config.AppConfig) *BilibiliDownloader {
	bd := &BilibiliDownloader{
		cfg:        cfg,
		tasks:      make(map[string]*DownloadTask),
		taskMeta:   make(map[string]*taskMeta),
		cancelFunc: make(map[string]context.CancelFunc),
		baseDir:    "/app/music",
	}
	os.MkdirAll(bd.baseDir, 0755)
	bd.loadPersisted()
	return bd
}

func (bd *BilibiliDownloader) Available() bool {
	if _, err := exec.LookPath("docker"); err != nil {
		return false
	}
	cmd := exec.Command("docker", "images", "-q", "bilibili-audio-tool:latest")
	out, err := cmd.Output()
	if err != nil || len(out) == 0 {
		return false
	}
	return true
}

func (bd *BilibiliDownloader) DownloadPlaylist(ctx context.Context, reqURL, dirname string) (string, error) {
	if !bd.Available() {
		return "", fmt.Errorf("B站下载工具未就绪，请先构建 bilibili-audio-tool 镜像")
	}

	taskID := uuid.New().String()
	outputDir := filepath.Join(bd.baseDir, dirname)
	os.MkdirAll(outputDir, 0755)

	task := &DownloadTask{
		TaskID:    taskID,
		TaskType:  "playlist",
		Name:      dirname,
		Url:       reqURL,
		Dirname:   dirname,
		Status:    "pending",
		Progress:  0,
		Total:     0,
		Completed: 0,
		CreatedAt: time.Now().Unix(),
	}

	bd.mu.Lock()
	bd.tasks[taskID] = task
	bd.taskMeta[taskID] = &taskMeta{
		TaskType: "playlist",
		URL:      reqURL,
		Dirname:  dirname,
	}
	bd.mu.Unlock()
	_ = bd.savePersisted()

	dlCtx, cancel := context.WithCancel(context.Background())
	bd.mu.Lock()
	bd.cancelFunc[taskID] = cancel
	bd.mu.Unlock()
	go bd.runDownload(dlCtx, taskID, reqURL, outputDir)

	return taskID, nil
}

func (bd *BilibiliDownloader) DownloadSingle(ctx context.Context, reqURL, name, dirname, playlistName string) (string, error) {
	if !bd.Available() {
		return "", fmt.Errorf("B站下载工具未就绪，请先构建 bilibili-audio-tool 镜像")
	}

	taskID := uuid.New().String()
	if dirname == "" {
		dirname = "single"
	}
	outputDir := filepath.Join(bd.baseDir, dirname)
	os.MkdirAll(outputDir, 0755)

	task := &DownloadTask{
		TaskID:    taskID,
		TaskType:  "single",
		Name:      name,
		Url:       reqURL,
		Dirname:   dirname,
		Status:    "pending",
		Progress:  0,
		Total:     1,
		Completed: 0,
		CreatedAt: time.Now().Unix(),
	}

	bd.mu.Lock()
	bd.tasks[taskID] = task
	bd.taskMeta[taskID] = &taskMeta{
		TaskType: "single",
		URL:      reqURL,
		Dirname:  dirname,
		Name:     name,
	}
	bd.mu.Unlock()
	_ = bd.savePersisted()

	dlCtx, cancel := context.WithCancel(context.Background())
	bd.mu.Lock()
	bd.cancelFunc[taskID] = cancel
	bd.mu.Unlock()
	go bd.runDownload(dlCtx, taskID, reqURL, outputDir)

	return taskID, nil
}

func (bd *BilibiliDownloader) runDownload(ctx context.Context, taskID, reqURL, outputDir string) {
	bd.updateTask(taskID, func(t *DownloadTask) {
		t.Status = "downloading"
	})

	cmd := exec.CommandContext(ctx, "docker", "run", "--rm",
		"-v", fmt.Sprintf("%s:/downloads", outputDir),
		"bilibili-audio-tool:latest",
		"-x", "--audio-format", "mp3", "--audio-quality", "0",
		"-o", "/downloads/%(title)s.%(ext)s",
		reqURL,
	)

	output, err := cmd.CombinedOutput()

	select {
	case <-ctx.Done():
		bd.updateTask(taskID, func(t *DownloadTask) {
			t.Status = "stopped"
		})
		return
	default:
	}

	if err != nil {
		errMsg := string(output)
		if len(errMsg) > 500 {
			errMsg = errMsg[len(errMsg)-500:]
		}
		bd.updateTask(taskID, func(t *DownloadTask) {
			t.Status = "failed"
			t.Error = fmt.Sprintf("下载失败: %s", errMsg)
		})
		return
	}

	mp3Files, _ := filepath.Glob(filepath.Join(outputDir, "*.mp3"))
	completed := len(mp3Files)

	bd.updateTask(taskID, func(t *DownloadTask) {
		t.Status = "completed"
		t.Completed = completed
		t.Total = completed
		t.Progress = 100
	})

	_ = bd.savePersisted()
}

func (bd *BilibiliDownloader) updateTask(taskID string, fn func(*DownloadTask)) {
	bd.mu.Lock()
	defer bd.mu.Unlock()
	if t, ok := bd.tasks[taskID]; ok {
		fn(t)
	}
}

// GetProgress 获取所有任务或单个任务的进度
// 修复：先释放锁再扫磁盘，避免锁内IO阻塞导致前端超时
func (bd *BilibiliDownloader) GetProgress(taskID string) []*DownloadTask {
	bd.mu.RLock()
	if taskID != "" {
		t, ok := bd.tasks[taskID]
		bd.mu.RUnlock()
		if !ok {
			return nil
		}
		bd.updateProgressFromDisk(t)
		return []*DownloadTask{t}
	}

	// 先拷贝任务列表，释放锁后再扫磁盘
	taskCopy := make([]*DownloadTask, 0, len(bd.tasks))
	for _, t := range bd.tasks {
		tc := *t
		taskCopy = append(taskCopy, &tc)
	}
	bd.mu.RUnlock()

	result := make([]*DownloadTask, 0, len(taskCopy))
	for _, t := range taskCopy {
		bd.updateProgressFromDisk(t)
		result = append(result, t)
	}
	return result
}

func (bd *BilibiliDownloader) updateProgressFromDisk(t *DownloadTask) {
	if t.Status == "completed" || t.Status == "failed" || t.Status == "stopped" {
		return
	}
	outputDir := filepath.Join(bd.baseDir, t.Dirname)
	mp3Files, err := filepath.Glob(filepath.Join(outputDir, "*.mp3"))
	if err != nil {
		return
	}
	t.Completed = len(mp3Files)
	if t.Total > 0 {
		t.Progress = (t.Completed * 100) / t.Total
	} else {
		t.Progress = 0
	}
}

func (bd *BilibiliDownloader) PauseTask(taskID string) error {
	bd.mu.Lock()
	if cancel, ok := bd.cancelFunc[taskID]; ok {
		cancel()
	}
	if t, ok := bd.tasks[taskID]; ok {
		t.Status = "paused"
	}
	bd.mu.Unlock()

	_ = bd.savePersisted()
	return nil
}

func (bd *BilibiliDownloader) ResumeTask(taskID string) error {
	bd.mu.RLock()
	t, ok := bd.tasks[taskID]
	meta, metaOk := bd.taskMeta[taskID]
	bd.mu.RUnlock()

	if !ok || !metaOk {
		return fmt.Errorf("任务不存在: %s", taskID)
	}

	outputDir := filepath.Join(bd.baseDir, t.Dirname)
	dlCtx, cancel := context.WithCancel(context.Background())
	bd.mu.Lock()
	bd.cancelFunc[taskID] = cancel
	bd.mu.Unlock()
	go bd.runDownload(dlCtx, taskID, meta.URL, outputDir)
	return nil
}

func (bd *BilibiliDownloader) StopTask(taskID string) error {
	bd.mu.Lock()
	if cancel, ok := bd.cancelFunc[taskID]; ok {
		cancel()
	}
	if t, ok := bd.tasks[taskID]; ok {
		t.Status = "stopped"
	}
	bd.mu.Unlock()

	_ = bd.savePersisted()
	return nil
}

func (bd *BilibiliDownloader) RestartTask(taskID string) error {
	bd.mu.RLock()
	meta, ok := bd.taskMeta[taskID]
	bd.mu.RUnlock()

	if !ok {
		return fmt.Errorf("任务不存在: %s", taskID)
	}

	outputDir := filepath.Join(bd.baseDir, meta.Dirname)
	bd.updateTask(taskID, func(t *DownloadTask) {
		t.Status = "pending"
		t.Progress = 0
		t.Completed = 0
		t.Error = ""
	})

	dlCtx, cancel := context.WithCancel(context.Background())
	bd.mu.Lock()
	bd.cancelFunc[taskID] = cancel
	bd.mu.Unlock()
	go bd.runDownload(dlCtx, taskID, meta.URL, outputDir)
	return nil
}

// DeleteTask 删除任务
// 修复：savePersisted 返回 error，删除失败时返回具体错误给前端
func (bd *BilibiliDownloader) DeleteTask(taskID string) error {
	bd.mu.Lock()
	if cancel, ok := bd.cancelFunc[taskID]; ok {
		cancel()
	}
	delete(bd.tasks, taskID)
	delete(bd.taskMeta, taskID)
	delete(bd.cancelFunc, taskID)
	bd.mu.Unlock()

	if err := bd.savePersisted(); err != nil {
		return fmt.Errorf("删除内存成功但持久化失败: %w", err)
	}
	return nil
}

// ClearCompleted 清理已完成的任务
// 修复：savePersisted 返回 error
func (bd *BilibiliDownloader) ClearCompleted() error {
	bd.mu.Lock()
	for id, t := range bd.tasks {
		if t.Status == "completed" || t.Status == "failed" || t.Status == "stopped" {
			delete(bd.tasks, id)
			delete(bd.taskMeta, id)
			delete(bd.cancelFunc, id)
		}
	}
	bd.mu.Unlock()

	if err := bd.savePersisted(); err != nil {
		return fmt.Errorf("清理内存成功但持久化失败: %w", err)
	}
	return nil
}

// ---- 持久化 ----

func (bd *BilibiliDownloader) metaFilePath() string {
	return filepath.Join(bd.baseDir, "online_tasks.json")
}

func (bd *BilibiliDownloader) loadPersisted() {
	data, err := os.ReadFile(bd.metaFilePath())
	if err != nil {
		return
	}
	var payload struct {
		Tasks []DownloadTask      `json:"tasks"`
		Meta  map[string]*taskMeta `json:"meta"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return
	}
	bd.mu.Lock()
	defer bd.mu.Unlock()
	for _, t := range payload.Tasks {
		bd.tasks[t.TaskID] = &t
	}
	if payload.Meta != nil {
		for k, v := range payload.Meta {
			bd.taskMeta[k] = v
		}
	}
}

// savePersisted 返回 error 以便调用方知道持久化是否成功
func (bd *BilibiliDownloader) savePersisted() error {
	bd.mu.RLock()
	tasks := make([]DownloadTask, 0, len(bd.tasks))
	for _, t := range bd.tasks {
		tasks = append(tasks, *t)
	}
	payload := struct {
		Tasks []DownloadTask      `json:"tasks"`
		Meta  map[string]*taskMeta `json:"meta"`
	}{
		Tasks: tasks,
		Meta:  bd.taskMeta,
	}
	bd.mu.RUnlock()
	data, err := json.MarshalIndent(&payload, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(bd.metaFilePath(), data, 0644)
}