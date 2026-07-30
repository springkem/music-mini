package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// enrichTopListSongsWithStreamURL 遍历聚合后的歌单，为每一首歌注入
// `url` / `_streamUrl` / `_streamExpiresAt` / `lyric_url` 字段，并透传
// 插件返回的 `artwork`（不覆盖非空值），供 frontend playSong cascade
// 三层兜底都能命中 cache，避免 round-trip。
//
// 2026-07-29 Story 1 修复：原 stub 只原样返回 body，导致封面和歌词
// 不显示。现整合 stream URL 注入 + artwork 透传 + lyric_url 注入。
//
// 各平台 stream URL scheme：
//   - netease: 公开 outer URL（302 跳转，不验 referrer）
//   - kuwo: anti.s CDN 302 跳转
//   - kugou: 需要 hash → play URL 的 API call，暂时跳过（留给 frontend fallback 或 plugin 补）
//   - qq: 第三方 API proxy（jsososo）已失效，跳过
//   - itunes-hk: id 格式为 "itunes-hk-{url}"，strip 前缀即为 Apple Music URL
//
// lyric_url 复用 recommend.go 中的 quickLyricURL(songID, platform)，
// 返回后端代理路径 /api/v1/lyric/proxy?platform=...&id=...，
// 避免 frontend CORS 问题。
//
// artwork：插件返回的原始 artwork 字段原样保留，不覆盖为空。
//
// 返回的 body 格式：{"isEnd": bool, "musicList": [{"id": "...", "platform": "netease", ...}, ...]}
//
// 如果解析失败（非 JSON / 缺字段），原样返回 body，避免 500。
func enrichTopListSongsWithStreamURL(body []byte) []byte {
	var resp struct {
		IsEnd     bool                     `json:"isEnd"`
		MusicList []map[string]interface{} `json:"musicList"`
	}
	if err := json.Unmarshal(body, &resp); err != nil || len(resp.MusicList) == 0 {
		return body
	}
	// NCM 外链兜底有效期约 5 分钟；统一减 60s 留 buffer，避免前端拿到已失效 URL。
	expiresAt := time.Now().Add(4 * time.Minute).Unix()
	for _, song := range resp.MusicList {
		if song == nil {
			continue
		}
		platform, _ := song["platform"].(string)
		id, _ := song["id"].(string)
		if id == "" {
			continue
		}

		// ---- artwork 透传：保留插件返回的原始 artwork，不覆盖为空 ----
		// 插件可能返回 "artwork" / "cover" / "cover_url" / "picUrl" 等字段名，
		// 统一映射到 "artwork"，但仅在 "artwork" 字段缺失或为空时填充，不覆盖已有值。
		if existing, ok := song["artwork"].(string); !ok || existing == "" {
			if cover, ok2 := song["cover"].(string); ok2 && cover != "" {
				song["artwork"] = cover
			} else if coverURL, ok3 := song["cover_url"].(string); ok3 && coverURL != "" {
				song["artwork"] = coverURL
			} else if picURL, ok4 := song["picUrl"].(string); ok4 && picURL != "" {
				// netease 风格的 picUrl 字段
				song["artwork"] = picURL
			}
			// 如果所有候选字段都为空，artwork 保持缺失（omitempty 会省略）
		}

		// ---- lyric_url 注入：复用 recommend.go 中的 quickLyricURL ----
		// quickLyricURL 返回后端代理路径，避免 frontend CORS 问题。
		// 仅在 platform 有已知公开歌词源时返回非空。
		lyricURL := quickLyricURL(id, platform)
		if lyricURL != "" {
			song["lyric_url"] = lyricURL
		}

		// ---- stream URL 注入：根据 platform 构造播放 URL ----
		var streamURL string

		switch platform {
		case "netease", "online", "":
			if isNumeric(id) {
				streamURL = fmt.Sprintf("https://music.163.com/song/media/outer/url?id=%s.mp3", id)
			}
		case "kuwo", "kw":
			streamURL = fmt.Sprintf("https://antiserver.kuwo.cn/anti.s?format=mp3&rid=%s&type=convert_url", id)
		case "kugou", "kg":
			// kugou song id 本身就是 hash，inline fetch m.kugou.com getSongInfo 拿真实 CDN URL
			kgInfoURL := fmt.Sprintf("https://m.kugou.com/app/i/getSongInfo.php?hash=%s&cmd=playInfo", id)
			kgClient := &http.Client{Timeout: 3 * time.Second}
			kgReq, _ := http.NewRequest("GET", kgInfoURL, nil)
			kgReq.Header.Set("User-Agent", "Mozilla/5.0")
			kgReq.Header.Set("Referer", "https://m.kugou.com/")
			if kgResp, kgErr := kgClient.Do(kgReq); kgErr == nil && kgResp.StatusCode == 200 {
				var kgData struct {
					URL       string   `json:"url"`
					BackupURL []string `json:"backup_url"`
				}
				if json.NewDecoder(kgResp.Body).Decode(&kgData) == nil && kgData.URL != "" {
					streamURL = kgData.URL
				}
				kgResp.Body.Close()
			}
		case "qq", "tencent":
			// jsososo 公共 proxy 已死，所有公开 proxy 都失效。
			// QQ 官方 vkey API 需要签名/cookie 复杂流程，跳过 enrich。
			// frontend 收到空 url 时需要 fallback 到 qq 音乐官网跳转或显示不可播。
			continue
		case "itunes-hk":
			if strings.HasPrefix(id, "itunes-hk-") {
				streamURL = strings.TrimPrefix(id, "itunes-hk-")
			}
		default:
			// 未知平台，跳过 stream URL 注入（artwork 和 lyric_url 仍可能已注入）
			continue
		}

		if streamURL == "" {
			// stream URL 为空，但 artwork 和 lyric_url 已处理，继续下一首
			continue
		}

		// `url` 是 frontend 优先字段（无 5 分钟失效窗口，netease 公开外链不验 referrer）。
		song["url"] = streamURL
		// `_streamUrl` + `_streamExpiresAt` 作为 fallback cache 字段（兼容旧版 cascade）。
		song["_streamUrl"] = streamURL
		song["_streamExpiresAt"] = expiresAt
	}
	out, err := json.Marshal(resp)
	if err != nil {
		return body
	}
	return out
}
