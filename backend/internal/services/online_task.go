package services

import (
	"errors"
	"sync"
	"time"

	"songloft/internal/models"
)

var ErrTaskNotFound = errors.New("task not found")

// OnlineTaskManager is the in-memory task state machine for async online
// downloads. It enqueues download tasks, runs them with retries (up to 3
// with exponential backoff), and exposes Get/List/Cancel for the handlers.
// A background goroutine periodically cleans up completed/cancelled tasks
// that have been idle for 30+ seconds.
type OnlineTaskManager struct {
	mu    sync.RWMutex
	tasks map[string]*models.OnlineTask
	sem   chan struct{}
	dl    *OnlineDownloader
}

func NewOnlineTaskManager(maxConcurrent int, dl *OnlineDownloader) *OnlineTaskManager {
	if maxConcurrent <= 0 {
		maxConcurrent = 2
	}
	m := &OnlineTaskManager{
		tasks: map[string]*models.OnlineTask{},
		sem:   make(chan struct{}, maxConcurrent),
		dl:    dl,
	}
	go m.cleanupLoop()
	return m
}

// Enqueue creates a task and starts the download goroutine. Returns the
// task ID so the caller can poll it.
func (m *OnlineTaskManager) Enqueue(item models.OnlineSong) string {
	id := newTaskID()
	t := &models.OnlineTask{
		ID:        id,
		Item:      item,
		Status:    "pending",
		Progress:  0,
		CreatedAt: time.Now(),
	}
	m.mu.Lock()
	m.tasks[id] = t
	m.mu.Unlock()

	go func() {
		m.sem <- struct{}{}
		defer func() { <-m.sem }()
		m.runWithRetry(t)
	}()
	return id
}

func (m *OnlineTaskManager) runWithRetry(t *models.OnlineTask) {
	backoffs := []time.Duration{
		5 * time.Second,
		30 * time.Second,
		2 * time.Minute,
	}

	for attempt := 0; attempt <= 3; attempt++ {
		if t.Cancelled {
			return
		}
		if attempt > 0 {
			t.RetryCount = attempt
			t.Status = "searching_source"
			time.Sleep(backoffs[attempt-1])
		}
		err := m.dl.Run(t)
		if err == nil {
			return
		}
		if attempt >= 3 {
			t.Status = "failed"
			t.Error = err.Error()
			return
		}
	}
}

func (m *OnlineTaskManager) Get(id string) (*models.OnlineTask, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	t, ok := m.tasks[id]
	return t, ok
}

func (m *OnlineTaskManager) List() []*models.OnlineTask {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]*models.OnlineTask, 0, len(m.tasks))
	for _, t := range m.tasks {
		out = append(out, t)
	}
	return out
}

func (m *OnlineTaskManager) Cancel(id string) error {
	m.mu.RLock()
	t, ok := m.tasks[id]
	m.mu.RUnlock()
	if !ok {
		return ErrTaskNotFound
	}
	t.Cancelled = true
	return nil
}

func (m *OnlineTaskManager) cleanupLoop() {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		m.mu.Lock()
		now := time.Now()
		cutoff := now.Add(30 * time.Second) // keep tasks for 30s after DoneAt
		for id, t := range m.tasks {
			// Mark DoneAt for terminal states that don't have it yet
			if t.DoneAt.IsZero() && (t.Status == "done" || t.Status == "failed" || t.Cancelled) {
				t.DoneAt = now
			}
			if !t.DoneAt.IsZero() && t.DoneAt.Before(cutoff) {
				delete(m.tasks, id)
			}
		}
		m.mu.Unlock()
	}
}