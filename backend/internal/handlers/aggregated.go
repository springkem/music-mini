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
// AggregatedRecommendHandler — 聚合推荐（遍历所有已安装 JS 插件）
//
// 与 OnlineRecommendHandler 不同，这里唔硬编码任何插件 ID。
// 遍历 ListActive() 返回嘅所有 active 插件，逐个调 InvokeHTTP
// 将结果聚合后统一返回。
//
// 当没有插件返回有效数据时，自动使用 local_fallback.go 中的内置兜底数据，
// 保证前端始终能拿到非空响应。
// ============================================================

// AggregatedRecommendHandler 聚合所有已安装插件的推荐数据。
type AggregatedRecommendHandler struct {
	pluginManager *jsplugin.Manager
}

// NewAggregatedRecommendHandler 创建聚合推荐 handler。
func NewAggregatedRecommendHandler(pm *jsplugin.Manager) *AggregatedRecommendHandler {
	return &AggregatedRecommendHandler{pluginManager: pm}
}

// RegisterRoutesOnRoot 在 root-level router 注册完整路径（绕过 catch-all middleware）。
func (h *AggregatedRecommendHandler) RegisterRoutesOnRoot(r chi.Router) {
	r.Get("/api/v1/jsplugin/recommend/toplists", h.handleAggregatedTopLists)
	r.Get("/api/v1/jsplugin/recommend/toplist/{plugin}/{id}", h.handleAggregatedTopListDetail)
	r.Get("/api/v1/jsplugin/recommend/sheet-tags", h.handleAggregatedSheetTags)
	r.Get("/api/v1/jsplugin/recommend/sheets-by-tag", h.handleAggregatedSheetsByTag)
	r.Get("/api/v1/jsplugin/recommend/sheet/{plugin}/{id}", h.handleAggregatedSheetDetail)
	// Story 4：plugin 歌词端点（带 plugin hint）
	r.Get("/api/v1/jsplugin/lyric/{plugin}/{platform}/{songId}", h.handlePluginLyric)
	// Story 4：plugin 歌词端点（无 plugin hint，遍历所有 active plugin 直到拿到歌词）
	r.Get("/api/v1/jsplugin/lyric/{platform}/{songId}", h.handlePluginLyricNoHint)
}

// ---- Handlers ----

// handleAggregatedTopLists 遍历所有已安装插件，调用 GET /toplists，聚合返回。
// 纪律 #9：唔硬编码任何插件 ID。
// 如果没有插件返回有效数据，使用内置兜底数据。
func (h *AggregatedRecommendHandler) handleAggregatedTopLists(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	plugins := h.pluginManager.ListActive()

	type pluginTopLists struct {
		Plugin      string          `json:"plugin"`
		PluginEntry string          `json:"pluginEntry"`
		Data        json.RawMessage `json:"data"`
	}

	var all []pluginTopLists
	for _, p := range plugins {
		statusCode, _, body, err := h.pluginManager.InvokeHTTP(ctx, p.EntryPath, "GET", "/toplists", nil, nil)
		slog.Info("aggregated toplists: trying plugin",
			"plugin", p.EntryPath, "name", p.Name,
			"status", statusCode, "bodyLen", len(body), "err", err)
		if err != nil {
			slog.Info("aggregated toplists: plugin call failed",
				"plugin", p.EntryPath, "error", err)
			continue
		}
		if statusCode != http.StatusOK || len(body) == 0 {
			slog.Info("aggregated toplists: plugin non-OK",
				"plugin", p.EntryPath, "status", statusCode, "bodyPreview", string(body[:min(len(body), 200)]))
			// MusicFree adapter fallback
			if mfreeTopLists, ok := h.tryMFreeTopLists(ctx, p.EntryPath); ok {
				all = append(all, pluginTopLists{
					Plugin:      p.Name,
					PluginEntry: p.EntryPath,
					Data:        mfreeTopLists,
				})
			}
			continue
		}

		// 2026-07-28 修复：插件可能返 200 OK 但 body 系 {"error": "..."}（JS handler 未实装端点）。
		// 这种响应要视为失败，避免 frontend 收 type=dict 而 type=array 期望导致 crash。
		if isPluginErrorResponse(body) {
			slog.Info("aggregated toplists: plugin returned error body",
				"plugin", p.EntryPath, "bodyPreview", string(body[:min(len(body), 200)]))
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
			Plugin:      p.Name,
			PluginEntry: p.EntryPath,
			Data:        extracted,
		})
	}

	// Fallback：如果没有任何插件返回有效数据，使用内置兜底数据
	if len(all) == 0 {
		all = append(all, pluginTopLists{
			Plugin:      fallbackPluginName,
			PluginEntry: fallbackPluginEntry,
			Data:        fallbackTopListsRaw(),
		})
		slog.Info("aggregated toplists: no plugin data, using fallback")
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{"data": all})
}

