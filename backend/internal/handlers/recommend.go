package handlers

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"songloft/internal/database"
	"songloft/internal/jsplugin"
	"songloft/internal/models"

	"github.com/go-chi/chi/v5"
)

// ============================================================
// streamCache — short-TTL in-memory cache for stream URLs.
//
// Why: netease outer-URL 302 redirects expire ~5 minutes. Without
// caching, repeated clicks on the same song from a toplist would each
// re-resolve and might 410. A 30-second cache covers the realistic
// "click → skip → click again" window for the same song within the
// same session, while still keeping memory bounded.
//
// Locking: single mutex, no sharding — toplist fan-out is at most ~10
// plugins × ~20 songs = 200 entries, way under contention concerns.
// ============================================================
type streamCacheEntry struct {
	streamURL string
	expiresAt int64 // unix seconds
}

var (
	streamCacheMu sync.RWMutex
	streamCache   = make(map[string]streamCacheEntry)
)

const streamCacheTTL = 30 * time.Second

func streamCacheGet(key string) (string, int64, bool) {
	streamCacheMu.RLock()
	defer streamCacheMu.RUnlock()
	e, ok := streamCache[key]
	if !ok {
		return "", 0, false
	}
	if e.expiresAt < time.Now().Unix() {
		return "", 0, false
	}
	return e.streamURL, e.expiresAt, true
}

func streamCacheSet(key, url string, expiresAt int64) {
	streamCacheMu.Lock()
	defer streamCacheMu.Unlock()
	streamCache[key] = streamCacheEntry{streamURL: url, expiresAt: expiresAt}
}

// ============================================================
// RecommendHandler — 本地推荐（基于本地歌曲库）
// ============================================================

// RecommendHandler 从本地歌曲库生成推荐数据，不依赖外部服务（xiaomusic / JS plugin）。
type RecommendHandler struct {
	songRepo *database.SongRepository
}

// NewRecommendHandler 创建一个仅需 SongRepository 的推荐 handler。
func NewRecommendHandler(songRepo *database.SongRepository) *RecommendHandler {
	return &RecommendHandler{songRepo: songRepo}
}

// RegisterRoutes 注册推荐相关路由到指定的 Router 上。
// 路径前缀固定为 /jsplugins/recommend，与 frontend recommendApi.ts 一致。
// 必须注册在 /api/v1 Route group 内。
func (h *RecommendHandler) RegisterRoutes(r chi.Router) {
	r.Get("/jsplugin/recommend/health", h.handleHealth)
	r.Get("/jsplugin/recommend/metrics", h.handleMetrics)
	r.Post("/jsplugin/recommend/onboarding", h.handleOnboarding)
}


// RegisterRoutesOnRoot 喺 root-level router 注册完整路径（绕过 catch-all middleware）。
// 用于解决 chi Router auth middleware 误拦截 recommend 公共路由嘅问题。
func (h *RecommendHandler) RegisterRoutesOnRoot(r chi.Router) {
	r.Get("/api/v1/jsplugin/recommend/health", h.handleHealth)
	r.Get("/api/v1/jsplugin/recommend/metrics", h.handleMetrics)
	r.Post("/api/v1/jsplugin/recommend/onboarding", h.handleOnboarding)
}

// pickRecommendSongs 从 songRepo 中随机选取最多 count 首本地歌曲。
// 优先选取 type='local' 的歌曲（已扫描入库的本地文件），
// 如果数量不足则从所有歌曲中补充。
func (h *RecommendHandler) pickRecommendSongs(ctx context.Context, count int) ([]*models.Song, error) {
	// 先尝试从本地歌曲中随机选取
	localFilter := &database.SongFilter{Type: "local"}

	allLocal, err := h.songRepo.List(ctx, localFilter)
	if err != nil {
		return nil, err
	}

	if len(allLocal) <= count {
		return allLocal, nil
	}

	// Fisher-Yates partial shuffle：仅洗牌前 count 个元素
	n := len(allLocal)
	for i := range count {
		j := i + rand.Intn(n-i)
		allLocal[i], allLocal[j] = allLocal[j], allLocal[i]
	}
	return allLocal[:count], nil
}

// ============================================================
// DTOs
// ============================================================

// DailyPickResponse 每日推荐响应
type DailyPickResponse struct {
	Date       string                        `json:"date"`
	Buckets    map[string][]RecommendSongDTO `json:"buckets"`
	Total      int                           `json:"total"`
	SourceMix  SourceMixDTO                  `json:"source_mix"`
	IsDegraded bool                          `json:"is_degraded"`
}

// RecommendSongDTO 推荐歌曲
type RecommendSongDTO struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Artist   string `json:"artist"`
	Album    string `json:"album"`
	Duration int    `json:"duration"`
	Artwork  string `json:"artwork,omitempty"`
	URL      string `json:"url,omitempty"`      // 播放链接（在线歌曲）
	Source   string `json:"source"`             // "local" 或 "online"
	Language string `json:"language"`
	Platform string `json:"platform,omitempty"` // 来源平台（如 "netease"）
}

// SourceMixDTO 来源分布
type SourceMixDTO struct {
	Local  int `json:"local"`
	Online int `json:"online"`
}

// GuessPickResponse 猜你喜欢响应
type GuessPickResponse struct {
	Songs          []RecommendSongDTO `json:"songs"`
	Total          int                `json:"total"`
	ColdStartLevel int                `json:"cold_start_level"`
}

// HealthResponse 推荐功能健康度
type RecommendHealthResponse struct {
	Ok     bool     `json:"ok"`
	Issues []string `json:"issues"`
	Ts     int64    `json:"ts"`
}

