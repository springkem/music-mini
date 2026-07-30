package handlers

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"songloft/internal/jsplugin"

	"github.com/go-chi/chi/v5"
)

// JSPluginInstallHandler 处理用户从 URL 安装第三方插件。
type JSPluginInstallHandler struct {
	pluginManager *jsplugin.Manager
	pluginsDir    string
}

// NewJSPluginInstallHandler 创建 install handler。
func NewJSPluginInstallHandler(pm *jsplugin.Manager, pluginsDir string) *JSPluginInstallHandler {
	return &JSPluginInstallHandler{
		pluginManager: pm,
		pluginsDir:    pluginsDir,
	}
}

// installRequest 安装请求体
type installRequest struct {
	URL string `json:"url"`
}

// installResponse 安装成功响应
type installResponse struct {
	OK       bool   `json:"ok"`
	PluginID string `json:"plugin_id"`
	Name     string `json:"name"`
	Version  string `json:"version"`
}

// installErrorResponse 安装失败响应
type installErrorResponse struct {
	Error  string `json:"error"`
	Detail string `json:"detail"`
}

// RegisterRoutesOnRoot 在 root-level router 注册（绕过 auth）。
func (h *JSPluginInstallHandler) RegisterRoutesOnRoot(r chi.Router) {
	r.Post("/api/v1/jsplugin/install", h.handleInstall)
}

// handleInstall 处理 POST /api/v1/jsplugin/install
// 接受 {"url": "https://..."}，下载 .js 文件，写入 data/jsplugins/，触发重载。
func (h *JSPluginInstallHandler) handleInstall(w http.ResponseWriter, r *http.Request) {
	var req installRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "请求格式错误",
			Detail: err.Error(),
		})
		return
	}

	if req.URL == "" {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "URL 不能为空",
			Detail: "missing url field",
		})
		return
	}

	// 1. 下载插件文件
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Get(req.URL)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "下载失败",
			Detail: err.Error(),
		})
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "下载失败",
			Detail: fmt.Sprintf("HTTP %d", resp.StatusCode),
		})
		return
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20)) // 最大 10MB
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, installErrorResponse{
			Error:  "读取失败",
			Detail: err.Error(),
		})
		return
	}

	// 2. 提取插件名（从 module.exports.name 或 URL 文件名）
	pluginName := extractPluginName(body)
	if pluginName == "" {
		pluginName = extractPluginNameFromURL(req.URL)
	}
	if pluginName == "" {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "无法识别插件名",
			Detail: "无法从源码或 URL 提取 plugin name，请确保 module.exports.name 定义正确",
		})
		return
	}

	// 3. 提取版本号
	pluginVersion := extractPluginVersion(body)

	// 4. 生成安全的文件名
	safeName := sanitizeFilename(pluginName)
	fileName := safeName + ".js"

	// 5. 确保 pluginsDir 存在
	if err := os.MkdirAll(h.pluginsDir, 0755); err != nil {
		writeJSON(w, http.StatusInternalServerError, installErrorResponse{
			Error:  "目录创建失败",
			Detail: err.Error(),
		})
		return
	}

	// 6. 写入文件
	filePath := filepath.Join(h.pluginsDir, fileName)
	if err := os.WriteFile(filePath, body, 0644); err != nil {
		writeJSON(w, http.StatusInternalServerError, installErrorResponse{
			Error:  "保存失败",
			Detail: err.Error(),
		})
		return
	}

	slog.Info("jsplugin installed from URL",
		"url", req.URL,
		"name", pluginName,
		"version", pluginVersion,
		"file", fileName,
	)

	// 7. 返回成功
	writeJSON(w, http.StatusOK, installResponse{
		OK:       true,
		PluginID: safeName,
		Name:     pluginName,
		Version:  pluginVersion,
	})
}

// extractPluginName 从 JS 源码中提取 plugin name。
// 按优先级依次尝试：
//   1. module.exports.name = "..."
//   2. const PLUGIN_NAME = "..."
//   3. const name = "..."
//   4. // @name ...
// 都失败则返回空字符串，由调用方回退到 extractPluginNameFromURL。
func extractPluginName(code []byte) string {
	patterns := []string{
		`module\.exports\.name\s*=\s*["']([^"']+)["']`,   // module.exports.name = "xxx"
		`const\s+PLUGIN_NAME\s*=\s*["']([^"']+)["']`,      // const PLUGIN_NAME = "xxx"
		`const\s+name\s*=\s*["']([^"']+)["']`,             // const name = "xxx"
		`//\s*@name\s+(.+)`,                                // // @name xxx
	}
	for _, p := range patterns {
		re := regexp.MustCompile(p)
		matches := re.FindSubmatch(code)
		if len(matches) >= 2 {
			return strings.TrimSpace(string(matches[1]))
		}
	}
	return ""
}

// extractPluginNameFromURL 从 URL 最后一个路径段提取文件名（去掉扩展名）。
// extractPluginNameFromURL 从 URL 路径末段提取 plugin name。
// 2026-07-28 Music Mini 58099 fix：basename==index 时（例如 .../bilibili/index.js），
// 退回用倒数第二段（bilibili）作 name，避免同 .../kuaishou/index.js 撞 entry_path。
func extractPluginNameFromURL(rawURL string) string {
	if idx := strings.Index(rawURL, "?"); idx >= 0 {
		rawURL = rawURL[:idx]
	}
	// 切成 segments
	noScheme := rawURL
	if i := strings.Index(noScheme, "://"); i >= 0 {
		noScheme = noScheme[i+3:]
		if j := strings.Index(noScheme, "/"); j >= 0 {
			noScheme = noScheme[j:]
		} else {
			noScheme = ""
		}
	}
	segments := strings.Split(strings.Trim(noScheme, "/"), "/")
	if len(segments) == 0 {
		return ""
	}
	last := segments[len(segments)-1]
	if ext := filepath.Ext(last); ext != "" {
		last = last[:len(last)-len(ext)]
	}
	if strings.EqualFold(last, "index") && len(segments) >= 2 {
		parent := segments[len(segments)-2]
		// skip generic parent names like "dist", "src", "raw", "master", "main"
		switch strings.ToLower(parent) {
		case "dist", "src", "raw", "master", "main", "build", "release", "releases":
			// 再上溯一段
			if len(segments) >= 3 {
				return segments[len(segments)-3]
			}
		}
		return parent
	}
	return last
}

// extractPluginVersion 从 JS 源码中提取 module.exports.version 的值。
func extractPluginVersion(code []byte) string {
	re := regexp.MustCompile(`module\.exports\.version\s*=\s*["']([^"']+)["']`)
	matches := re.FindSubmatch(code)
	if len(matches) >= 2 {
		return string(matches[1])
	}
	return "0.0.0"
}

// sanitizeFilename 清理文件名中的非法字符。
func sanitizeFilename(name string) string {
	re := regexp.MustCompile(`[^a-zA-Z0-9_\.\-]`)
	safe := re.ReplaceAllString(name, "_")
	safe = strings.TrimSpace(safe)
	if safe == "" {
		safe = "plugin"
	}
	return safe
}
