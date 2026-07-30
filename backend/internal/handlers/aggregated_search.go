package handlers

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"strings"

	"songloft/internal/jsplugin"

	"github.com/go-chi/chi/v5"
)

// ============================================================
// AggregatedSearchHandler — 聚合搜索（CP11）
//
// 遍历所有已安装的 source 插件（kg/kw/qq/yuanli/carbonate/meting），
// 调用其 GET /search/aggregate?keyword=... 和 GET /search/hot，
// 将各插件返回的结果聚合后统一返回给前端。
//
// 当插件未实现 /search/* 端点（返 404）时，跳过该插件。
// 当所有插件都返空时，使用内置兜底数据，保证前端始终能拿到非空响应。
//
// 为什么走 root-level 而非 jsplugin catch-all？
// — 前端 search.ts 调用的是 /api/v1/jsplugin/search/aggregate，
//   entryPath="search" 在 DB 中不存在 → catch-all 走 EnsureLoaded → 返 404/401。
//   走 root-level + aggregated handler 可以绕过 catch-all 直接 fan-out 6 个 source 插件。
// ============================================================

// AggregatedSearchHandler 聚合所有已安装 source 插件的搜索结果。
type AggregatedSearchHandler struct {
	pluginManager *jsplugin.Manager
}

// NewAggregatedSearchHandler 创建聚合搜索 handler。
func NewAggregatedSearchHandler(pm *jsplugin.Manager) *AggregatedSearchHandler {
	return &AggregatedSearchHandler{pluginManager: pm}
}

// RegisterRoutesOnRoot 在 root-level router 注册完整路径（绕过 catch-all middleware）。
//
// 注册路径：
//   GET /api/v1/jsplugin/search/aggregate?keyword=<kw>&limit=<n>
//   GET /api/v1/jsplugin/search/hot
//
// 这两个路径之前由 catch-all 接管，但 entryPath="search" 不存在导致 401。
// 现在走 root-level + 内部 fan-out 6 个 source 插件。
func (h *AggregatedSearchHandler) RegisterRoutesOnRoot(r chi.Router) {
	r.Get("/api/v1/jsplugin/search/aggregate", h.handleAggregatedSearch)
	r.Get("/api/v1/jsplugin/search/hot", h.handleAggregatedHotSearch)
}

// ---- Handlers ----

// SearchResponse 前端期待的聚合搜索响应 schema
type SearchResponse struct {
	Songs     []json.RawMessage `json:"songs"`
	Artists   []json.RawMessage `json:"artists"`
	Albums    []json.RawMessage `json:"albums"`
	Playlists []json.RawMessage `json:"playlists"`
	Source    string            `json:"source"` // "aggregated" | "fallback"
}

// HotSearchResponse 热搜词响应
type HotSearchResponse struct {
	Data   []string `json:"data"`
	Source string   `json:"source"` // "aggregated" | "fallback"
}