// MetricsResponse 推荐指标
type RecommendMetricsResponse struct {
	Date          string `json:"date"`
	PlayThrough   int    `json:"play_through_rate"`
	SkipRate      int    `json:"skip_rate"`
	CollectCount  int    `json:"collect_count"`
	NegativeCount int    `json:"negative_count"`
	RefreshCount  int    `json:"refresh_count"`
}

func toRecommendSongDTO(song *models.Song) RecommendSongDTO {
	dto := RecommendSongDTO{
		ID:       formatSongID(song.ID),
		Title:    song.Title,
		Artist:   song.Artist,
		Album:    song.Album,
		Duration: int(song.Duration),
		Source:   "local",
	}
	if song.CoverURL != "" {
		dto.Artwork = song.CoverURL
	}
	return dto
}

// formatSongID 将 int64 ID 格式化为字符串，供前端使用。
func formatSongID(id int64) string {
	return time.Now().Format("20060102") + "-" + itoa(int(id))
}

// itoa 简易 int to string
func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	s := ""
	for n > 0 {
		s = string(rune('0'+n%10)) + s
		n /= 10
	}
	return s
}

// writeJSON 封装 JSON 响应写入
func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// handleDaily 返回今日推荐歌单（随机抽取10首本地歌曲）
func (h *RecommendHandler) handleDaily(w http.ResponseWriter, r *http.Request) {
	songs, err := h.pickRecommendSongs(r.Context(), 10)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "获取推荐歌曲失败"})
		return
	}

	// 按语言分类到 buckets
	buckets := map[string][]RecommendSongDTO{}
	for _, song := range songs {
		lang := guessLang(song)
		buckets[lang] = append(buckets[lang], toRecommendSongDTO(song))
	}

	resp := DailyPickResponse{
		Date:       time.Now().Format("2006-01-02"),
		Buckets:    buckets,
		Total:      len(songs),
		SourceMix:  SourceMixDTO{Local: len(songs), Online: 0},
		IsDegraded: len(songs) < 10,
	}
	writeJSON(w, http.StatusOK, resp)
}

// handleGuess 返回"猜你喜欢"歌曲（随机5首）
func (h *RecommendHandler) handleGuess(w http.ResponseWriter, r *http.Request) {
	songs, err := h.pickRecommendSongs(r.Context(), 5)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "获取猜你喜欢歌曲失败"})
		return
	}

	dtos := make([]RecommendSongDTO, 0, len(songs))
	for _, song := range songs {
		dtos = append(dtos, toRecommendSongDTO(song))
	}

	resp := GuessPickResponse{
		Songs:          dtos,
		Total:          len(dtos),
		ColdStartLevel: 1,
	}
	writeJSON(w, http.StatusOK, resp)
}

// handleHistory 返回历史推荐（当前返回空列表）
func (h *RecommendHandler) handleHistory(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, []string{})
}

// handleDailyStream 返回歌曲流 URL（仅返回空占位）
func (h *RecommendHandler) handleDailyStream(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "在线流播放暂不支持"})
}

// handleNegative 标记不感兴趣（空操作，仅返回 OK）
func (h *RecommendHandler) handleNegative(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"ok": "true"})
}

// handleCollect 收藏歌曲（空操作，仅返回 OK）
func (h *RecommendHandler) handleCollect(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"ok": "true"})
}

// handleHealth 返回推荐功能健康度（始终 OK）
func (h *RecommendHandler) handleHealth(w http.ResponseWriter, r *http.Request) {
	resp := RecommendHealthResponse{
		Ok:     true,
		Issues: []string{},
		Ts:     time.Now().Unix(),
	}
	writeJSON(w, http.StatusOK, resp)
}

// handleMetrics 返回推荐指标（返回空数据）
func (h *RecommendHandler) handleMetrics(w http.ResponseWriter, r *http.Request) {
	resp := RecommendMetricsResponse{
		Date: time.Now().Format("2006-01-02"),
	}
	writeJSON(w, http.StatusOK, resp)
}

