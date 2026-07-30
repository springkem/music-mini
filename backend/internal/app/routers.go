package app

import (
	"fmt"
	"net/http"
	"runtime/debug"
	"strings"

	"path/filepath"

	"songloft/internal/handlers"
	app_middleware "songloft/internal/middleware"
	"songloft/internal/services"

	"github.com/hanxi/tracely/sdk/go/tracely"

	"github.com/go-chi/chi/v5"
	chi_middleware "github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
)

func (a *App) setupRouter() {
	// 设置基础路由（含中间件注册）
	a.setupBaseRouter()

	// API v1 路由组
	a.setupAPIV1Router()

	// JS 插件运行时路由（必须在中间件注册之后）
	// 静态资源路由（无需认证）+ 加载 publicPaths 缓存
	a.jsPluginManager.RegisterStaticRoutes(a.router)
	// API 转发路由（需要认证，publicPaths 声明的路径除外）
	a.router.Group(func(r chi.Router) {
		r.Use(app_middleware.AuthMiddleware(a.authService, a.jsPluginManager))
		a.jsPluginManager.RegisterAPIRoutes(r)
	})
}

func (a *App) setupAPIV1Router() {
	authHandler := handlers.NewAuthHandler(a.authService)
	hlsHandler := handlers.NewHLSHandler(a.songService, a.configService)
	songHandler := handlers.NewSongHandler(
		a.songService,
		a.cacheService,
		&reassignAdapter{orch: a.sourceOrchestrator, s: a.songService},
		a.lyricFetcher,
		hlsHandler,
		a.playActivity,
	)
	songHandler.SetGetMusicPath(a.scanner.GetMusicPath)
	songHandler.SetPlayBroadcaster(&playEventBroadcastAdapter{m: a.jsPluginManager})
	songHandler.SetLyricSearcher(a.jsPluginManager)
	songHandler.SetMetadataRefresher(a.metadataRefresher)
	songHandler.SetConfigService(a.configService)
	songHandler.SetURLResolver(a.urlResolver)
	playlistHandler := handlers.NewPlaylistHandler(a.playlistService, a.songService)
	artistHandler := handlers.NewArtistHandler(a.artistCoverService, a.songService)
	albumHandler := handlers.NewAlbumHandler(a.albumService)
	virtualArtistHandler := handlers.NewVirtualArtistHandler(a.virtualArtistService)
	configHandler := handlers.NewConfigHandler(a.configService)
	scanHandler := handlers.NewScanHandler(a.songService, a.scanner, a.configService)
	fingerprintService := services.NewFingerprintService(a.db.SongRepository())
	scanHandler.SetFingerprintService(fingerprintService)
	a.songService.SetFingerprintService(fingerprintService)

	// music_path 写后回调：重建 Scanner 并清理排除目录中的歌曲。
	// 两条入口都触发同一副作用，保持 admin /configs PUT 与业务 /settings/music-path PUT 行为对齐。
	musicPathChanged := func() { a.onMusicPathConfigChanged(scanHandler) }
	scanHandler.SetOnMusicPathChanged(musicPathChanged)
	scanHandler.SetOnAutoScanChanged(func(cfg services.AutoScanConfig) {
		a.autoScanner.ApplyConfig(cfg)
	})
	configHandler.SetOnConfigChanged(func(key string) {
		switch key {
		case "music_path":
			musicPathChanged()
		case "auto_scan":
			cfg := a.autoScanner.GetConfig()
			a.autoScanner.ApplyConfig(cfg)
		}
	})
	versionHandler := handlers.NewVersionHandler()
	healthHandler := handlers.NewHealthHandler()
	upgradeHandler := handlers.NewUpgradeHandler(a.upgradeService)
	proxyHandler := handlers.NewProxyHandler()

	// 创建缓存处理器（使用 App 的 cacheService 和 configService）
	cacheHandler := handlers.NewCacheHandler(
		a.cacheService,
		a.configService,
	)

	// 创建日志等级处理器（持有 App 的 LevelVar，PUT 时即时切换运行时等级）
	logHandler := handlers.NewLogHandler(a.configService, a.logLevelVar)

	// 创建 JS 插件管理处理器
	jsPluginHandler := handlers.NewJSPluginHandler(
		a.jsPluginManager.Packager(),
		a.db.JSPluginRepository(),
		a.jsPluginManager,
		a.sourceMetrics,
		a.configService,
		a.db,
	)

	// 创建用户管理处理器
	userHandler := handlers.NewUserHandler(a.userService)

	// 创建推荐处理器（基于本地歌曲库，不依赖 xiaomusic）
	recommendHandler := handlers.NewRecommendHandler(a.db.SongRepository())

	// 创建在线推荐处理器（通过 JS Plugin Engine 调用 recommend-hot 插件）
	onlineRecHandler := handlers.NewOnlineRecommendHandler(a.jsPluginManager)

	// 创建聚合推荐处理器（遍历所有已安装插件，纪律 #9：唔硬编码）
	aggregatedRecHandler := handlers.NewAggregatedRecommendHandler(a.jsPluginManager)

	// CP11: 聚合搜索处理器（fan-out 6 个 source plugin 嘅 /search/aggregate + /search/hot）
	aggregatedSearchHandler := handlers.NewAggregatedSearchHandler(a.jsPluginManager)

	// 创建插件安装处理器（用户从 URL 安装第三方插件）
	jsPluginInstallHandler := handlers.NewJSPluginInstallHandler(
		a.jsPluginManager,
		filepath.Join(a.jsPluginManager.PluginsDir()),
	)

	// 推荐功能 root-level 路由（绕过 catch-all middleware 防止 auth 拦截）
	// 呢度喺 a.router root 注册完整路径，避免被 /api/v1/jsplugin/{entryPath}/* catch-all 抢先拦截。
	recommendHandler.RegisterRoutesOnRoot(a.router)
	onlineRecHandler.RegisterRoutesOnRoot(a.router)
	aggregatedRecHandler.RegisterRoutesOnRoot(a.router)
	aggregatedSearchHandler.RegisterRoutesOnRoot(a.router)
	jsPluginInstallHandler.RegisterRoutesOnRoot(a.router)


	a.router.Route("/api/v1", func(r chi.Router) {
		// 认证模块路由
		r.Post("/auth/login", authHandler.Login)
		r.Post("/auth/refresh", authHandler.RefreshToken)

		// 版本信息
		r.Get("/version", versionHandler.GetVersion)

		// 健康检查
		r.Get("/health", healthHandler.CheckHealth)

		// 推荐功能（无需认证，基于本地歌曲库）
		recommendHandler.RegisterRoutes(r)

		// 在线推荐功能（通过 JS Plugin Engine 调用 recommend-hot 插件）
		onlineRecHandler.RegisterRoutes(r)

		// 需要授权的路由组
		r.Group(func(r chi.Router) {
			r.Use(app_middleware.AuthMiddleware(a.authService))

			// 认证相关
			r.Post("/auth/logout", authHandler.Logout)
			r.Get("/auth/tokens", authHandler.ListTokens)
			r.Get("/auth/tokens/{token_id}", authHandler.GetTokenInfo)
			r.Delete("/auth/tokens/{token_id}", authHandler.RevokeToken)
			r.Get("/auth/me", userHandler.GetCurrentUser)

			// 歌曲管理模块
			r.Get("/songs", songHandler.ListSongs)
			r.Get("/songs/ids", songHandler.ListSongIDs)
			r.Post("/songs/remote", songHandler.AddRemoteSongs)
			r.Post("/songs/radio", songHandler.AddRadios)
			r.Post("/songs/clean", songHandler.CleanInvalidSongs)
			r.Post("/songs/batch-delete", songHandler.BatchDeleteSongs)
			r.Get("/songs/duplicates", songHandler.GetDuplicates)
			r.Get("/songs/{id}", songHandler.GetSong)
			r.Put("/songs/{id}", songHandler.UpdateSong)
			r.Delete("/songs/{id}", songHandler.DeleteSong)
			r.Put("/songs/{id}/lyrics", songHandler.UpdateSongLyrics)
			r.Put("/songs/{id}/tags", songHandler.WriteTags)
			r.Post("/songs/organize", songHandler.OrganizeSongs)
			r.Post("/songs/{id}/activate", songHandler.ActivateSong)
			r.Post("/songs/{id}/played", songHandler.SongPlayed)
			r.Post("/songs/rename-artist", songHandler.RenameArtist)
			r.Get("/settings/remote-title-source", songHandler.GetRemoteTitleSourceSetting)
			r.Put("/settings/remote-title-source", songHandler.UpdateRemoteTitleSourceSetting)
			r.Post("/songs/refresh-metadata", songHandler.StartMetadataRefresh)
			r.Get("/songs/refresh-metadata/progress", songHandler.GetMetadataRefreshProgress)
			r.Post("/songs/refresh-metadata/cancel", songHandler.CancelMetadataRefresh)

			// 歌曲封面/歌词自动补全
			r.Post("/songs/enrich", a.enrichHandler.BatchEnrich)
			r.Post("/songs/{id}/enrich", a.enrichHandler.SingleEnrich)
			r.Get("/enrich/tasks", a.enrichHandler.ListTasks)
			r.Get("/enrich/tasks/{id}", a.enrichHandler.GetTask)
			r.Delete("/enrich/tasks/{id}", a.enrichHandler.CancelTask)

			// 歌单管理模块
			backupHandler := handlers.NewBackupHandler(a.backupService)
			r.Get("/playlists/export", backupHandler.ExportPlaylists)
			r.Post("/playlists/import", backupHandler.ImportPlaylists)
			r.Get("/playlists", playlistHandler.ListPlaylists)
			r.Post("/playlists", playlistHandler.CreatePlaylist)
			r.Put("/playlists/reorder", playlistHandler.ReorderPlaylists)
			r.Get("/playlists/{id}", playlistHandler.GetPlaylist)
			r.Put("/playlists/{id}", playlistHandler.UpdatePlaylist)
			r.Delete("/playlists/{id}", playlistHandler.DeletePlaylist)
			r.Post("/playlists/batch-delete", playlistHandler.BatchDeletePlaylists)

			// 歌单内歌曲操作
			r.Get("/playlists/{id}/songs", playlistHandler.GetPlaylistSongs)
			r.Post("/playlists/{id}/songs", playlistHandler.AddSongToPlaylist)
			r.Put("/playlists/{id}/songs/reorder", playlistHandler.ReorderPlaylistSongs)
			r.Delete("/playlists/{id}/songs/{songId}", playlistHandler.RemoveSongFromPlaylist)
			r.Put("/playlists/{id}/visibility", playlistHandler.SetPlaylistVisibility)
			r.Post("/playlists/{id}/touch", playlistHandler.TouchPlaylist)
			r.Post("/playlists/{id}/cover", playlistHandler.UploadPlaylistCover)
			r.Get("/playlists/{id}/cover", playlistHandler.GetPlaylistCover)

			// 歌手封面 API(GET/PUT/DELETE by artist name)
			r.Get("/artists/{name}/cover", artistHandler.GetArtistCover)
			r.Head("/artists/{name}/cover", artistHandler.GetArtistCover)
			r.Put("/artists/{name}/cover", artistHandler.PutArtistCover)
			r.Delete("/artists/{name}/cover", artistHandler.DeleteArtistCover)

			// 虚拟歌手(用户自建空歌手,无 songs 关联,可选自定义封面)
			r.Get("/virtual-artists", virtualArtistHandler.List)
			r.Post("/virtual-artists", virtualArtistHandler.Create)
			r.Delete("/virtual-artists/{id}", virtualArtistHandler.Delete)

			// Albums 页用聚合查询，album cover fallback chain: song cover -> artist custom cover
			r.Get("/albums", albumHandler.ListAlbums)
			r.Get("/albums/{name}", albumHandler.GetAlbum)
			r.Patch("/albums/{name}", albumHandler.RenameAlbum)

			// 在线音乐搜索 (xiaomusic-online bridge)
			r.Get("/online/platforms", a.onlineHandler.ListPlatforms)
			r.Get("/online/search", a.onlineHandler.Search)
			r.Post("/online/play", a.onlineHandler.Play)
			// 下载相关 routes (Task 4 启用)
			r.Post("/online/download", a.onlineHandler.Download)
			r.Get("/online/tasks", a.onlineHandler.ListTasks)
			r.Get("/online/tasks/{id}", a.onlineHandler.GetTask)
			r.Delete("/online/tasks/{id}", a.onlineHandler.CancelTask)

			// 外部下载 (xiaomusic yt-dlp)
			r.Post("/online/external-download/playlist", a.externalDownloadHandler.DownloadPlaylist)
			r.Post("/online/external-download/single", a.externalDownloadHandler.DownloadSingle)
			r.Get("/online/external-download/progress", a.externalDownloadHandler.GetProgress)
			r.Post("/online/external-download/pause", a.externalDownloadHandler.PauseTask)
			r.Post("/online/external-download/resume", a.externalDownloadHandler.ResumeTask)
			r.Post("/online/external-download/stop", a.externalDownloadHandler.StopTask)
			r.Post("/online/external-download/restart", a.externalDownloadHandler.RestartTask)
			r.Post("/online/external-download/delete", a.externalDownloadHandler.DeleteTask)
			r.Post("/online/external-download/clear-completed", a.externalDownloadHandler.ClearCompleted)

			r.Get("/settings/hls-proxy", hlsHandler.GetProxySetting)
			r.Put("/settings/hls-proxy", hlsHandler.UpdateProxySetting)
			r.Get("/settings/music-path", scanHandler.GetMusicPathSetting)
			r.Put("/settings/music-path", scanHandler.UpdateMusicPathSetting)
			r.Get("/settings/scan-playlist-mode", scanHandler.GetPlaylistModeSetting)
			r.Put("/settings/scan-playlist-mode", scanHandler.UpdatePlaylistModeSetting)
			r.Get("/settings/scan-auto-create-playlists", scanHandler.GetAutoCreatePlaylistsSetting)
			r.Put("/settings/scan-auto-create-playlists", scanHandler.UpdateAutoCreatePlaylistsSetting)
			r.Get("/settings/scan-title-source", scanHandler.GetScanTitleSourceSetting)
			r.Put("/settings/scan-title-source", scanHandler.UpdateScanTitleSourceSetting)
			r.Get("/settings/auto-scan", scanHandler.GetAutoScanSetting)
			r.Put("/settings/auto-scan", scanHandler.UpdateAutoScanSetting)
			r.Get("/settings/log-level", logHandler.GetLevelSetting)
			r.Put("/settings/log-level", logHandler.UpdateLevelSetting)
			r.Get("/settings/plugin-registries", jsPluginHandler.GetRegistriesSetting)
			r.Put("/settings/plugin-registries", jsPluginHandler.UpdateRegistriesSetting)
			r.Get("/settings/http-proxy", jsPluginHandler.GetHttpProxySetting)
			r.Put("/settings/http-proxy", jsPluginHandler.UpdateHttpProxySetting)
			r.Get("/settings/plugin-keep-alive", jsPluginHandler.GetPluginKeepAliveSetting)
			r.Put("/settings/plugin-keep-alive", jsPluginHandler.UpdatePluginKeepAliveSetting)
			r.Get("/settings/tab-config", configHandler.GetTabConfigSetting)
			r.Put("/settings/tab-config", configHandler.UpdateTabConfigSetting)
			r.Get("/settings/user-preferences", configHandler.GetUserPreferencesSetting)
			r.Put("/settings/user-preferences", configHandler.UpdateUserPreferencesSetting)
			r.Get("/settings/equalizer", configHandler.GetEqualizerSetting)
			r.Put("/settings/equalizer", configHandler.UpdateEqualizerSetting)

			// 配置管理模块
			r.Get("/configs", configHandler.ListConfigs)
			r.Post("/configs", configHandler.CreateConfig)
			r.Get("/configs/{key}", configHandler.GetConfig)
			r.Put("/configs/{key}", configHandler.UpdateConfig)
			r.Delete("/configs/{key}", configHandler.DeleteConfig)

			// 扫描管理模块
			r.Post("/scan", scanHandler.ScanAndImport)
			r.Get("/scan/progress", scanHandler.GetScanProgress)
			r.Post("/scan/cancel", scanHandler.CancelScan)
			r.Get("/scan/directories", scanHandler.ListDirectories)
			r.Get("/scan/dir-names", scanHandler.ListDirNames)
			r.Get("/scan/fingerprints/status", scanHandler.GetFingerprintStatus)
			r.Post("/scan/fingerprints", scanHandler.StartFingerprintCompute)
			r.Get("/scan/fingerprints/progress", scanHandler.GetFingerprintProgress)

			// 资源代理模块（解决外部 CDN 的 CORS 问题）
			r.Get("/proxy", proxyHandler.Proxy)

			// 歌曲播放端点（流式返回音频，支持 local/remote/radio 三种类型）
			r.Get("/songs/{id}/play", songHandler.GetSongPlay)
			r.Head("/songs/{id}/play", songHandler.GetSongPlay)
			// HLS 电台专用别名:URL 必须以 .m3u8 结尾，否则 ExoPlayer/AVPlayer 不识别为 HLS。
			// 仅作字面后缀变体存在,handler 内部按 song.Type 走同一分发逻辑。
			r.Get("/songs/{id}/play.m3u8", songHandler.GetSongPlay)
			r.Head("/songs/{id}/play.m3u8", songHandler.GetSongPlay)

			// HLS 反向代理端点（hls_proxy_mode=proxy 时启用，由 serveRadio 改写后的 m3u8 内回链触发）
			r.Get("/songs/{id}/hls/playlist", hlsHandler.HandlePlaylist)
			r.Head("/songs/{id}/hls/playlist", hlsHandler.HandlePlaylist)
			r.Get("/songs/{id}/hls/segment", hlsHandler.HandleSegment)
			r.Head("/songs/{id}/hls/segment", hlsHandler.HandleSegment)

			// 歌曲封面端点（本地歌曲返回封面文件，网络歌曲由 CoverURL 直接指向外部 CDN）
			r.Get("/songs/{id}/cover", songHandler.GetSongCover)

			// 歌曲歌词端点（根据 lyric_source 分发到 URL 下载或直接返回缓存文本）
			r.Get("/songs/{id}/lyric", songHandler.GetSongLyric)

			// 音乐缓存管理（独立前缀，避免与 /cache/{hash} 冲突）
			r.Get("/cache-manage/stats", cacheHandler.HandleGetCacheStats)
			r.Post("/cache-manage/clean", cacheHandler.HandleCleanCache)
			r.Get("/cache-manage/config", cacheHandler.HandleGetCacheConfig)
			r.Put("/cache-manage/config", cacheHandler.HandleUpdateCacheConfig)
			r.Post("/cache-manage/validate-dir", cacheHandler.HandleValidateCacheDir)

			// 升级管理模块
			r.Get("/upgrade/versions", upgradeHandler.GetVersions)
			r.Get("/upgrade/check", upgradeHandler.CheckUpdate)
			r.Post("/upgrade/start", upgradeHandler.StartUpgrade)
			r.Post("/upgrade/reset", upgradeHandler.ResetToBaseImage)
			r.Get("/upgrade/progress", upgradeHandler.GetUpgradeProgress)

			// 管理员路由组（需要 AuthMiddleware + AdminMiddleware）
			r.Group(func(r chi.Router) {
				r.Use(app_middleware.AdminMiddleware)

				r.Get("/admin/users", userHandler.ListUsers)
				r.Post("/admin/users", userHandler.CreateUser)
				r.Put("/admin/users/{id}", userHandler.UpdateUser)
				r.Delete("/admin/users/{id}", userHandler.DeleteUser)
				r.Put("/admin/users/{id}/reset-password", userHandler.ResetPassword)
			})
		})
	})

	// JS 插件管理（RegisterRoutes 内部已定义完整路径 /api/v1/jsplugins，需在根路由上注册）
	a.router.Group(func(r chi.Router) {
		r.Use(app_middleware.AuthMiddleware(a.authService))
		jsPluginHandler.RegisterRoutes(r)
	})
}

