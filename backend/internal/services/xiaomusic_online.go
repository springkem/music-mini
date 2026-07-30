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
	"time"

	"songloft/internal/config"
	"songloft/internal/models"
)

var ErrXiaoMusicNotConfigured = errors.New("xiaomusic-online backend not configured (set XIAOMUSIC_ONLINE_URL in .env)")

// XiaoMusicOnline is an HTTP client for the xiaomusic-online third-party
// backend. It proxies search / platform list / media-source / lyric requests.
type XiaoMusicOnline struct {
	cfg *config.AppConfig
	hc  *http.Client
}

func NewXiaoMusicOnline(cfg *config.AppConfig) *XiaoMusicOnline {
	return &XiaoMusicOnline{
		cfg: cfg,
		hc:  &http.Client{Timeout: 30 * time.Second},
	}
}

func (x *XiaoMusicOnline) baseURL() string {
	return x.cfg.XiaoMusicOnlineURL
}

func (x *XiaoMusicOnline) Available() bool {
	return x.baseURL() != ""
}

// ---- platform list ---------------------------------------------------------

// xmoJSPlugin 对应 xiaomusic-online /api/js-plugins 返回的插件对象
type xmoJSPlugin struct {
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
	// 备用字段
	Hash    string `json:"hash,omitempty"`
	Version string `json:"version,omitempty"`
}

type xmoPlatformListResponse struct {
	Success bool              `json:"success"`
	Data    map[string]string `json:"data"` // 旧 /api/platforms 返回 { "qq": "qq", ... }
	Error   string            `json:"error"`
}

// xmoJSPluginsResponse 对应 /api/js-plugins 返回的数组结构
type xmoJSPluginsResponse struct {
	Success bool           `json:"success"`
	Data    []xmoJSPlugin  `json:"data"`
	Error   string         `json:"error"`
}

func (x *XiaoMusicOnline) ListPlatforms(ctx context.Context) ([]models.OnlinePlatform, error) {
	if !x.Available() {
		return nil, ErrXiaoMusicNotConfigured
	}

	// 优先尝试 /api/js-plugins（xiaomusic-online 新接口）
	u := x.baseURL() + "/api/js-plugins?enabled_only=false"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}

	resp, err := x.hc.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == 200 {
		var body xmoJSPluginsResponse
		if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
			return nil, err
		}
		if body.Success {
			// Apply default-disabled filter
			disabledSet := map[string]bool{}
			for _, d := range x.cfg.XiaoMusicOnlineDisabled {
				disabledSet[d] = true
			}
			out := make([]models.OnlinePlatform, 0, len(body.Data))
			for _, plugin := range body.Data {
				out = append(out, models.OnlinePlatform{
					Key:     plugin.Name,
					Label:   plugin.Name,
					Enabled: !disabledSet[plugin.Name],
				})
			}
			return out, nil
		}
		return nil, errors.New(body.Error)
	}

	return nil, fmt.Errorf("xmo platforms returned %d", resp.StatusCode)
}

// ---- search ----------------------------------------------------------------

type xmoSearchResponse struct {
	Success bool               `json:"success"`
	Data    []map[string]any   `json:"data"` // raw xmo items — full payload kept as Source
	Total   int                `json:"total"`
	Error   string             `json:"error"`
}

func (x *XiaoMusicOnline) Search(ctx context.Context, keyword, plugin string, page, limit int) ([]models.OnlineSong, int, error) {
	if !x.Available() {
		return nil, 0, ErrXiaoMusicNotConfigured
	}
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	if page <= 0 {
		page = 1
	}

	q := url.Values{}
	q.Set("keyword", keyword)
	if plugin != "" {
		q.Set("plugin", plugin)
	}
	q.Set("page", fmt.Sprintf("%d", page))
	q.Set("limit", fmt.Sprintf("%d", limit))

	u := x.baseURL() + "/api/search/online?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, 0, err
	}

	resp, err := x.hc.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return nil, 0, fmt.Errorf("xmo search returned %d", resp.StatusCode)
	}

	var body xmoSearchResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, 0, err
	}
	if !body.Success {
		return nil, 0, errors.New(body.Error)
	}

	// Map raw xmo items → OnlineSong. The raw item is preserved verbatim in
	// Source so getMediaSource can forward the exact payload xmo expects.
	out := make([]models.OnlineSong, 0, len(body.Data))
	for _, raw := range body.Data {
		item := models.OnlineSong{
			Platform: getString(raw, "platform"),
			Title:    getString(raw, "title"),
			Artist:   getString(raw, "artist"),
			Album:    getString(raw, "album"),
			Duration: getInt(raw, "duration"),
			Quality:  getString(raw, "quality"),
			Artwork:  getString(raw, "artwork"),
			Source:   raw,
		}
		out = append(out, item)
	}
	return out, body.Total, nil
}

// getString reads a string field from a map[string]any, tolerating nil.
func getString(m map[string]any, key string) string {
	if v, ok := m[key]; ok {
		if s, ok := v.(string); ok {
			return s
		}
	}
	return ""
}

// getInt reads an int field from a map[string]any, tolerating float64 / nil.
func getInt(m map[string]any, key string) int {
	if v, ok := m[key]; ok {
		switch n := v.(type) {
		case float64:
			return int(n)
		case int:
			return n
		}
	}
	return 0
}

// ---- media source ----------------------------------------------------------

type xmoMediaSourceResponse struct {
	Success bool   `json:"success"`
	URL     string `json:"url"`
	Error   string `json:"error"`
}

func (x *XiaoMusicOnline) GetMediaSource(ctx context.Context, item models.OnlineSong) (string, error) {
	if !x.Available() {
		return "", ErrXiaoMusicNotConfigured
	}

	payload, err := json.Marshal(item.Source)
	if err != nil {
		return "", err
	}

	u := x.baseURL() + "/api/play/getMediaSource"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")

	// Use longer timeout for media source resolution
	hc := &http.Client{Timeout: 60 * time.Second}
	resp, err := hc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		io.Copy(io.Discard, resp.Body)
		return "", fmt.Errorf("xmo media source returned %d", resp.StatusCode)
	}

	var body xmoMediaSourceResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return "", err
	}
	if !body.Success {
		return "", errors.New(body.Error)
	}
	return body.URL, nil
}

// ---- lyric -----------------------------------------------------------------

type xmoLyricResponse struct {
	Success bool   `json:"success"`
	Lrc     string `json:"lrc"`
	Error   string `json:"error"`
}

func (x *XiaoMusicOnline) GetLyric(ctx context.Context, lrcURL string) (string, error) {
	if !x.Available() {
		return "", ErrXiaoMusicNotConfigured
	}
	q := url.Values{}
	q.Set("url", lrcURL)
	u := x.baseURL() + "/api/play/getLyric?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", err
	}

	resp, err := x.hc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return "", fmt.Errorf("xmo lyric returned %d", resp.StatusCode)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	return string(body), nil
}