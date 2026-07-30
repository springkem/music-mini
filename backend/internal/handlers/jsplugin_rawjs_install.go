package handlers

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"songloft/internal/jsplugin"
)

// rawJSInstallRequest raw .js 安装请求
type rawJSInstallRequest struct {
	URL  string `json:"url"`
	Name string `json:"name,omitempty"`
}

// rawJSInstallResponse raw .js 安装响应
type rawJSInstallResponse struct {
	OK           bool     `json:"ok"`
	PluginID     int64    `json:"plugin_id"`
	EntryPath    string   `json:"entry_path"`
	Name         string   `json:"name"`
	Version      string   `json:"version"`
	Capabilities []string `json:"capabilities,omitempty"`
	Error        string   `json:"error,omitempty"`
}

// rawJSInstallErrorResponse 安装失败响应
type rawJSInstallErrorResponse struct {
	Error  string `json:"error"`
	Detail string `json:"detail"`
}

// handleInstallRawJS 处理 POST /api/v1/jsplugins/install-raw-js
// 接受 {"url": "https://...plugin.js", "name": "可选名称"}
// 下载 raw .js，打包成最小 .jsplugin.zip，复用 InstallFromUpload 完成 DB register + sandbox load。
func (h *JSPluginHandler) handleInstallRawJS(w http.ResponseWriter, r *http.Request) {
	var req rawJSInstallRequest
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

	// [2026-07-27] 先下载探测: 如果 URL 返回 JSON manifest (含 plugins 数组),
	//    则 fan-out 递归安装每个 plugin URL, 返回 multi-result 响应
	if manifestPlugins, isManifest, mErr := fetchAndDetectManifest(r.Context(), req.URL); mErr != nil {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "下载失败",
			Detail: mErr.Error(),
		})
		return
	} else if isManifest {
		results := h.installPluginsFromManifest(r.Context(), manifestPlugins, req.Name)
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"ok":            true,
			"manifest":      true,
			"total":         len(results),
			"success":       countSuccess(results),
			"failed":        len(results) - countSuccess(results),
			"results":       results,
			"message":       fmt.Sprintf("manifest 处理完成: %d 个插件", len(results)),
		})
		return
	}

	// 1. 下载 raw .js 文件
	client := &http.Client{Timeout: 15 * time.Second}
	reqHTTP, err := http.NewRequestWithContext(r.Context(), "GET", req.URL, nil)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "构造请求失败",
			Detail: err.Error(),
		})
		return
	}
	reqHTTP.Header.Set("User-Agent", "MusicProPluginInstaller/1.0")

	resp, err := client.Do(reqHTTP)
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

	// 限制 5MB
	body, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, installErrorResponse{
			Error:  "读取失败",
			Detail: err.Error(),
		})
		return
	}

	// 2. 提取插件名和版本
	pluginName := req.Name
	if pluginName == "" {
		pluginName = extractPluginName(body)
	}
	if pluginName == "" {
		pluginName = extractPluginNameFromURL(req.URL)
	}
	if pluginName == "" {
		writeJSON(w, http.StatusBadRequest, installErrorResponse{
			Error:  "无法识别插件名",
			Detail: "无法从源码或 URL 提取 plugin name，请确保 module.exports.name 定义正确，或显式传入 name 参数",
		})
		return
	}

	// [2026-07-27] 单 plugin install: 委托 installSingleRawJS 完成 manifest 打包 + zipHash sanity + DB register + enable
	if err := h.installSingleRawJS(r.Context(), pluginName, body); err != nil {
		writeJSON(w, http.StatusInternalServerError, installErrorResponse{
			Error:  "安装失败",
			Detail: err.Error(),
		})
		return
	}

	// 从 DB 查询刚装的 plugin info 返回
	entryPath := sanitizeEntryPath(pluginName)
	existing, err := h.repo.GetByEntryPath(r.Context(), entryPath)
	if err == nil && existing != nil {
		writeJSON(w, http.StatusOK, rawJSInstallResponse{
			OK:        true,
			PluginID:  existing.ID,
			EntryPath: existing.EntryPath,
			Name:      existing.Name,
			Version:   existing.Version,
		})
		return
	}

	// [2026-07-27] handleInstallRawJS 上面应已经 return OK; 此处 fallback 仅写 internal error
	writeJSON(w, http.StatusInternalServerError, installErrorResponse{
		Error:  "install succeeded but DB row not found",
		Detail: "unexpected: installSingleRawJS returned nil but GetByEntryPath is empty",
	})
}

// createMinimalPluginZip 创建最小的 .jsplugin.zip 文件
func createMinimalPluginZip(mainFileName string, mainContent []byte, manifestName string, manifestContent []byte) ([]byte, error) {
	buf := new(bytes.Buffer)
	w := zip.NewWriter(buf)

	// 写入 plugin.json
	if err := addFileToZip(w, manifestName, manifestContent); err != nil {
		return nil, err
	}

	// 写入 main.js
	if err := addFileToZip(w, mainFileName, mainContent); err != nil {
		return nil, err
	}

	if err := w.Close(); err != nil {
		return nil, err
	}

	return buf.Bytes(), nil
}