// handleAggregatedTopListDetail 调用指定插件的 GET /toplist/{id} 端点。
// plugin 参数是插件的 entryPath（URL-safe identifier，A 方案）。
func (h *AggregatedRecommendHandler) handleAggregatedTopListDetail(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	pluginEntryPath := chi.URLParam(r, "plugin")
	pluginEntryPath = h.resolvePluginEntryPathByName(pluginEntryPath)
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
	if err != nil || statusCode != http.StatusOK || isPluginErrorResponse(body) {
		slog.Debug("aggregated toplist detail: plugin call failed",
			"plugin", pluginEntryPath, "id", listID, "error", err, "status", statusCode)
		// MusicFree adapter fallback
		idJSON, _ := json.Marshal(map[string]string{"id": listID})
		if mfreeDetail, ok := h.tryMFreeTopListDetail(ctx, pluginEntryPath, string(idJSON)); ok {
			body, _ = json.Marshal(map[string]interface{}{"isEnd": true, "musicList": mfreeDetail})
			if r.URL.Query().Get("enrich") == "1" {
				body = enrichTopListSongsWithStreamURL(body)
			}
			w.Header().Set("Content-Type", "application/json")
			w.Write(body)
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"isEnd": true, "musicList": []interface{}{}})
		return
	}

	if r.URL.Query().Get("enrich") == "1" {
		body = enrichTopListSongsWithStreamURL(body)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(body)
}