// handleOnboarding 完成推荐偏好设置
func (h *RecommendHandler) handleOnboarding(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// guessLang 根据歌曲标题/艺术家/专辑名猜测语言。
func guessLang(song *models.Song) string {
	text := song.Title + song.Artist + song.Album
	for _, r := range text {
		switch {
		case r >= 0x4e00 && r <= 0x9fff:
			return "zh"
		case r >= 0x3040 && r <= 0x30ff:
			return "ja"
		case r >= 0xac00 && r <= 0xd7af:
			return "ko"
		default:
			continue
		}
	}
	return "en" // 默认英文
}

// ============================================================
// OnlineRecommendHandler — 在线排行榜推荐（通过 JS Plugin Engine）
// ============================================================

// OnlineRecommendHandler 通过 JS Plugin Manager 调用 recommend-hot 插件，
// 获取网易云音乐排行榜数据。
type OnlineRecommendHandler struct {
	pluginManager *jsplugin.Manager
}

// NewOnlineRecommendHandler 创建一个在线推荐 handler。
func NewOnlineRecommendHandler(pluginManager *jsplugin.Manager) *OnlineRecommendHandler {
	return &OnlineRecommendHandler{pluginManager: pluginManager}
}

// RegisterRoutes 注册在线排行榜端点。
func (h *OnlineRecommendHandler) RegisterRoutes(r chi.Router) {
	r.Get("/jsplugin/recommend/toplists", h.handleGetTopLists)
	r.Get("/jsplugin/recommend/toplist/{id}", h.handleGetTopListDetail)
	// 兼容 aggregated handler 嘅双段 URL（plugin + id）— frontend 新代码用呢个
	r.Get("/jsplugin/recommend/toplist/{plugin}/{id}", h.handleGetTopListDetailByPlugin)
	// 解析 stream URL — frontend playSong fallback 用
	r.Get("/jsplugin/recommend/daily/stream/{songId}", h.handleGetDailyStream)
	// 歌词代理 — 绕过浏览器 CORS 限制
	r.Get("/lyric/proxy", h.handleLyricProxy)
}


// RegisterRoutesOnRoot 喺 root-level router 注册完整路径（绕过 catch-all middleware）。
func (h *OnlineRecommendHandler) RegisterRoutesOnRoot(r chi.Router) {
	r.Get("/api/v1/jsplugin/recommend/toplists", h.handleGetTopLists)
	r.Get("/api/v1/jsplugin/recommend/toplist/{id}", h.handleGetTopListDetail)
	r.Get("/api/v1/jsplugin/recommend/toplist/{plugin}/{id}", h.handleGetTopListDetailByPlugin)
	r.Get("/api/v1/jsplugin/recommend/daily/stream/{songId}", h.handleGetDailyStream)
	r.Get("/api/v1/lyric/proxy", h.handleLyricProxy)
}

// handleGetTopLists 返回排行榜列表。
// Fan-out 全部 active 音乐源插件嘅 GET /toplists 端点，聚合返回。
// 之前 hardcode `"recommend-hot"` 一个 plugin，导致元力/碳酸等已安装插件
// 嘅榜单唔会出现喺前端"排行榜"页面入面。
//
	// 2026-07-19: debug=1 support for fan-out troubleshooting (cache-bust: v2)
// 显示每个被跳过嘅 plugin 嘅 exact reason，方便排查为何 fan-out 失败。
func (h *OnlineRecommendHandler) handleGetTopLists(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	plugins := h.pluginManager.ListActive()

	debug := r.URL.Query().Get("debug") == "1"

	type pluginTopLists struct {
		Plugin string          `json:"plugin"`
		Data   json.RawMessage `json:"data"`
	}
	var all []pluginTopLists
	var skipped []string
	for _, p := range plugins {
		statusCode, _, body, err := h.pluginManager.InvokeHTTP(ctx, p.EntryPath, "GET", "/toplists", nil, nil)
		if err != nil || statusCode != http.StatusOK || len(body) == 0 {
			// 2026-07-17: 加 debug log，之前 silently skip 调试太难
			reason := "unknown"
			switch {
			case err != nil:
				reason = "err=" + err.Error()
			case statusCode != http.StatusOK:
				reason = fmt.Sprintf("status=%d", statusCode)
			case len(body) == 0:
				reason = "empty body"
			}
			skipped = append(skipped, fmt.Sprintf("%s(entry=%s,%s)", p.Name, p.EntryPath, reason))
			continue
		}
		var extracted json.RawMessage
		var wrapper struct {
			Data json.RawMessage `json:"data"`
		}
		if json.Unmarshal(body, &wrapper) == nil && len(wrapper.Data) > 0 {
			extracted = wrapper.Data
		} else {
			extracted = body
		}
		all = append(all, pluginTopLists{
			Plugin: p.Name,
			Data:   extracted,
		})
	}
	// 2026-07-17: 总係 log 一下 fan-out 结果，方便日后排查「排行榜空白」
	summary := fmt.Sprintf("toplists fan-out: %d plugins, %d with data, %d skipped", len(plugins), len(all), len(skipped))
	if len(skipped) > 0 {
		summary += " [" + strings.Join(skipped, "; ") + "]"
	}
	// 用 std log 而唔系 logger，避免循环 import；container log 仍睇得到
	log.Println("[recommend]", summary)

	if debug {
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"data":    all,
			"skipped": skipped,
			"summary": summary,
		})
		return
	}

	if len(all) == 0 {
		writeJSON(w, http.StatusOK, map[string]interface{}{"data": []interface{}{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"data": all})
}

// handleGetTopListDetail 返回某排行榜的歌曲列表。
// 调用 recommend-hot 插件的 GET /toplist/:id?page=1 端点。
//
// 保留旧路由 `/jsplugin/recommend/toplist/{id}` 向后兼容。新代码应用
// `/jsplugin/recommend/toplist/{plugin}/{id}` 双段路径。
func (h *OnlineRecommendHandler) handleGetTopListDetail(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	page := r.URL.Query().Get("page")
	if page == "" {
		page = "1"
	}

	query := url.Values{}
	query.Set("page", page)

	ctx := r.Context()
	path := "/toplist/" + id
	statusCode, _, body, err := h.pluginManager.InvokeHTTP(ctx, "recommend-hot", "GET", path, query, nil)
	if err != nil || statusCode != 200 {
		writeJSON(w, http.StatusOK, map[string]interface{}{"isEnd": true, "musicList": []interface{}{}})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(body)
}

// handleGetTopListDetailByPlugin 双段 URL 处理：{plugin}/{id}。
// 修复 frontend `pluginDisplayToEntry` mapping 之前漏咗"元力榜单"嘅问题：
// 即使前端 send 错 display name 嚟做 entry path，只要嗰 plugin 已安装并
// 有 GET /toplist/{id} 端点，仍然可以正确解析。
func (h *OnlineRecommendHandler) handleGetTopListDetailByPlugin(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	pluginEntryPath := chi.URLParam(r, "plugin")
	pluginEntryPath = h.resolvePluginEntryPath(pluginEntryPath)
	listID := chi.URLParam(r, "id")

	if pluginEntryPath == "" || listID == "" {
		writeJSON(w, http.StatusOK, map[string]interface{}{"isEnd": true, "musicList": []interface{}{}})
		return
	}

	page := r.URL.Query().Get("page")
	if page == "" {
		page = "1"
	}
	query := url.Values{}
	query.Set("page", page)

	path := "/toplist/" + listID
	statusCode, _, body, err := h.pluginManager.InvokeHTTP(ctx, pluginEntryPath, "GET", path, query, nil)
	if err != nil || statusCode != http.StatusOK {
		writeJSON(w, http.StatusOK, map[string]interface{}{"isEnd": true, "musicList": []interface{}{}})
		return
	}
	// Story 1 修复：enrich=1 时注入 artwork / lyric_url / stream URL
	if r.URL.Query().Get("enrich") == "1" {
		body = enrichTopListSongsWithStreamURL(body)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(body)
}

// handleGetDailyStream 解析一个 online song 嘅可播放 stream URL。
//
// 解析策略：
//  1. 30 秒 in-memory cache（同一首歌 30 秒内重复请求复用，避免 netease
//     outer-URL 5 分钟过期窗口内嘅 410）
//  2. 根据 platform 直接构造 URL（无 5 分钟失效窗口）：
//     - netease / online + 纯数字 id → netease outer URL
//     - kuwo + 纯数字 id → kuwo anti.s CDN URL
//     - qq → 第三方 jsososo proxy
//     - itunes-hk → strip "itunes-hk-" 前缀
//     - kugou → 暂无直接 URL scheme，fallthrough 到 plugin fan-out
//  3. 否则 fan-out 全部 active 插件，尝试调 GET /song/url?id={songId}
//     （如果 plugin 实现咗呢个 endpoint）
//  4. 全部失败 → return empty stream_url，frontend 会显示「无法获取播放链接」
//
// Query params:
//   - platform (optional): hint 平台 (netease / itunes-hk / qq / etc.)
//   - plugin   (optional): hint 插件 entry path (跳过 fan-out)
func (h *OnlineRecommendHandler) handleGetDailyStream(w http.ResponseWriter, r *http.Request) {
	songID := chi.URLParam(r, "songId")
	if songID == "" {
		writeJSON(w, http.StatusOK, map[string]interface{}{"stream_url": "", "expires_at": 0})
		return
	}

	platform := r.URL.Query().Get("platform")

	// 快速路径：已知 platform 直接构造 URL，避免 plugin fan-out（plugins 没有 /song/url endpoint）
	if url := quickResolveByPlatform(songID, platform); url != "" {
		expiresAt := time.Now().Add(4 * time.Minute).Unix()
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"stream_url":  url,
			"expires_at": expiresAt,
			"lyric_url":   quickLyricURL(songID, platform),
		})
		return
	}

	hintPlugin := r.URL.Query().Get("plugin")
	cacheKey := hintPlugin + "|" + platform + "|" + songID

	// 1. cache hit
	if url, exp, ok := streamCacheGet(cacheKey); ok {
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"stream_url": url,
			"expires_at": exp,
			"lyric_url":  quickLyricURL(songID, platform),
		})
		return
	}

	ctx := r.Context()
	resolved, expiresAt := resolveStreamURL(ctx, h.pluginManager, songID, platform, hintPlugin)

	if resolved != "" {
		streamCacheSet(cacheKey, resolved, expiresAt)
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"stream_url": resolved,
		"expires_at": expiresAt,
		"lyric_url":  quickLyricURL(songID, platform),
	})
}