// addFileToZip 添加文件到 ZIP writer
func addFileToZip(w *zip.Writer, name string, content []byte) error {
	f, err := w.Create(name)
	if err != nil {
		return err
	}
	_, err = f.Write(content)
	return err
}

// computeCanonicalZipHash 直接委托 jsplugin.ComputeCanonicalZipHash (<path>\n<sha256>\n 规范化格式)。
// 与 InstallFromUpload 内 [6] 步骤使用同一算法，确保 manifest 声明的 zipHash 与实际一致。
func computeCanonicalZipHash(zipData []byte) (string, error) {
	return jsplugin.ComputeCanonicalZipHash(zipData)
}

// extractCapabilities 从源码中提取 capabilities / platform 信息
func extractCapabilities(code []byte) []string {
	var caps []string

	// 提取 platform
	rePlatform := regexp.MustCompile(`module\.exports\.platform\s*=\s*["']([^"']+)["']`)
	if m := rePlatform.FindSubmatch(code); len(m) >= 2 {
		caps = append(caps, "platform:"+string(m[1]))
	}

	// 提取 capabilities 数组
	reCaps := regexp.MustCompile(`module\.exports\.capabilities\s*=\s*\[([^\]]+)\]`)
	if m := reCaps.FindSubmatch(code); len(m) >= 2 {
		items := strings.Split(string(m[1]), ",")
		for _, item := range items {
			item = strings.TrimSpace(item)
			item = strings.Trim(item, "\"'")
			if item != "" {
				caps = append(caps, item)
			}
		}
	}

	return caps
}

// sanitizeEntryPath 清理 entryPath（kebab-case）
func sanitizeEntryPath(name string) string {
	re := regexp.MustCompile(`[^a-zA-Z0-9_\.\-]`)
	safe := re.ReplaceAllString(name, "_")
	safe = strings.TrimSpace(safe)
	safe = strings.ToLower(safe)
	safe = strings.ReplaceAll(safe, "_", "-")
	safe = strings.Trim(safe, "-")
	if safe == "" {
		safe = "plugin"
	}
	return safe
}

// sha256Hex 计算 SHA256 hex string
func sha256Hex(data []byte) string {
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:])
}


// [2026-07-27] manifestPluginEntry JSON manifest 内的 plugin 条目 (yuanli.json 风格)
type manifestPluginEntry struct {
	Name    string `json:"name"`
	URL     string `json:"url"`
	Version string `json:"version"`
}

type manifestWrapper struct {
	Plugins []manifestPluginEntry `json:"plugins"`
}

type manifestInstallResult struct {
	URL         string   `json:"url"`
	Name        string   `json:"name"`
	PluginID    int64    `json:"plugin_id,omitempty"`
	EntryPath   string   `json:"entry_path,omitempty"`
	Version     string   `json:"version,omitempty"`
	Capabilities []string `json:"capabilities,omitempty"`
	Success     bool     `json:"success"`
	Error       string   `json:"error,omitempty"`
	Skipped     bool     `json:"skipped,omitempty"`
}

// fetchAndDetectManifest 下载 URL 并探测是否为 JSON manifest
func fetchAndDetectManifest(ctx context.Context, rawURL string) ([]manifestPluginEntry, bool, error) {
	client := &http.Client{Timeout: 30 * time.Second}
	req, err := http.NewRequestWithContext(ctx, "GET", rawURL, nil)
	if err != nil {
		return nil, false, err
	}
	req.Header.Set("User-Agent", "MusicProPluginInstaller/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return nil, false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, false, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if err != nil {
		return nil, false, err
	}
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || (trimmed[0] != '{' && trimmed[0] != '[') {
		return nil, false, nil
	}
	var m manifestWrapper
	if err := json.Unmarshal(body, &m); err != nil {
		return nil, false, nil
	}
	if len(m.Plugins) == 0 {
		return nil, false, nil
	}
	return m.Plugins, true, nil
}