// handleAggregatedSheetDetail 调用指定插件的 GET /sheet/{id} 端点，返回歌单内歌曲列表。
// 2026-07-28：新增 — .bak-b2 冇此 function 导致热门歌单点击 → 404/empty。
// 先尝试 plugin 嘅 /sheet/{id} + /recommend/sheet/{id}，
// 失败时遍历 ListActive() 嘅 /toplist/{id}（碳酸氢钠/碳酸Meting/yuanli-bridge 等 Music Pro
// 风格 plugin 冇 /sheet/ 但有 /toplist/），最后 fallback 到 MusicFree adapter
// (call module.exports.getMusicSheetInfo({id,platform}, page)).
func (h *AggregatedRecommendHandler) handleAggregatedSheetDetail(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	pluginEntryPath := chi.URLParam(r, "plugin")
	// 2026-07-28 fix: 如果 frontend 传的是 display name（如"本地推荐"），
	// 解析成真正嘅 entry_path。
	pluginEntryPath = h.resolvePluginEntryPathByName(pluginEntryPath)
	sheetID := chi.URLParam(r, "id")

	if pluginEntryPath == "" || sheetID == "" {
		writeJSON(w, http.StatusOK, map[string]interface{}{"isEnd": true, "musicList": []interface{}{}})
		return
	}

	page := r.URL.Query().Get("page")
	if page == "" {
		page = "1"
	}
	query := url.Values{}
	query.Set("page", page)

	if _, loadErr := h.pluginManager.EnsureLoaded(ctx, pluginEntryPath); loadErr != nil {
		slog.Debug("aggregated sheet detail: EnsureLoaded failed",
			"plugin", pluginEntryPath, "error", loadErr)
	}

	sheetPaths := []string{"/sheet/" + sheetID, "/recommend/sheet/" + sheetID}
	var body []byte
	var statusCode int
	var callErr error
	hasMusicList := false

	for _, sp := range sheetPaths {
		statusCode, _, body, callErr = h.pluginManager.InvokeHTTP(ctx, pluginEntryPath, "GET", sp, query, nil)
		if callErr == nil && statusCode == http.StatusOK && len(body) > 0 && !isPluginErrorResponse(body) {
			var probe struct {
				MusicList []json.RawMessage
			}
			if json.Unmarshal(body, &probe) == nil && len(probe.MusicList) > 0 {
				hasMusicList = true
				break
			}
			slog.Info("aggregated sheet detail: path returned empty musicList",
				"plugin", pluginEntryPath, "path", sp, "status", statusCode)
		} else {
			slog.Info("aggregated sheet detail: path failed",
				"plugin", pluginEntryPath, "path", sp, "status", statusCode, "err", callErr)
		}
	}

	if !hasMusicList {
		// Fallback 1: 遍历所有 active plugin 嘅 /toplist/{id}。
		plugins := h.pluginManager.ListActive()
		for _, p := range plugins {
			if p.EntryPath == "" || p.EntryPath == "local-fallback" {
				continue
			}
			if _, loadErr := h.pluginManager.EnsureLoaded(ctx, p.EntryPath); loadErr != nil {
				continue
			}
			statusCode, _, body, callErr = h.pluginManager.InvokeHTTP(ctx, p.EntryPath, "GET", "/toplist/"+sheetID, query, nil)
			if callErr == nil && statusCode == http.StatusOK && len(body) > 0 {
				var probe struct {
					MusicList []json.RawMessage
				}
				if json.Unmarshal(body, &probe) == nil && len(probe.MusicList) > 0 {
					hasMusicList = true
					break
				}
			}
		}
		// Fallback 2 (MusicFree adapter)
		if !hasMusicList {
			idJSON, _ := json.Marshal(map[string]string{"id": sheetID, "platform": pluginEntryPath})
			if mfreeSheet, ok := h.tryMFreeSheetDetail(ctx, pluginEntryPath, string(idJSON)); ok && len(mfreeSheet) > 0 {
				body, _ = json.Marshal(map[string]interface{}{"isEnd": true, "musicList": mfreeSheet})
				hasMusicList = true
				slog.Info("aggregated sheet detail: mfree adapter hit",
					"plugin", pluginEntryPath, "sheetID", sheetID)
			}
		}
	}

	if !hasMusicList {
		slog.Info("aggregated sheet detail: all attempts returned empty",
			"plugin", pluginEntryPath, "id", sheetID)
		writeJSON(w, http.StatusOK, map[string]interface{}{"isEnd": true, "musicList": []interface{}{}})
		return
	}

	if r.URL.Query().Get("enrich") == "1" {
		body = enrichTopListSongsWithStreamURL(body)
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write(body)
}

// handleAggregatedSheetTags 遍历所有已安装插件，调用 GET /recommend/sheet-tags（或 /sheet-tags），
// 聚合返回去重后的标签列表。
func (h *AggregatedRecommendHandler) handleAggregatedSheetTags(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	plugins := h.pluginManager.ListActive()

	type pluginTags struct {
		Plugin      string          `json:"plugin"`
		PluginEntry string          `json:"pluginEntry"`
		Data        json.RawMessage `json:"data"`
	}

	var all []pluginTags
	// 尝试多个常见路径（不同插件可能用不同的 tag 端点名）
	tagPaths := []string{"/recommend/sheet-tags", "/sheet-tags", "/tags"}

	for _, p := range plugins {
		var body []byte
		var statusCode int
		var callErr error
		found := false

		for _, tp := range tagPaths {
			statusCode, _, body, callErr = h.pluginManager.InvokeHTTP(ctx, p.EntryPath, "GET", tp, nil, nil)
			if callErr == nil && statusCode == http.StatusOK && len(body) > 0 && !isPluginErrorResponse(body) {
				found = true
				break
			}
		}
		if !found {
			slog.Debug("aggregated sheet-tags: no tag endpoint for plugin",
				"plugin", p.EntryPath, "lastErr", callErr, "lastStatus", statusCode)
			// MusicFree adapter fallback
			if mfreeTags, ok := h.tryMFreeSheetTags(ctx, p.EntryPath); ok {
				all = append(all, pluginTags{
					Plugin:      p.Name,
					PluginEntry: p.EntryPath,
					Data:        mfreeTags,
				})
			}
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

		all = append(all, pluginTags{
			Plugin:      p.Name,
			PluginEntry: p.EntryPath,
			Data:        extracted,
		})
	}

	// Fallback：如果没有插件返回有效数据，使用内置兜底数据
	if len(all) == 0 {
		all = append(all, pluginTags{
			Plugin:      fallbackPluginName,
			PluginEntry: fallbackPluginEntry,
			Data:        fallbackSheetTagsRaw(),
		})
		slog.Info("aggregated sheet-tags: no plugin data, using fallback")
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{"data": all})
}

// handleAggregatedSheetsByTag 遍历所有已安装插件，调用 GET /recommend/sheets-by-tag?tag=xxx，
// 聚合返回指定标签下的歌单列表。
func (h *AggregatedRecommendHandler) handleAggregatedSheetsByTag(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	tag := strings.TrimSpace(r.URL.Query().Get("tag"))
	if tag == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error":  "缺少 tag 参数",
			"detail": "missing_tag",
		})
		return
	}

	page := r.URL.Query().Get("page")
	if page == "" {
		page = "1"
	}

	plugins := h.pluginManager.ListActive()

	type pluginSheets struct {
		Plugin      string          `json:"plugin"`
		PluginEntry string          `json:"pluginEntry"`
		Data        json.RawMessage `json:"data"`
	}

	var all []pluginSheets
	// 尝试多个常见路径
	sheetPaths := []string{"/recommend/sheets-by-tag", "/sheets-by-tag", "/recommend/sheets"}

	for _, p := range plugins {
		query := url.Values{}
		query.Set("tag", tag)
		query.Set("page", page)

		var body []byte
		var statusCode int
		var callErr error
		found := false

		for _, sp := range sheetPaths {
			statusCode, _, body, callErr = h.pluginManager.InvokeHTTP(ctx, p.EntryPath, "GET", sp, query, nil)
			if callErr == nil && statusCode == http.StatusOK && len(body) > 0 && !isPluginErrorResponse(body) {
				found = true
				break
			}
		}
		if !found {
			// MusicFree adapter fallback
			tagJSON, _ := json.Marshal(tag)
			if mfreeSheets, ok := h.tryMFreeSheetsByTag(ctx, p.EntryPath, string(tagJSON)); ok {
				all = append(all, pluginSheets{
					Plugin:      p.Name,
					PluginEntry: p.EntryPath,
					Data:        mfreeSheets,
				})
			}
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

		all = append(all, pluginSheets{
			Plugin:      p.Name,
			PluginEntry: p.EntryPath,
			Data:        extracted,
		})
	}

	// Fallback：如果没有插件返回有效数据，使用内置兜底数据
	if len(all) == 0 {
		all = append(all, pluginSheets{
			Plugin:      fallbackPluginName,
			PluginEntry: fallbackPluginEntry,
			Data:        fallbackSheetsByTagRaw(tag),
		})
		slog.Info("aggregated sheets-by-tag: no plugin data, using fallback", "tag", tag)
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{"data": all})
}

