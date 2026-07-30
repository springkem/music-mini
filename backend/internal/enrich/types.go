package enrich

import "time"

// SongInput is the minimum set of fields needed per song for enrichment.
type SongInput struct {
	ID       int64  `json:"id"`
	Title    string `json:"title"`
	Artist   string `json:"artist"`
	Album    string `json:"album"`
	CoverURL string `json:"cover_url"`
	HasLyric bool   `json:"has_lyric"`
}

// EnrichTask describes the status of a running enrichment task.
type EnrichTask struct {
	ID          string     `json:"id"`
	Status      string     `json:"status"` // running / completed / failed / cancelled
	Total       int        `json:"total"`
	Completed   int        `json:"completed"`
	Failed      int        `json:"failed"`
	CurrentSong string     `json:"current_song"`
	StartedAt   time.Time  `json:"started_at"`
	FinishedAt  *time.Time `json:"finished_at,omitempty"`
	Errors      []string   `json:"errors,omitempty"`
}