// quickResolveByPlatform 根据已知的 platform → URL scheme 直接构造 stream URL。
// 返回空串表示该 platform 没有直接 URL scheme（kugou 或未知平台），需要走 fan-out。
// netease 历史逻辑：纯数字 id 且 platform 为空或 "netease"/"online" 才走此捷径，
// 避免 itunes-hk 之类有数字 id 但非 netease 的歌曲被误判。
func quickResolveByPlatform(songID, platform string) string {
	switch platform {
	case "netease", "online", "":
		if isNumeric(songID) {
			return fmt.Sprintf("https://music.163.com/song/media/outer/url?id=%s.mp3", songID)
		}
		return ""
	case "kuwo":
		// kuwo rid 是纯数字；即使有些边界情况不是纯数字，anti.s 端点也接受
		return fmt.Sprintf("https://antiserver.kuwo.cn/anti.s?format=mp3&rid=%s&type=convert_url", songID)
	case "qq":
		// qq need two-step API (songid→songmid→vkey), not a simple URL template.
		// Handled by tryQQStreamURL in resolveStreamURL.
		return ""
	case "itunes-hk":
		if strings.HasPrefix(songID, "itunes-hk-") {
			return strings.TrimPrefix(songID, "itunes-hk-")
		}
		// 兼容旧格式（已经是裸 URL）
		return songID
	case "kugou":
		// kugou hash → play URL 需要加盐 MD5 验证，无直接 URL scheme
		return ""
	default:
		return ""
	}
}