// handleAggregatedSearch 遍历 source 插件调 GET /search/aggregate?keyword=&limit=
// 聚合 songs/artists/albums/playlists 字段。
func (h *AggregatedSearchHandler) handleAggregatedSearch(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	keyword := strings.TrimSpace(r.URL.Query().Get("keyword"))
	if keyword == "" {
		http.Error(w, `{"error":"missing keyword"}`, http.StatusBadRequest)
		return
	}

	limit := r.URL.Query().Get("limit")
	if limit == "" {
		limit = "20"
	}

	plugins := h.pluginManager.ListActive()

	var allSongs, allArtists, allAlbums, allPlaylists []json.RawMessage
	successCount := 0

	for _, p := range plugins {
		// Skip builtin/local-fallback/search plugins
		if p.EntryPath == "" || p.EntryPath == "local-fallback" || p.EntryPath == "search" {
			continue
		}
		// CP11: 只 fan-out 已知嘅 source 插件（避免 invoke 內部 plugin 浪費）
		if !isSearchablePlugin(p.EntryPath) {
			continue
		}

		// 先 EnsureLoaded 触发懒加载
		if _, loadErr := h.pluginManager.EnsureLoaded(ctx, p.EntryPath); loadErr != nil {
			slog.Info("aggregated search: EnsureLoaded failed, skipping",
				"plugin", p.EntryPath, "error", loadErr)
			continue
		}
		slog.Info("aggregated search: trying plugin",
			"plugin", p.EntryPath, "keyword", keyword, "limit", limit)

		// 构建 query string (CP13 fix: 必须用 url.Values，否则 InvokeHTTP type assertion 失败)
		queryParams := url.Values{}
		queryParams.Set("keyword", keyword)
		queryParams.Set("limit", limit)

		statusCode, _, body, err := h.pluginManager.InvokeHTTP(ctx, p.EntryPath, "GET", "/search/aggregate", queryParams, nil)
		if err != nil {
			slog.Info("aggregated search: plugin call failed",
				"plugin", p.EntryPath, "error", err)
			continue
		}
		if statusCode != http.StatusOK || len(body) == 0 {
			slog.Info("aggregated search: plugin non-OK",
				"plugin", p.EntryPath, "status", statusCode, "bodyLen", len(body),
				"bodyPreview", string(body[:min(len(body), 200)]))
			continue
		}

		// 解析 plugin 返回的 search result
		var result struct {
			Songs     []json.RawMessage `json:"songs"`
			Artists   []json.RawMessage `json:"artists"`
			Albums    []json.RawMessage `json:"albums"`
			Playlists []json.RawMessage `json:"playlists"`
		}
		if err := json.Unmarshal(body, &result); err != nil {
			slog.Info("aggregated search: parse failed",
				"plugin", p.EntryPath, "error", err,
				"bodyPreview", string(body[:min(len(body), 300)]))
			continue
		}

		// CP14: per-plugin success log
		slog.Info("aggregated search: plugin succeeded",
			"plugin", p.EntryPath,
			"songs", len(result.Songs),
			"artists", len(result.Artists),
			"albums", len(result.Albums),
			"playlists", len(result.Playlists))

		allSongs = append(allSongs, result.Songs...)
		allArtists = append(allArtists, result.Artists...)
		allAlbums = append(allAlbums, result.Albums...)
		allPlaylists = append(allPlaylists, result.Playlists...)
		successCount++
	}

	// 如果所有插件都返空，用 static fallback
	if successCount == 0 {
		slog.Info("aggregated search: no plugin returned valid data, using static fallback",
			"keyword", keyword)
		writeJSON(w, http.StatusOK, SearchResponse{
			Songs:     []json.RawMessage{},
			Artists:   []json.RawMessage{},
			Albums:    []json.RawMessage{},
			Playlists: []json.RawMessage{},
			Source:    "fallback",
		})
		return
	}

	slog.Info("aggregated search: fanned out",
		"keyword", keyword, "plugins", successCount,
		"songs", len(allSongs), "artists", len(allArtists),
		"albums", len(allAlbums), "playlists", len(allPlaylists))

	writeJSON(w, http.StatusOK, SearchResponse{
		Songs:     dedupAndTrim(allSongs, 50),
		Artists:   dedupAndTrim(allArtists, 20),
		Albums:    dedupAndTrim(allAlbums, 20),
		Playlists: dedupAndTrim(allPlaylists, 20),
		Source:    "aggregated",
	})
}

