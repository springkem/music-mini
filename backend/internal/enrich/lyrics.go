package enrich

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// ─── lyrics.ovh (English/Western songs) ──────────────────────────────────────

// LyricsProvider searches the lyrics.ovh API for plain-text lyrics.
type LyricsProvider struct {
	client *http.Client
}

// NewLyricsProvider creates a LyricsProvider with a 8s timeout.
func NewLyricsProvider() *LyricsProvider {
	return &LyricsProvider{
		client: &http.Client{Timeout: 8 * time.Second},
	}
}

type lyricsOvhResponse struct {
	Lyrics string `json:"lyrics"`
	Error  string `json:"error"`
}

// searchLyricsOvh queries lyrics.ovh for a song by title+artist.
func (p *LyricsProvider) searchLyricsOvh(ctx context.Context, title, artist string) (string, error) {
	cleanArtist := strings.TrimSpace(artist)
	cleanTitle := strings.TrimSpace(title)
	if cleanTitle == "" {
		return "", fmt.Errorf("lyrics: empty title")
	}

	u := "https://api.lyrics.ovh/v1/" +
		url.PathEscape(cleanArtist) + "/" +
		url.PathEscape(cleanTitle)

	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	if err != nil {
		return "", err
	}

	resp, err := p.client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return "", fmt.Errorf("lyrics.ovh status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}

	var data lyricsOvhResponse
	if err := json.Unmarshal(body, &data); err != nil {
		return "", err
	}

	if data.Lyrics == "" {
		return "", fmt.Errorf("lyrics: empty result")
	}

	return strings.TrimSpace(data.Lyrics), nil
}

// ─── geci.me (Chinese songs fallback) ─────────────────────────────────────────

type geciItem struct {
	Song string `json:"song"`
	Lrc  string `json:"lrc"`
}

type geciResult struct {
	Code  int        `json:"code"`
	Count int        `json:"count"`
	Data  []geciItem `json:"data"`
}

const geciMaxBody = 64 * 1024 // 64 KB max for LRC content

// searchGeciMe queries geci.me by title and returns plain LRC text.
func (p *LyricsProvider) searchGeciMe(ctx context.Context, title string) (string, error) {
	searchURL := "https://geci.me/api/lyric/" + url.QueryEscape(strings.TrimSpace(title))

	req, err := http.NewRequestWithContext(ctx, "GET", searchURL, nil)
	if err != nil {
		return "", fmt.Errorf("geci search req: %w", err)
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("geci search: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return "", fmt.Errorf("geci status %d", resp.StatusCode)
	}

	var result geciResult
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return "", fmt.Errorf("geci decode: %w", err)
	}

	if result.Code != 200 || len(result.Data) == 0 {
		return "", fmt.Errorf("geci no results")
	}

	lrcURL := result.Data[0].Lrc
	if lrcURL == "" {
		return "", fmt.Errorf("geci no lrc url")
	}

	lrcReq, err := http.NewRequestWithContext(ctx, "GET", lrcURL, nil)
	if err != nil {
		return "", fmt.Errorf("geci lrc req: %w", err)
	}
	lrcResp, err := p.client.Do(lrcReq)
	if err != nil {
		return "", fmt.Errorf("geci lrc download: %w", err)
	}
	defer lrcResp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(lrcResp.Body, geciMaxBody))
	if err != nil {
		return "", fmt.Errorf("geci lrc read: %w", err)
	}
	if len(body) == 0 {
		return "", fmt.Errorf("geci empty lrc")
	}
	return string(body), nil
}

// ─── Fallback chain ───────────────────────────────────────────────────────────

// SearchLyrics implements a fallback chain:
//  1. lyrics.ovh (best for English/Western songs)
//  2. geci.me (best for Chinese songs; also tried with title-only)
//  3. NetEase Music (Chinese fallback when geci.me returns nothing)
//  4. empty string (no lyrics found)
func (p *LyricsProvider) SearchLyrics(ctx context.Context, title, artist string) (string, error) {
	// 1. Try lyrics.ovh with artist+title
	if lrc, err := p.searchLyricsOvh(ctx, title, artist); err == nil && lrc != "" {
		return lrc, nil
	}

	// 2. Fallback to geci.me with title+artist
	if lrc, err := p.searchGeciMe(ctx, title+" "+artist); err == nil && lrc != "" {
		return lrc, nil
	}

	// 3. Geci with just title (sometimes better match for Chinese songs)
	if lrc, err := p.searchGeciMe(ctx, title); err == nil && lrc != "" {
		return lrc, nil
	}

	// 4. NetEase Music — most reliable Chinese source
	if lrc, err := p.searchNetease(ctx, title, artist); err == nil && lrc != "" {
		return lrc, nil
	}

	// 5. NetEase Music with title only (sometimes matches better)
	if lrc, err := p.searchNetease(ctx, title, ""); err == nil && lrc != "" {
		return lrc, nil
	}

	// 6. Return nil — caller may choose to show "暂无歌词"
	return "", nil
}