// resolveStreamURL 核心解析逻辑。返回 stream URL + expiresAt (unix seconds)。
// expiresAt 总係 ≤ now+5min（netease outer URL 实际有效期）。
func resolveStreamURL(
	ctx context.Context,
	pm *jsplugin.Manager,
	songID, platform, hintPlugin string,
) (string, int64) {
	now := time.Now().Unix()
	maxExpiry := now + 300 // 5 分钟 hard cap，避免 cache entry 锁死更耐

	// 2. 快速路径：根据 platform 直接构造 URL（无 5 分钟失效窗口）
	if url := quickResolveByPlatform(songID, platform); url != "" {
		return url, now + 60 // 60s 内尝试，过期 frontend 会再请求
	}

	// 2b. QQ 两段式 API：songid → songmid → vkey → stream URL
	if platform == "qq" {
		if url := tryQQStreamURL(ctx, songID); url != "" {
			return url, now + 300
		}
	}

	// 3. fan-out 尝试 plugin 嘅 /song/url endpoint
	plugins := pm.ListActive()
	if hintPlugin != "" {
		// 优先 hint plugin
		for _, p := range plugins {
			if p.EntryPath == hintPlugin {
				if url := tryPluginSongURL(ctx, pm, p.EntryPath, songID, platform); url != "" {
					return url, now + 300
				}
				break
			}
		}
	}
	for _, p := range plugins {
		if hintPlugin != "" && p.EntryPath == hintPlugin {
			continue // already tried
		}
		if url := tryPluginSongURL(ctx, pm, p.EntryPath, songID, platform); url != "" {
			return url, now + 300
		}
	}

	// 4. 全部失败
	_ = maxExpiry
	return "", 0
}

