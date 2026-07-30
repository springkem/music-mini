package jsplugin

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"songloft/internal/models"
)

// ============================================================
// LocalFallbackPlugin — 本地兜底推荐插件
//
// 纪律 #9：唔硬编码"碳酸氢钠"、"碳酸Meting"等具体平台名。
// 插件名用 generic "本地推荐"，提供基础 toplists + sheets。
//
// 此插件唔通过 .jsplugin.zip 加载，而是编译进 Go binary，
// 作为兜底数据源参与 AggregatedRecommendHandler 的聚合。
// ============================================================

// FallbackPlugin 是 Go 原生实现的兜底推荐插件接口。
// 唔实现 JSPlugin 接口，而系通过 Manager 的 fallback 机制注册。
type FallbackPlugin struct {
	id      string
	name    string
	version string
}

// NewLocalFallbackPlugin 创建本地兜底推荐插件。
func NewLocalFallbackPlugin() *FallbackPlugin {
	return &FallbackPlugin{
		id:      "local-fallback",
		name:    "本地推荐",
		version: "1.0.0",
	}
}

// GetID 返回插件唯一标识。
func (p *FallbackPlugin) GetID() string { return p.id }

// GetName 返回插件名称（A 方案：plugin 字段用此值）。
func (p *FallbackPlugin) GetName() string { return p.name }

// GetVersion 返回插件版本。
func (p *FallbackPlugin) GetVersion() string { return p.version }

// toJSPlugin 将 FallbackPlugin 转换为 JSPlugin 模型，供 ListActive 使用。
func (p *FallbackPlugin) toJSPlugin() *JSPlugin {
	return &JSPlugin{
		ID:          -1, // 内置插件，唔来自 DB
		Name:        p.name,
		Version:     p.version,
		EntryPath:   p.id,
		Main:        "",
		Description: "本地兜底推荐插件，提供基础榜单和歌单标签",
		Author:      "Music Pro",
		Status:      JSPluginStatusActive,
		CreatedAt:   time.Now(),
		UpdatedAt:   time.Now(),
	}
}

// HandleHTTPRequest 处理来自聚合 handler 的 HTTP 请求。
// path 格式："/toplists"、"/sheet-tags"、"/sheets-by-tag?tag=xxx"、"/toplist/{id}"
// 返回 statusCode、headers、body 三元组，与 InvokeHTTP 对齐。
func (p *FallbackPlugin) HandleHTTPRequest(
	ctx context.Context,
	method, path string,
	query url.Values,
	body []byte,
) (statusCode int, respHeaders map[string]string, respBody []byte, err error) {
	_ = ctx
	_ = body

	respHeaders = map[string]string{"Content-Type": "application/json"}

	switch {
	case path == "/toplists":
		return p.handleTopLists(statusCode, respHeaders)
	case path == "/sheet-tags" || path == "/recommend/sheet-tags" || path == "/tags":
		return p.handleSheetTags(statusCode, respHeaders)
	case len(path) > 9 && path[:9] == "/toplist/":
		listID := path[9:]
		return p.handleTopListDetail(listID, query, statusCode, respHeaders)
	case path == "/sheets-by-tag" || path == "/recommend/sheets-by-tag" || path == "/recommend/sheets":
		tag := query.Get("tag")
		return p.handleSheetsByTag(tag, statusCode, respHeaders)
	default:
		notFound, _ := json.Marshal(map[string]interface{}{
			"error":  "not found",
			"detail": fmt.Sprintf("fallback plugin: unsupported path %s", path),
		})
		return http.StatusNotFound, respHeaders, notFound, nil
	}
}

// handleTopLists 返回兜底榜单列表。
// 每项带 plugin 字段（A 方案 = p.name = "本地推荐"）。
func (p *FallbackPlugin) handleTopLists(statusCode int, respHeaders map[string]string) (int, map[string]string, []byte, error) {
	toplists := []map[string]interface{}{
		{
			"id":          "local-hot",
			"title":       "本地热门",
			"pic":         "",
			"desc":        "本地音乐库热门歌曲",
			"plugin":      p.name,
			"pluginEntry": p.id,
		},
		{
			"id":          "local-recent",
			"title":       "最近添加",
			"pic":         "",
			"desc":        "最近添加到音乐库的歌曲",
			"plugin":      p.name,
			"pluginEntry": p.id,
		},
	}
	result, _ := json.Marshal(map[string]interface{}{"data": toplists})
	return http.StatusOK, respHeaders, result, nil
}

// handleSheetTags 返回兜底歌单标签。
func (p *FallbackPlugin) handleSheetTags(statusCode int, respHeaders map[string]string) (int, map[string]string, []byte, error) {
	tags := []map[string]interface{}{
		{"title": "全部", "id": "all", "plugin": p.name, "pluginEntry": p.id},
		{"title": "最近播放", "id": "recent", "plugin": p.name, "pluginEntry": p.id},
		{"title": "收藏", "id": "favorites", "plugin": p.name, "pluginEntry": p.id},
		{"title": "推荐", "id": "recommended", "plugin": p.name, "pluginEntry": p.id},
	}
	result, _ := json.Marshal(map[string]interface{}{"data": tags})
	return http.StatusOK, respHeaders, result, nil
}

// handleTopListDetail 返回兜底榜单详情。
func (p *FallbackPlugin) handleTopListDetail(id string, query url.Values, statusCode int, respHeaders map[string]string) (int, map[string]string, []byte, error) {
	_ = query
	result, _ := json.Marshal(map[string]interface{}{
		"id":         id,
		"title":      fmt.Sprintf("本地榜单 - %s", id),
		"songs":      []interface{}{},
		"total":      0,
		"plugin":     p.name,
		"pluginEntry": p.id,
		"isEnd":      true,
		"musicList":  []interface{}{},
	})
	return http.StatusOK, respHeaders, result, nil
}

// handleSheetsByTag 返回兜底歌单（按标签）。
func (p *FallbackPlugin) handleSheetsByTag(tag string, statusCode int, respHeaders map[string]string) (int, map[string]string, []byte, error) {
	sheets := []map[string]interface{}{
		{
			"id":          fmt.Sprintf("local-sheet-%s-1", tag),
			"title":       fmt.Sprintf("本地 %s 歌单 1", tag),
			"artist":      "本地音乐库",
			"pic":         "",
			"plugin":      p.name,
			"pluginEntry": p.id,
		},
		{
			"id":          fmt.Sprintf("local-sheet-%s-2", tag),
			"title":       fmt.Sprintf("本地 %s 歌单 2", tag),
			"artist":      "本地音乐库",
			"pic":         "",
			"plugin":      p.name,
			"pluginEntry": p.id,
		},
	}
	result, _ := json.Marshal(map[string]interface{}{"data": sheets})
	return http.StatusOK, respHeaders, result, nil
}

// 确保 models 被引用（FallbackPlugin 使用 models.JSPlugin）。
var _ = models.JSPlugin{}
