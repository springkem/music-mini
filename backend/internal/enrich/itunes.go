package enrich

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ITunesProvider searches the iTunes Search API for metadata and cover art.
type ITunesProvider struct {
	client *http.Client
}

// NewITunesProvider creates a new ITunesProvider with a 5s timeout.
func NewITunesProvider() *ITunesProvider {
	return &ITunesProvider{
		client: &http.Client{Timeout: 5 * time.Second},
	}
}

type iTunesResponse struct {
	ResultCount int           `json:"resultCount"`
	Results     []iTunesResult `json:"results"`
}

type iTunesResult struct {
	ArtistName      string `json:"artistName"`
	CollectionName  string `json:"collectionName"`
	TrackName       string `json:"trackName"`
	ArtworkUrl100   string `json:"artworkUrl100"`
	TrackTimeMillis int64  `json:"trackTimeMillis"`
}

// SearchMetadata queries iTunes Search API for a song by title+artist.
func (p *ITunesProvider) SearchMetadata(ctx context.Context, title, artist string) (*iTunesResult, error) {
	term := strings.TrimSpace(artist + " " + title)
	if term == "" {
		term = title
	}
	u := "https://itunes.apple.com/search?term=" + url.QueryEscape(term) + "&entity=song&limit=1"

	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	if err != nil {
		return nil, err
	}

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("itunes status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	var data iTunesResponse
	if err := json.Unmarshal(body, &data); err != nil {
		return nil, err
	}

	if data.ResultCount == 0 || len(data.Results) == 0 {
		return nil, fmt.Errorf("itunes: no results for %q", term)
	}

	return &data.Results[0], nil
}

// getHighResArtwork converts 100x100bb artwork URL to 600x600bb.
func getHighResArtwork(artworkURL string) string {
	return strings.Replace(artworkURL, "100x100bb", "600x600bb", 1)
}