// tryPluginSongURL 尝试调 plugin `GET /song/url?id={songID}` 拿到 stream URL。
// 兼容多种 response shape：{"url":"..."} / {"data":{"url":"..."}} / 直接返 string
func tryPluginSongURL(ctx context.Context, pm *jsplugin.Manager, entryPath, songID, platform string) string {
	q := url.Values{}
	q.Set("id", songID)
	if platform != "" {
		q.Set("platform", platform)
	}
	statusCode, _, body, err := pm.InvokeHTTP(ctx, entryPath, "GET", "/song/url", q, nil)
	if err != nil || statusCode != http.StatusOK || len(body) == 0 {
		return ""
	}
	var wrapper struct {
		URL string `json:"url"`
		Data struct {
			URL string `json:"url"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &wrapper) == nil {
		if wrapper.URL != "" {
			return wrapper.URL
		}
		if wrapper.Data.URL != "" {
			return wrapper.Data.URL
		}
	}
	// 也可能直接返 "https://..." 字符串
	s := strings.TrimSpace(string(body))
	if strings.HasPrefix(s, "http") {
		// 去掉外层 JSON 包装如有
		if strings.HasPrefix(s, "\"") {
			var str string
			if json.Unmarshal(body, &str) == nil {
				return str
			}
		}
		return s
	}
	return ""
}

// quickLyricURL returns a public lyric endpoint URL for known platforms.
// Returns empty string when platform doesn't have a known public lyric
// source (frontend will gracefully degrade to "no lyric" state).
//
// 2026-07-28: Extended to support kuwo/qq/kugou via backend proxy.
// Returns backend proxy paths instead of direct external URLs to avoid
// browser CORS issues.
func quickLyricURL(songID, platform string) string {
	switch platform {
	case "netease", "online", "":
		if isNumeric(songID) {
			return fmt.Sprintf("/api/v1/lyric/proxy?platform=netease&id=%s", songID)
		}
		return ""
	case "kuwo", "kw":
		if isNumeric(songID) {
			return fmt.Sprintf("/api/v1/lyric/proxy?platform=kuwo&id=%s", songID)
		}
		return ""
	case "qq", "tencent":
		if isNumeric(songID) {
			return fmt.Sprintf("/api/v1/lyric/proxy?platform=qq&id=%s", songID)
		}
		return ""
	case "kugou", "kg":
		// 酷狗：使用 hash 值（非数字），公开 krcs.kugou.com API
		return fmt.Sprintf("/api/v1/lyric/proxy?platform=kugou&id=%s", songID)
	case "wy", "wangyi":
		// 网易云音乐（私有域名走 mfadapter）：
		// 无公开直连 API，让 frontend 走 Story 4 的 jsplugin/lyric 端点
		// （带 plugin hint，carbonate 等有 getLyric export 的 plugin 处理）。
		// 返空，frontend 会自动 fallback 到 mfadapter 路由。
		return ""
	default:
		return ""
	}
}

// handleLyricProxy proxies lyric requests to external music platforms.
// This avoids browser CORS issues when fetching lyrics from kuwo/qq/kugou APIs.
// GET /api/v1/lyric/proxy?platform=kuwo&id=123
func (h *OnlineRecommendHandler) handleLyricProxy(w http.ResponseWriter, r *http.Request) {
	platform := r.URL.Query().Get("platform")
	songID := r.URL.Query().Get("id")
	if platform == "" || songID == "" {
		http.Error(w, "missing platform or id", http.StatusBadRequest)
		return
	}

	// 2026-07-29: ctx 提前定义，qq case 在 switch 内 return 前要用 tryQQLyric(ctx, ...)
	ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
	defer cancel()

	var externalURL string
	switch platform {
	case "netease":
		externalURL = "https://music.163.com/api/song/lyric?os=pc&id=" + songID + "&lv=-1&tv=-1"
	case "kuwo":
		// 2026-07-30: kuwo openapi 返 lrclist 数组（time+lineLyric），需转 LRC 文本
		lyricData, kwerr := tryKuwoLyric(ctx, songID)
		if kwerr != nil || lyricData == "" {
			log.Printf("[lyric proxy] kuwo lyric failed id=%s error=%v", songID, kwerr)
			http.Error(w, "lyric fetch failed", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Write([]byte(lyricData))
		return
	case "qq":
		// 2026-07-29: QQ 前端传过来的是 songid（数字），需要先 songid->songmid 再 lyric。
		lyricData, qerr := tryQQLyric(ctx, songID)
		if qerr != nil || lyricData == "" {
			log.Printf("[lyric proxy] qq lyric failed id=%s error=%v", songID, qerr)
			http.Error(w, "lyric fetch failed", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Write([]byte(lyricData))
		return
	case "kugou":
		// 2026-07-30: kugou 歌词需要两步：search -> download，base64 decode
		lyricData, kerr := tryKugouLyric(ctx, songID)
		if kerr != nil || lyricData == "" {
			log.Printf("[lyric proxy] kugou lyric failed id=%s error=%v", songID, kerr)
			http.Error(w, "lyric fetch failed", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Write([]byte(lyricData))
		return
	default:
		http.Error(w, "unsupported platform", http.StatusBadRequest)
		return
	}

	req, err := http.NewRequestWithContext(ctx, "GET", externalURL, nil)
	if err != nil {
		http.Error(w, "failed to create request", http.StatusInternalServerError)
		return
	}

	// QQ Music requires a Referer header
	if platform == "qq" {
		req.Header.Set("Referer", "https://y.qq.com/")
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Printf("[lyric proxy] fetch failed platform=%s id=%s error=%v", platform, songID, err)
		http.Error(w, "lyric fetch failed", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		http.Error(w, "failed to read lyric response", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Write(body)
}

// tryQQLyric 解析 QQ 音乐歌词。
//
// 前端 / lyric proxy 传入的 id 是 songid（纯数字），但 QQ lyric API 要 songmid。
// 流程：
//  1. GET https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songid={id}&format=json&platform=h5
//     -> data[0].mid（songmid）
//  2. GET https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid={mid}&format=json&nobase64=1
//     -> 返回 jsonp callback(...) 包住 json；用 regex 抽 json，parse 取 lyric / trans
//  3. 返回 {"lyric":"<LRC>","trans":"<LRC>"} 的 JSON 字符串给前端解析
//     （前端 NowPlayingOnline 已能解析 JSON.lyric 字段或 raw LRC）。
//
// 任一步骤失败返回空，caller setStatus 502。
func tryQQLyric(ctx context.Context, songID string) (string, error) {
	if songID == "" {
		return "", fmt.Errorf("empty songID")
	}
	client := &http.Client{Timeout: 6 * time.Second}

	// step 1: songid -> songmid
	step1URL := "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songid=" + url.QueryEscape(songID) + "&format=json&platform=h5"
	req1, err := http.NewRequestWithContext(ctx, "GET", step1URL, nil)
	if err != nil {
		return "", err
	}
	req1.Header.Set("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15")
	req1.Header.Set("Referer", "https://y.qq.com/")
	resp1, err := client.Do(req1)
	if err != nil {
		return "", err
	}
	defer resp1.Body.Close()
	body1, _ := io.ReadAll(resp1.Body)
	if len(body1) == 0 {
		return "", fmt.Errorf("empty step1 body")
	}
	var step1 struct {
		Code int `json:"code"`
		Data []struct {
			Mid string `json:"mid"`
		} `json:"data"`
	}
	s1json := stripJSONP(string(body1))
	if json.Unmarshal([]byte(s1json), &step1) != nil || step1.Code != 0 || len(step1.Data) == 0 {
		return "", fmt.Errorf("step1 parse failed")
	}
	songMid := step1.Data[0].Mid
	if songMid == "" {
		return "", fmt.Errorf("empty songMid")
	}

	// step 2: songmid -> lyric
	step2URL := "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=" + url.QueryEscape(songMid) + "&format=json&nobase64=1"
	req2, err := http.NewRequestWithContext(ctx, "GET", step2URL, nil)
	if err != nil {
		return "", err
	}
	req2.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	req2.Header.Set("Referer", "https://y.qq.com/")
	resp2, err := client.Do(req2)
	if err != nil {
		return "", err
	}
	defer resp2.Body.Close()
	body2, _ := io.ReadAll(resp2.Body)
	if len(body2) == 0 {
		return "", fmt.Errorf("empty step2 body")
	}

	var step2 struct {
		Code  int    `json:"code"`
		Lyric string `json:"lyric"`
		Trans string `json:"trans"`
	}
	s2json := stripJSONP(string(body2))
	if json.Unmarshal([]byte(s2json), &step2) != nil {
		return "", fmt.Errorf("step2 unmarshal failed: %s", s2json[:min(len(s2json), 200)])
	}
	if step2.Code != 0 {
		return "", fmt.Errorf("step2 code=%d retcode body: %s", step2.Code, s2json[:min(len(s2json), 200)])
	}
	if step2.Lyric == "" {
		return "", fmt.Errorf("no lyric field")
	}

	out := struct {
		Lyric string `json:"lyric"`
		Trans string `json:"trans"`
	}{Lyric: step2.Lyric, Trans: step2.Trans}
	b, _ := json.Marshal(out)
	return string(b), nil
}

// tryKuwoLyric 解析酷我歌词。
//
// 流程（2026-07-30 实测）：
//  1. GET https://www.kuwo.cn/openapi/v1/www/lyric/getlyric?musicId={id}
//     -> data.lrclist: [{time:"12.57", lineLyric:"..."}]
//  2. 把 lrclist 转成标准 LRC 文本: [mm:ss.xx]<line>
//  3. 返回 LRC 原文（前端 NowPlayingOnline 已能解析 raw LRC）
//
// 无需 secret/cookie，UA+Referer 即可。
func tryKuwoLyric(ctx context.Context, songID string) (string, error) {
	if songID == "" {
		return "", fmt.Errorf("empty songID")
	}
	client := &http.Client{Timeout: 6 * time.Second}

	lyricURL := "https://www.kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=" + url.QueryEscape(songID)
	req, err := http.NewRequestWithContext(ctx, "GET", lyricURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	req.Header.Set("Referer", "https://www.kuwo.cn/")
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if len(body) == 0 {
		return "", fmt.Errorf("empty body")
	}

	var result struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
		Data struct {
			LrcList []struct {
				Time       string `json:"time"`
				LineLyric string `json:"lineLyric"`
			} `json:"lrclist"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &result) != nil || result.Code != 200 {
		return "", fmt.Errorf("parse failed: %s", string(body[:min(len(body), 200)]))
	}

	// 把 lrclist 转成 LRC: [mm:ss.xx]<lineLyric>
	var b strings.Builder
	for _, line := range result.Data.LrcList {
		// time 是字符串形式的秒数，如 "12.57"
		t, err := strconv.ParseFloat(line.Time, 64)
		if err != nil {
			// 解析失败的行直接跳过时间戳
			b.WriteString(line.LineLyric)
			b.WriteString("\n")
			continue
		}
		minutes := int(t) / 60
		seconds := t - float64(minutes*60)
		b.WriteString(fmt.Sprintf("[%02d:%05.2f]%s\n", minutes, seconds, line.LineLyric))
	}
	return b.String(), nil
}

// tryKugouLyric 解析酷狗歌词。
//
// 流程（2026-07-30 实测）：
//  1. GET https://krcs.kugou.com/search?ver=1&man=yes&client=pc&hash={hash}
//     -> candidates[0].id, candidates[0].accesskey
//  2. GET https://krcs.kugou.com/download?ver=1&client=pc&id={id}&accesskey={key}&fmt=lrc&charset=utf8
//     -> content 字段是 base64 编码的 LRC 文本
//  3. base64 decode -> 返回 LRC 原文
//
// 前端 NowPlayingOnline 已能解析 raw LRC 文本。
func tryKugouLyric(ctx context.Context, songHash string) (string, error) {
	if songHash == "" {
		return "", fmt.Errorf("empty songHash")
	}
	client := &http.Client{Timeout: 6 * time.Second}

	// step 1: search lyric by hash
	step1URL := "https://krcs.kugou.com/search?ver=1&man=yes&client=pc&hash=" + url.QueryEscape(songHash)
	req1, err := http.NewRequestWithContext(ctx, "GET", step1URL, nil)
	if err != nil {
		return "", err
	}
	req1.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	req1.Header.Set("Referer", "https://www.kugou.com/")
	resp1, err := client.Do(req1)
	if err != nil {
		return "", err
	}
	defer resp1.Body.Close()
	body1, _ := io.ReadAll(resp1.Body)
	if len(body1) == 0 {
		return "", fmt.Errorf("empty step1 body")
	}
	var step1 struct {
		Status     int `json:"status"`
		Candidates []struct {
			ID        string `json:"id"`
			AccessKey string `json:"accesskey"`
		} `json:"candidates"`
	}
	if json.Unmarshal(body1, &step1) != nil || step1.Status != 200 || len(step1.Candidates) == 0 {
		return "", fmt.Errorf("step1 parse failed: %s", string(body1[:min(len(body1), 200)]))
	}
	candidate := step1.Candidates[0]
	if candidate.ID == "" || candidate.AccessKey == "" {
		return "", fmt.Errorf("step1 empty id/accesskey")
	}

	// step 2: download lyric
	step2URL := "https://krcs.kugou.com/download?ver=1&client=pc&id=" + url.QueryEscape(candidate.ID) + "&accesskey=" + url.QueryEscape(candidate.AccessKey) + "&fmt=lrc&charset=utf8"
	req2, err := http.NewRequestWithContext(ctx, "GET", step2URL, nil)
	if err != nil {
		return "", err
	}
	req2.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	req2.Header.Set("Referer", "https://www.kugou.com/")
	resp2, err := client.Do(req2)
	if err != nil {
		return "", err
	}
	defer resp2.Body.Close()
	body2, _ := io.ReadAll(resp2.Body)
	if len(body2) == 0 {
		return "", fmt.Errorf("empty step2 body")
	}
	var step2 struct {
		Status  int    `json:"status"`
		Content string `json:"content"`
		Fmt     string `json:"fmt"`
	}
	if json.Unmarshal(body2, &step2) != nil || step2.Status != 200 || step2.Content == "" {
		return "", fmt.Errorf("step2 parse failed: %s", string(body2[:min(len(body2), 200)]))
	}

	// step 3: base64 decode
	lrcBytes, err := base64.StdEncoding.DecodeString(step2.Content)
	if err != nil {
		return "", fmt.Errorf("step2 base64 decode failed: %w", err)
	}
	return string(lrcBytes), nil
}


// stripJSONP 抽出 jsonp callback("...") 里的 JSON。
// 仅当输入明显是 JSONP（以 callback/return/某函数名加 ( 开头）才剥离，
// 否则原样返回。注意：纯 JSON 的 LRC 文本里也可能含 ( 和 )，
// 所以不能用 strings.Contains(s, "(") 判断。
func stripJSONP(s string) string {
	s = strings.TrimSpace(s)
	// JSONP 形如 callback(...) / MusicJsonCallback(...) 等，特征是以标识符加 ( 开头
	firstParen := strings.Index(s, "(")
	if firstParen <= 0 {
		return s // 没有 ( 或 ( 在首位 — 不是 JSONP
	}
	prefix := s[:firstParen]
	// 前缀必须是合法标识符（字母/下划线/数字），且不是 JSON 的 {
	if strings.HasPrefix(prefix, "{") || strings.HasPrefix(prefix, "[") {
		return s // 纯 JSON，原样返回
	}
	for _, r := range prefix {
		if !(r == '_' || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')) {
			return s // 前缀不是标识符，不是 JSONP
		}
	}
	end := strings.LastIndex(s, ")")
	if end <= firstParen {
		return s
	}
	return s[firstParen+1 : end]
}


func isNumeric(s string) bool {
	if s == "" {
		return false
	}
	_, err := strconv.ParseInt(s, 10, 64)
	return err == nil
}

// tryQQStreamURL 两段式解析 QQ 音乐 play URL。
//
// 背景：原 `https://api.qq.jsososo.com/song/url?id=...` 第三方 proxy 已死
// (Could not resolve host: api.qq.jsososo.com)，2026-07-18 改用 QQ 官方 API。
//
// 流程：
//  1. GET https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songid={songID}&format=json&platform=h5
//     → data[0].mid（songmid，base36 字串如 "001Fk1hB2OWZYH"）
//  2. POST https://u.y.qq.com/cgi-bin/musicu.fcg
//     module=vkey.GetVkeyServer, method=CgiGetVkey, songmid=[mid]
//     → data.sip[0]（host，如 http://aqqmusic.tc.qq.com/）+ data.midurlinfo[0].purl
//  3. 拼接 sip[0] + purl，但 sip[0] 返 http 嘅 host 有時 403，
//     統一用 https + ws.stream.qqmusic.qq.com/ 作為 public streaming host
//     （QQ 官方 web player 用嘅 host，確認 work）。
//
// 錯誤容忍：任一步驟失敗返空，caller 會 fallback 到 fan-out / empty。
func tryQQStreamURL(ctx context.Context, songID string) string {
	if songID == "" {
		return ""
	}

	client := &http.Client{Timeout: 8 * time.Second}

	// step 1: songid → songmid
	step1URL := "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songid=" + url.QueryEscape(songID) + "&format=json&platform=h5"
	req1, err := http.NewRequestWithContext(ctx, "GET", step1URL, nil)
	if err != nil {
		return ""
	}
	req1.Header.Set("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15")
	req1.Header.Set("Referer", "https://y.qq.com/")
	resp1, err := client.Do(req1)
	if err != nil {
		return ""
	}
	defer resp1.Body.Close()
	body1, _ := io.ReadAll(resp1.Body)
	if len(body1) == 0 {
		return ""
	}

	var step1 struct {
		Code int `json:"code"`
		Data []struct {
			Mid string `json:"mid"`
		} `json:"data"`
	}
	if json.Unmarshal(body1, &step1) != nil || step1.Code != 0 || len(step1.Data) == 0 {
		return ""
	}
	songMid := step1.Data[0].Mid
	if songMid == "" {
		return ""
	}

	// step 2: songmid → vkey + purl
	// guid 用一個固定嘅 10 位數字（值唔重要，但 QQ 要長度合理）
	guid := "3977613855"
	payload := `{"req_0":{"module":"vkey.GetVkeyServer","method":"CgiGetVkey","param":{"guid":"` + guid + `","songmid":["` + songMid + `"],"songtype":[0],"uin":"0","loginflag":1,"platform":"20"}}}`
	req2, err := http.NewRequestWithContext(ctx, "POST", "https://u.y.qq.com/cgi-bin/musicu.fcg", strings.NewReader(payload))
	if err != nil {
		return ""
	}
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36")
	req2.Header.Set("Referer", "https://y.qq.com/")
	resp2, err := client.Do(req2)
	if err != nil {
		return ""
	}
	defer resp2.Body.Close()
	body2, _ := io.ReadAll(resp2.Body)
	if len(body2) == 0 {
		return ""
	}

	var step2 struct {
		Code int `json:"code"`
		Req0 struct {
			Code int `json:"code"`
			Data struct {
				Sip []string `json:"sip"`
				Midurlinfo []struct {
					Purl string `json:"purl"`
				} `json:"midurlinfo"`
			} `json:"data"`
		} `json:"req_0"`
	}
	if json.Unmarshal(body2, &step2) != nil || step2.Code != 0 || step2.Req0.Code != 0 {
		return ""
	}
	if len(step2.Req0.Data.Midurlinfo) == 0 || step2.Req0.Data.Midurlinfo[0].Purl == "" {
		return ""
	}
	purl := step2.Req0.Data.Midurlinfo[0].Purl
	// sip[0] 返嘅 host 多數係 http://aqqmusic.tc.qq.com/，直接用會 403；
	// 用 https + ws.stream.qqmusic.qq.com/ 作為 universal public streaming host。
	return "https://ws.stream.qqmusic.qq.com/" + purl
}
// resolvePluginEntryPath 将 frontend 传入嘅 plugin 标识（可能係 display name
// 如 "碳酸氢钠" / "元力榜单" / "碳酸Meting"，亦可能係 entry path 如
// "carbonate" / "yuanli-bridge"）归一化为真正嘅 entry path。
//
// 匹配策略：
//  1. entry path 精确命中（"carbonate"）→ 直接返
//  2. display name 精确命中（"碳酸氢钠"）→ 返对应 entry path
//  3. 都唔中 → 返原值（fallback 行为，等 InvokeHTTP 自己报 ErrPluginNotFound）
//
// 只考虑 status=active 嘅 plugin。返回嘅 entry path 用于后续
// h.pluginManager.InvokeHTTP(...).
func (h *OnlineRecommendHandler) resolvePluginEntryPath(query string) string {
	if query == "" {
		return query
	}
	plugins := h.pluginManager.ListActive()
	for _, p := range plugins {
		if p == nil || p.Status != jsplugin.JSPluginStatusActive {
			continue
		}
		if p.EntryPath == query {
			return p.EntryPath
		}
	}
	for _, p := range plugins {
		if p == nil || p.Status != jsplugin.JSPluginStatusActive {
			continue
		}
		if p.Name == query {
			return p.EntryPath
		}
	}
	return query
}