// installPluginsFromManifest fan-out 递归装每个 plugin URL
func (h *JSPluginHandler) installPluginsFromManifest(ctx context.Context, entries []manifestPluginEntry, namePrefix string) []manifestInstallResult {
	results := make([]manifestInstallResult, 0, len(entries))
	for _, e := range entries {
		res := manifestInstallResult{URL: e.URL, Name: e.Name}

		existing, _ := h.repo.GetByEntryPath(ctx, sanitizeEntryPath(e.Name))
		if existing != nil {
			res.Skipped = true
			res.Success = true
			res.PluginID = existing.ID
			res.EntryPath = existing.EntryPath
			res.Version = existing.Version
			results = append(results, res)
			continue
		}

		client := &http.Client{Timeout: 15 * time.Second}
		req, err := http.NewRequestWithContext(ctx, "GET", e.URL, nil)
		if err != nil {
			res.Error = err.Error()
			results = append(results, res)
			continue
		}
		req.Header.Set("User-Agent", "MusicProPluginInstaller/1.0")
		resp, err := client.Do(req)
		if err != nil {
			res.Error = err.Error()
			results = append(results, res)
			continue
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
		resp.Body.Close()
		if err != nil {
			res.Error = err.Error()
			results = append(results, res)
			continue
		}

		// 用 manifest 嘅 name + URL filename 嘅 basename 作为 hintName 链
		// (混淆代码 extract 唔到 name 时也能保持 entry_path unique)
		hintName := e.Name
		// 如果 manifest name sanitize 后被完全洗走 (eg "酷gou" -> "gou"), 
		// 改用 URL filename basename 作为 hint, 这样 entry_path 仍然有辨识度
		if hintName == "" || len([]rune(hintName)) <= 1 {
			hintName = extractPluginNameFromURL(e.URL)
		} else {
			// 如果 sanitize 后嘅 hint 唔同 URL basename (典型例子: manifest name="酷gou"
			// sanitize 后="gou", URL basename="kg"), 优先用 URL basename (更易辨识)
			urlHint := extractPluginNameFromURL(e.URL)
			sanitizedHint := sanitizeEntryPath(hintName)
			if urlHint != "" && urlHint != sanitizedHint {
				hintName = urlHint
			}
		}
		if perr := h.installSingleRawJS(ctx, hintName, body); perr != nil {
			res.Error = perr.Error()
			results = append(results, res)
			continue
		}

		if created, gerr := h.repo.GetByEntryPath(ctx, sanitizeEntryPath(e.Name)); gerr == nil && created != nil {
			res.Success = true
			res.PluginID = created.ID
			res.EntryPath = created.EntryPath
			res.Version = created.Version
		} else {
			res.Success = true
		}
		results = append(results, res)
	}
	return results
}

// countSuccess 统计成功数
func countSuccess(results []manifestInstallResult) int {
	c := 0
	for _, r := range results {
		if r.Success {
			c++
		}
	}
	return c
}

// installSingleRawJS 抽出 handleInstallRawJS 主体逻辑成独立函数
func (h *JSPluginHandler) installSingleRawJS(ctx context.Context, hintName string, body []byte) error {
	pluginName := hintName
	if pluginName == "" {
		pluginName = extractPluginName(body)
	}
	if pluginName == "" {
		pluginName = "plugin"
	}
	pluginVersion := extractPluginVersion(body)
	if pluginVersion == "" {
		pluginVersion = "0.0.0"
	}
	entryPath := sanitizeEntryPath(pluginName)
	entryHash := sha256Hex(body)

	manifest := map[string]interface{}{
		"name":        pluginName,
		"version":     pluginVersion,
		"entryPath":   entryPath,
		"main":        entryPath + ".js",
		"permissions": []string{},
		"entryHash":   entryHash,
	}
	manifestJSON, err := json.Marshal(manifest)
	if err != nil {
		return fmt.Errorf("生成 manifest 失败: %w", err)
	}

	zipData, err := createMinimalPluginZip(entryPath+".js", body, "plugin.json", manifestJSON)
	if err != nil {
		return fmt.Errorf("打包失败: %w", err)
	}
	zipHash, err := computeCanonicalZipHash(zipData)
	if err != nil {
		return fmt.Errorf("计算 zip hash 失败: %w", err)
	}
	manifest["zipHash"] = zipHash
	manifestJSON, err = json.Marshal(manifest)
	if err != nil {
		return fmt.Errorf("生成 manifest 失败: %w", err)
	}
	zipData, err = createMinimalPluginZip(entryPath+".js", body, "plugin.json", manifestJSON)
	if err != nil {
		return fmt.Errorf("打包失败: %w", err)
	}

	if pack2Hash, hashErr := computeCanonicalZipHash(zipData); hashErr == nil && pack2Hash != zipHash {
		slog.Warn("rawjs install: pack#2 hash drift, repacking with correct hash",
			"declared_zip_hash", zipHash,
			"pack2_actual_zip_hash", pack2Hash,
			"entry_path", entryPath,
		)
		manifest["zipHash"] = pack2Hash
		if remarshaled, mErr := json.Marshal(manifest); mErr == nil {
			manifestJSON = remarshaled
			if repacked, rErr := createMinimalPluginZip(entryPath+".js", body, "plugin.json", manifestJSON); rErr == nil {
				zipData = repacked
				zipHash = pack2Hash
			}
		}
	}

	existing, err := h.repo.GetByEntryPath(ctx, entryPath)
	if err == nil && existing != nil {
		updated, updErr := h.packageMgr.Update(existing.ID, zipData)
		if updErr != nil {
			return updErr
		}
		if h.manager != nil && updated.Status == jsplugin.JSPluginStatusActive {
			if reloadErr := h.manager.ReloadPlugin(ctx, updated.EntryPath); reloadErr != nil {
				slog.Warn("reload plugin after rawjs update failed", "entryPath", updated.EntryPath, "error", reloadErr)
			}
		}
		return nil
	}

	plugin, _, err := h.packageMgr.InstallFromUpload(zipData)
	if err != nil {
		return err
	}
	if h.manager != nil {
		if enableErr := h.manager.EnablePlugin(ctx, plugin.ID); enableErr != nil {
			slog.Warn("auto-enable plugin after rawjs install failed", "entryPath", plugin.EntryPath, "error", enableErr)
		}
	}
	return nil
}
