package models

import "time"

// VirtualArtist represents a user-created virtual artist (no songs required).
type VirtualArtist struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
}