// isPluginErrorResponse 检测插件是否返 {"error": "..."} 错误响应。
// 2026-07-28 Music Mini 58099 bug：插件嘅 onHTTPRequest 未实装某端点时，
// 会返 200 OK + {"error": "not found"}。若唔识别，frontend 会因为预期 type=array
// 收到 type=dict 而 crash。
func isPluginErrorResponse(body []byte) bool {
	var probe struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &probe) == nil && strings.TrimSpace(probe.Error) != "" {
		return true
	}
	return false
}

// resolvePluginEntryPathByName 将 display name 解析为真正的 entry_path。
// 2026-07-28：frontend 在 toplist/sheet 点击时可能传 display name
// 而非 entry_path，导致 "plugin XXX not available: database: record not found"。
// 此方法遍历 ListActive() 做 display name → entry path 映射。
func (h *AggregatedRecommendHandler) resolvePluginEntryPathByName(query string) string {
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

// ============================================================
// Story 4：Plugin 歌词端点
//
// GET /api/v1/jsplugin/lyric/{plugin}/{platform}/{songId}
//   带明确 plugin hint，只调用指定 plugin 的 getLyric。
//
// GET /api/v1/jsplugin/lyric/{platform}/{songId}
//   无 plugin hint，遍历所有 active plugin 直到拿到非空 LRC 文本。
//
// 返回：
//   200 {"lrc":"[00:00.00]...","plugin":"carbonate"}
//   404 {"error":"no lyric","detail":"plugin returned no lyric"}
//   400 {"error":"missing parameters"}
// ============================================================

// handlePluginLyric 调用指定 plugin 的 getLyric / onHTTPRequest('/lyric')。
// plugin 参数是插件的 entryPath 或 display name（自动解析）。
func (h *AggregatedRecommendHandler) handlePluginLyric(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	pluginEntryPath := chi.URLParam(r, "plugin")
	platform := chi.URLParam(r, "platform")
	songID := chi.URLParam(r, "songId")

	if pluginEntryPath == "" || platform == "" || songID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error":  "missing parameters",
			"detail": "plugin, platform, songId are all required",
		})
		return
	}

	// 解析 display name → entry_path
	pluginEntryPath = h.resolvePluginEntryPathByName(pluginEntryPath)

	// 先尝试 EnsureLoaded（确保 plugin JS env 已加载）
	if _, loadErr := h.pluginManager.EnsureLoaded(ctx, pluginEntryPath); loadErr != nil {
		slog.Debug("plugin lyric: EnsureLoaded failed",
			"plugin", pluginEntryPath, "error", loadErr)
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error":  "plugin not available",
			"detail": loadErr.Error(),
		})
		return
	}

	lrc, ok := h.tryMFreeLyric(ctx, pluginEntryPath, platform, songID)
	if !ok || lrc == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error":  "no lyric",
			"detail": "plugin returned no lyric",
		})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{
		"lrc":    lrc,
		"plugin": pluginEntryPath,
	})
}

