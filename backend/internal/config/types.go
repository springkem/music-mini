package config

import (
	"os"
	"strconv"
	"strings"
)

// AppConfig 应用配置
type AppConfig struct {
	Port                    string
	DBPath                  string
	Username                string
	Password                string
	BasePath                string
	UsingDefaultCredentials bool
	MusicDir                string // 移动端传入的音乐目录（非空时覆盖 DB 中的 music_path 默认值）
	// Online search (xiaomusic-online bridge)
	XiaoMusicOnlineURL      string   // empty = feature disabled
	XiaoMusicOnlineDisabled []string // platform keys filtered out by default
	MaxConcurrentDownloads  int      // default 2
}

// NewAppConfig 创建 AppConfig（供 mobile 包等非 CLI 入口使用，不依赖 flag.Parse）
func NewAppConfig(port, dbPath, username, password, basePath string) *AppConfig {
	usingDefault := username == "" || password == ""
	if username == "" {
		username = "admin"
	}
	if password == "" {
		password = "admin"
	}

	maxDownloads := 2
	if v := os.Getenv("MAX_CONCURRENT_DOWNLOADS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			maxDownloads = n
		}
	}
	disabledStr := os.Getenv("XIAOMUSIC_ONLINE_DISABLED_PLATFORMS")
	var disabled []string
	if disabledStr != "" {
		disabled = strings.Split(disabledStr, ",")
	}

	return &AppConfig{
		Port:                     port,
		DBPath:                   dbPath,
		Username:                 username,
		Password:                 password,
		BasePath:                 basePath,
		UsingDefaultCredentials:  usingDefault,
		XiaoMusicOnlineURL:       os.Getenv("XIAOMUSIC_ONLINE_URL"),
		XiaoMusicOnlineDisabled:  disabled,
		MaxConcurrentDownloads:   maxDownloads,
	}
}