// ─── NetEase Music (网易云音乐) ──────────────────────────────────────────────
// NetEase provides a free public API for both search and lyrics.
// No API key required, but UA must look like a browser.

type neteaseSearchSong struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Artists []struct {
		Name string `json:"name"`
	} `json:"artists"`
}

type neteaseSearchResult struct {
	Result struct {
		Songs []neteaseSearchSong `json:"songs"`
	} `json:"result"`
	Code int `json:"code"`
}

type neteaseLyricResp struct {
	LRC struct {
		Lyric string `json:"lyric"`
	} `json:"lrc"`
	Code int `json:"code"`
}

// searchNetease queries music.163.com for lyrics by title+artist.
// Returns LRC-formatted lyrics on success.
func (p *LyricsProvider) searchNetease(ctx context.Context, title, artist string) (string, error) {
	cleanTitle := strings.TrimSpace(title)
	cleanArtist := strings.TrimSpace(artist)
	if cleanTitle == "" {
		return "", fmt.Errorf("netease: empty title")
	}

	// Build search query: prefer "title artist", fallback to title only
	var query string
	if cleanArtist != "" {
		query = cleanTitle + " " + cleanArtist
	} else {
		query = cleanTitle
	}

	// Step 1: search to get song ID
	form := url.Values{}
	form.Set("s", query)
	form.Set("limit", "5")
	form.Set("type", "1")
	form.Set("offset", "0")

	searchURL := "https://music.163.com/api/search/get"
	req, err := http.NewRequestWithContext(ctx, "POST", searchURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", fmt.Errorf("netease search req: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36")

	resp, err := p.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("netease search: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return "", fmt.Errorf("netease search status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return "", fmt.Errorf("netease search read: %w", err)
	}

	var search neteaseSearchResult
	if err := json.Unmarshal(body, &search); err != nil {
		return "", fmt.Errorf("netease search decode: %w", err)
	}

	if search.Code != 200 || len(search.Result.Songs) == 0 {
		return "", fmt.Errorf("netease no results for %q", query)
	}

	// Pick first result — NetEase ordering is relevance-based, so this is usually the best match
	songID := search.Result.Songs[0].ID
	if songID == 0 {
		return "", fmt.Errorf("netease empty song id")
	}

	// Step 2: fetch lyrics by song ID
	lyricURL := "https://music.163.com/api/song/lyric?os=pc&id=" + strconv.FormatInt(songID, 10) + "&lv=-1&kv=-1&tv=-1"
	lrcReq, err := http.NewRequestWithContext(ctx, "GET", lyricURL, nil)
	if err != nil {
		return "", fmt.Errorf("netease lyric req: %w", err)
	}
	lrcReq.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36")

	lrcResp, err := p.client.Do(lrcReq)
	if err != nil {
		return "", fmt.Errorf("netease lyric fetch: %w", err)
	}
	defer lrcResp.Body.Close()

	if lrcResp.StatusCode != 200 {
		return "", fmt.Errorf("netease lyric status %d", lrcResp.StatusCode)
	}

	lrcBody, err := io.ReadAll(io.LimitReader(lrcResp.Body, 256*1024))
	if err != nil {
		return "", fmt.Errorf("netease lyric read: %w", err)
	}

	var lyric neteaseLyricResp
	if err := json.Unmarshal(lrcBody, &lyric); err != nil {
		return "", fmt.Errorf("netease lyric decode: %w", err)
	}

	lrc := strings.TrimSpace(lyric.LRC.Lyric)
	// Filter out the "暂无歌词" placeholder NetEase returns when no lyric exists
	if lrc == "" || strings.Contains(lrc, "暂无歌词") && len(lrc) < 30 {
		return "", fmt.Errorf("netease: empty or placeholder lyric")
	}

	return lrc, nil
}