// handlePluginLyricNoHint 遍历所有 active plugin，逐个尝试 getLyric，
// 第一个返回非空 LRC 的 plugin 即返回。
func (h *AggregatedRecommendHandler) handlePluginLyricNoHint(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	platform := chi.URLParam(r, "platform")
	songID := chi.URLParam(r, "songId")

	if platform == "" || songID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error":  "missing parameters",
			"detail": "platform and songId are required",
		})
		return
	}

	plugins := h.pluginManager.ListActive()
	for _, p := range plugins {
		if p == nil || p.Status != jsplugin.JSPluginStatusActive || p.EntryPath == "" {
			continue
		}
		if p.EntryPath == "local-fallback" {
			continue
		}
		if _, loadErr := h.pluginManager.EnsureLoaded(ctx, p.EntryPath); loadErr != nil {
			continue
		}
		lrc, ok := h.tryMFreeLyric(ctx, p.EntryPath, platform, songID)
		if ok && lrc != "" {
			slog.Info("plugin lyric (no hint): hit", "plugin", p.EntryPath, "platform", platform, "songID", songID)
			writeJSON(w, http.StatusOK, map[string]string{
				"lrc":    lrc,
				"plugin": p.EntryPath,
			})
			return
		}
	}

	writeJSON(w, http.StatusNotFound, map[string]string{
		"error":  "no lyric",
		"detail": "no plugin returned a lyric for this song",
	})
}