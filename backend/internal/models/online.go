package models

import "time"

// OnlinePlatform represents a backend-supported music platform (qq/netease/...)
type OnlinePlatform struct {
	Key     string `json:"key"`     // e.g. "qq"
	Label   string `json:"label"`   // e.g. "QQ音乐"
	Enabled bool   `json:"enabled"` // false if in XIAOMUSIC_ONLINE_DISABLED_PLATFORMS
}

// OnlineSong represents a search result item from xiaomusic-online
type OnlineSong struct {
	Platform string                 `json:"platform"`
	Title    string                 `json:"title"`
	Artist   string                 `json:"artist"`
	Album    string                 `json:"album"`
	Duration int                    `json:"duration"`
	Quality  string                 `json:"quality"`
	Artwork  string                 `json:"artwork"`
	Source   map[string]interface{} `json:"source"` // raw xmo item, needed for getMediaSource
}

// OnlineTask tracks an async download job. (Status/Progress/Error/SongID are
// updated in place by the downloader; Cancelled/DoneAt are used by the
// task manager for cleanup. The JSON tags reflect what the frontend consumes.)
type OnlineTask struct {
	ID         string     `json:"task_id"`
	Item       OnlineSong `json:"item"`
	Status     string     `json:"status"`
	Progress   int        `json:"progress"`
	Error      string     `json:"error,omitempty"`
	SongID     int64      `json:"song_id,omitempty"`
	RetryCount int        `json:"retry_count"`
	CreatedAt  time.Time  `json:"created_at"`
	DoneAt     time.Time  `json:"done_at,omitempty"`
	Cancelled  bool       `json:"cancelled"`
}