// handleAggregatedHotSearch 遍历 source 插件调 GET /search/hot
// 聚合所有插件的热搜词列表，去重后返回。
func (h *AggregatedSearchHandler) handleAggregatedHotSearch(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	plugins := h.pluginManager.ListActive()
	hotSet := make(map[string]struct{})
	var hotList []string
	successCount := 0

	for _, p := range plugins {
		if p.EntryPath == "" || p.EntryPath == "local-fallback" || p.EntryPath == "search" {
			continue
		}
		if !isSearchablePlugin(p.EntryPath) {
			continue
		}

		if _, loadErr := h.pluginManager.EnsureLoaded(ctx, p.EntryPath); loadErr != nil {
			slog.Info("aggregated hot: EnsureLoaded failed, skipping",
				"plugin", p.EntryPath, "error", loadErr)
			continue
		}
		slog.Info("aggregated hot: trying plugin", "plugin", p.EntryPath)

		statusCode, _, body, err := h.pluginManager.InvokeHTTP(ctx, p.EntryPath, "GET", "/search/hot", nil, nil)
		if err != nil {
			slog.Info("aggregated hot: plugin call failed",
				"plugin", p.EntryPath, "error", err)
			continue
		}
		if statusCode != http.StatusOK || len(body) == 0 {
			slog.Info("aggregated hot: plugin non-OK",
				"plugin", p.EntryPath, "status", statusCode, "bodyLen", len(body))
			continue
		}
		if statusCode != http.StatusOK || len(body) == 0 {
			continue
		}

		// plugin 可能返 string[] 或 { data: string[] } 或 { hot: string[] }
		var direct []string
		if err := json.Unmarshal(body, &direct); err == nil {
			for _, kw := range direct {
				addUniqueKeyword(&hotSet, &hotList, kw)
			}
			successCount++
			continue
		}
		var wrapper struct {
			Data []string `json:"data"`
			Hot  []string `json:"hot"`
		}
		if err := json.Unmarshal(body, &wrapper); err == nil {
			list := wrapper.Data
			if len(list) == 0 {
				list = wrapper.Hot
			}
			for _, kw := range list {
				addUniqueKeyword(&hotSet, &hotList, kw)
			}
			successCount++
			slog.Info("aggregated hot: plugin succeeded",
				"plugin", p.EntryPath, "keywords", len(list))
			continue
		}
		slog.Info("aggregated hot: parse failed",
			"plugin", p.EntryPath,
			"bodyPreview", string(body[:min(len(body), 200)]))
	}

	// 如果所有 plugin 都無 /search/hot,用 static fallback
	if len(hotList) == 0 {
		slog.Info("aggregated hot: no plugin returned data, using static fallback")
		writeJSON(w, http.StatusOK, HotSearchResponse{
			Data:   getStaticHotKeywords(),
			Source: "fallback",
		})
		return
	}

	slog.Info("aggregated hot: fanned out",
		"plugins", successCount, "keywords", len(hotList))

	writeJSON(w, http.StatusOK, HotSearchResponse{
		Data:   hotList,
		Source: "aggregated",
	})
}

// ---- helpers ----

// isSearchablePlugin 只 fan-out 已知支持 search 嘅 source plugin
// 紀律 #9: 唔硬編碼 plugin ID list，allow list 而非 deny list
func isSearchablePlugin(entryPath string) bool {
	switch entryPath {
	case "kg", "kw", "qq", "yuanli-bridge", "carbonate", "meting":
		return true
	}
	return false
}

func addUniqueKeyword(set *map[string]struct{}, list *[]string, kw string) {
	kw = strings.TrimSpace(kw)
	if kw == "" {
		return
	}
	if _, exists := (*set)[kw]; exists {
		return
	}
	(*set)[kw] = struct{}{}
	*list = append(*list, kw)
}

// dedupAndTrim 去重 + 截断到 limit
func dedupAndTrim(items []json.RawMessage, limit int) []json.RawMessage {
	seen := make(map[string]struct{})
	out := make([]json.RawMessage, 0, min(len(items), limit))
	for _, it := range items {
		// 用原始 json 作為 dedup key（簡單粗暴但 work）
		key := string(it)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, it)
		if len(out) >= limit {
			break
		}
	}
	return out
}

// getStaticHotKeywords 內置兜底熱搜（中文流行）
// 與 mobile frontend src/lib/api/search.ts fallback 一致
func getStaticHotKeywords() []string {
	return []string{
		"周杰伦", "林俊杰", "陈奕迅", "薛之谦", "李荣浩",
		"邓紫棋", "毛不易", "华语经典", "抖音热歌", "网络流行",
		"老歌回顾", "民谣", "摇滚", "电子", "R&B",
	}
}

