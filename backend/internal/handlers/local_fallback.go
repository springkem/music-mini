package handlers

import (
	"encoding/json"
)

// ============================================================
// local_fallback.go — 本地推荐兜底数据
//
// 当 aggregated handler 遍历 ListActive() 后发现没有可用插件返回
// toplists / sheet-tags / sheets-by-tag 数据时，使用这些内置兜底数据
// 保证前端始终能拿到非空响应。
//
// 纪律 #9：不硬编码任何具体插件名（如「碳酸氢钠」「碳酸Meting」），
// fallback 用通用名称。
// ============================================================

// fallbackPluginName 是兜底数据项的 plugin 字段值。
// 使用通用名称，不引用任何具体插件。
const fallbackPluginName = "本地推荐"

// fallbackPluginEntry 是兜底数据项的 pluginEntry 字段值，
// 指向 local-fallback 插件的 entry_path，用于 frontend 点击歌单时正确调用 API。
const fallbackPluginEntry = "local-fallback"

// fallbackTopListsRaw 返回兜底排行榜的 json.RawMessage，供聚合 handler 直接使用。
func fallbackTopListsRaw() json.RawMessage {
	data, _ := json.Marshal(fallbackTopLists())
	return data
}

// fallbackSheetTagsRaw 返回兜底歌单标签的 json.RawMessage。
func fallbackSheetTagsRaw() json.RawMessage {
	data, _ := json.Marshal(fallbackSheetTags())
	return data
}

// fallbackSheetsByTagRaw 返回兜底歌单的 json.RawMessage。
func fallbackSheetsByTagRaw(tag string) json.RawMessage {
	data, _ := json.Marshal(fallbackSheetsByTag(tag))
	return data
}

// fallbackTopLists 返回内置兜底排行榜列表。
func fallbackTopLists() []map[string]interface{} {
	return []map[string]interface{}{
		{
			"id":          "fb-hot",
			"title":       "本地热门",
			"description": "本地音乐库热门歌曲",
			"cover":       "",
			"plugin":      fallbackPluginName,
			"pluginEntry": fallbackPluginEntry,
		},
		{
			"id":          "fb-recent",
			"title":       "最近添加",
			"description": "最近添加到音乐库的歌曲",
			"cover":       "",
			"plugin":      fallbackPluginName,
			"pluginEntry": fallbackPluginEntry,
		},
	}
}

// fallbackSheetTags 返回内置兜底歌单标签。
func fallbackSheetTags() []map[string]interface{} {
	return []map[string]interface{}{
		{"title": "全部", "id": "all", "plugin": fallbackPluginName, "pluginEntry": fallbackPluginEntry},
		{"title": "最近播放", "id": "recent", "plugin": fallbackPluginName, "pluginEntry": fallbackPluginEntry},
		{"title": "收藏", "id": "favorites", "plugin": fallbackPluginName, "pluginEntry": fallbackPluginEntry},
	}
}

// fallbackSheetsByTag 返回内置兜底歌单（按 tag）。
func fallbackSheetsByTag(tag string) []map[string]interface{} {
	return []map[string]interface{}{
		{
			"id":          "fb-sheet-" + tag + "-1",
			"title":       "本地 " + tag + " 歌单",
			"artist":      "本地音乐库",
			"artwork":     "",
			"description": "基于本地音乐库生成的歌单",
			"plugin":      fallbackPluginName,
			"pluginEntry": fallbackPluginEntry,
		},
	}
}