func (a *App) setupBaseRouter() {
	// gzip 压缩中间件（对 JS/CSS/JSON 等静态资源压缩，大幅减少传输体积）
	a.router.Use(chi_middleware.Compress(5,
		"text/html",
		"text/css",
		"text/plain",
		"text/javascript",
		"application/javascript",
		"application/json",
		"application/wasm",
		"image/svg+xml",
		"font/otf",
	))

	// 基础中间件：access log 走 slog，受 /settings/log-level 控制
	a.router.Use(chi_middleware.RequestLogger(slogLogFormatter{}))

	// Tracely panic 捕获中间件（在 Recoverer 之前，确保 panic 能被上报）
	a.router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if err := recover(); err != nil {
					if a.tracelyClient != nil {
						a.tracelyClient.ReportError(tracely.ErrorPayload{
							Type:    "panic",
							Message: fmt.Sprintf("%v", err),
							Stack:   string(debug.Stack()),
							URL:     r.URL.String(),
						})
					}
					// 重新 panic，让 chi_middleware.Recoverer 继续处理响应
					panic(err)
				}
			}()
			next.ServeHTTP(w, r)
		})
	})

	a.router.Use(chi_middleware.Recoverer)
	a.router.Use(chi_middleware.RequestID)

	// CORS 中间件配置
	a.router.Use(cors.Handler(cors.Options{
		// 使用自定义函数验证来源，支持更灵活的域名匹配
		AllowOriginFunc: func(r *http.Request, origin string) bool {
			// 检查是否为空
			if origin == "" {
				return false
			}

			// 允许 localhost 和 127.0.0.1（任意端口）
			if strings.HasPrefix(origin, "http://localhost") ||
				strings.HasPrefix(origin, "http://127.0.0.1") {
				return true
			}

			// 允许局域网段
			if strings.HasPrefix(origin, "http://192.168.") ||
				strings.HasPrefix(origin, "http://10.") ||
				strings.HasPrefix(origin, "http://172.16.") {
				return true
			}

			// 允许 hanxi.cc 主域名（HTTP 和 HTTPS）
			if origin == "http://hanxi.cc" || origin == "https://hanxi.cc" ||
				strings.HasPrefix(origin, "http://hanxi.cc:") ||
				strings.HasPrefix(origin, "https://hanxi.cc:") {
				return true
			}

			// 允许 hanxi.cc 所有子域名（HTTP 和 HTTPS，任意端口）
			// 匹配格式：http://xxx.hanxi.cc 或 http://xxx.hanxi.cc:port
			if strings.Contains(origin, ".hanxi.cc") {
				if strings.HasPrefix(origin, "http://") || strings.HasPrefix(origin, "https://") {
					// 提取域名部分（去掉协议和端口）
					domain := origin
					if strings.HasPrefix(domain, "http://") {
						domain = domain[7:]
					} else if strings.HasPrefix(domain, "https://") {
						domain = domain[8:]
					}

					// 去掉端口号
					if idx := strings.Index(domain, ":"); idx != -1 {
						domain = domain[:idx]
					}

					// 检查是否以 .hanxi.cc 结尾
					if strings.HasSuffix(domain, ".hanxi.cc") {
						return true
					}
				}
			}

			return false
		},
		AllowedMethods:   []string{"GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type"},
		AllowCredentials: true,
		MaxAge:           300,
	}))
	// 注册前端静态文件服务
	a.registerWebStatic()

	// /music/* 和 /cover/* 静态路由已废弃:
	// - 客户端统一通过 /api/v1/songs/{id}/play 拉本地音频文件
	// - 本地歌曲封面统一通过 /api/v1/songs/{id}/cover 端点
	// - 网络歌曲封面直接使用原始 CoverURL (外部 CDN)
	// 旧的 Base62 路径编码方案不再使用。

	// 注册 Swagger 路由（根据构建标签条件编译）
	a.registerSwagger()
}
