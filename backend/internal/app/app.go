package app

import (
	"context"
	"embed"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"songloft/internal/config"
	"songloft/internal/database"
	"songloft/internal/enrich"
	"songloft/internal/handlers"
	"songloft/internal/httputil"
	"songloft/internal/jsplugin"
	"songloft/internal/models"
	"songloft/internal/services"
	"songloft/internal/services/playactivity"
	"songloft/internal/services/source"
	"songloft/internal/tracelycfg"
	"songloft/internal/version"

	"github.com/hanxi/tracely/sdk/go/tracely"

	"github.com/go-chi/chi/v5"
)

// App 应用程序结构
type App struct {
	config                  *config.AppConfig
	router                  *chi.Mux
	db                      database.DB
	configService           *services.ConfigService
	songService             *services.SongService
	playlistService         *services.PlaylistService
	authService             *services.AuthService
	userRepo                *database.UserRepository
	userService             *services.UserService
	upgradeService          *services.UpgradeService
	cacheService            *services.CacheService
	backupService           *services.BackupService
	urlResolver             *services.InternalURLResolver // 共享:把 JS 插件相对路径解析为本机绝对 URL + access_token
	lyricFetcher            *services.LyricFetcher        // 共享:解包插件歌词 JSON 拿 LRC 文本
	scanner                 *services.Scanner
	autoScanner             *services.AutoScanner
	metadataExtractor       *services.MetadataExtractor
	jsPluginManager         *jsplugin.Manager
	sourceMetrics           *source.SourceMetrics
	sourceOrchestrator      *source.SourceOrchestrator
	metadataRefresher       *services.MetadataRefresher
	enrichHandler           *handlers.EnrichHandler
	enricher                *enrich.Enricher
	artistCoverRepo         *database.ArtistCoverRepository
	artistCoverService      *services.ArtistCoverService
	artistHandler           *handlers.ArtistHandler
	albumService            *services.AlbumService
	albumHandler            *handlers.AlbumHandler
	virtualArtistService    *services.VirtualArtistService
	virtualArtistHandler    *handlers.VirtualArtistHandler
	playActivity            *playactivity.Registry // 跨 song/会话 cancel 的全局表，处理快速切歌时旧请求的让位（issue #79）
	xmo                     *services.XiaoMusicOnline
	onlineHandler           *handlers.OnlineHandler
	onlineDownloader        *services.OnlineDownloader
	onlineTaskManager       *services.OnlineTaskManager
	biliDownloader          *services.BilibiliDownloader
	externalDownloadHandler *handlers.ExternalDownloadHandler
	webDist                 embed.FS
	tracelyClient           *tracely.Client
	logLevelVar             *slog.LevelVar // 全局 slog 等级动态切换；由 /settings/log-level 即时 Set
	server                  *http.Server
}

// NewApp 创建新的应用程序实例
func NewApp(cfg *config.AppConfig, webDist embed.FS) *App {
	router := chi.NewRouter()

	return &App{
		config:  cfg,
		router:  router,
		webDist: webDist,
	}
}

// Close 关闭应用程序资源
func (a *App) Close() error {
	// 关闭 JS 插件管理器（健康检查 + 热更新 + 所有服务）
	if a.jsPluginManager != nil {
		a.jsPluginManager.Close()
	}
	if a.autoScanner != nil {
		a.autoScanner.Stop()
	}
	if a.authService != nil {
		a.authService.Close()
	}
	if a.db != nil {
		slog.Info("关闭数据库连接")
		return a.db.Close()
	}
	return nil
}

// Shutdown 优雅关闭 HTTP 服务器并释放所有资源
func (a *App) Shutdown(ctx context.Context) error {
	if a.server != nil {
		if err := a.server.Shutdown(ctx); err != nil {
			slog.Warn("HTTP server shutdown error", "error", err)
		}
	}
	return a.Close()
}

func (a *App) Init() error {
	// 初始化 slog：用 LevelVar 让 /settings/log-level 可在运行时切换等级。
	// 默认 LevelInfo（与旧的 nil HandlerOptions 行为一致）；DB 中持久化的等级在 configService 就绪后再 apply。
	a.logLevelVar = new(slog.LevelVar)
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: a.logLevelVar}))
	slog.SetDefault(logger)

	// 确保数据库目录存在
	dbDir := filepath.Dir(a.config.DBPath)
	if err := os.MkdirAll(dbDir, 0755); err != nil {
		return fmt.Errorf("创建数据库目录失败: %w", err)
	}

	// 兼容老安装（一次性）：若目标 DB 不存在但同目录下有 mimusic.db，则自动 rename。
	// 这是 MiMusic → Songloft v2.0 重命名中唯一保留的兼容点。
	if err := migrateLegacyDB(a.config.DBPath); err != nil {
		return fmt.Errorf("迁移老数据库失败: %w", err)
	}

	// 初始化数据库
	db, err := database.Open(a.config.DBPath)
	if err != nil {
		return fmt.Errorf("数据库初始化失败: %w", err)
	}
	a.db = db
	slog.Info("数据库初始化成功", "path", a.config.DBPath)

	// 创建配置服务
	configRepo := db.ConfigRepository()
	a.configService = services.NewConfigService(configRepo)

	// 应用持久化的日志等级（缺失时保持默认 LevelInfo）
	if levelStr := a.configService.GetString("log_level", "info"); levelStr != "" {
		if lvl, ok := handlers.ParseLogLevel(levelStr); ok {
			a.logLevelVar.Set(lvl)
			slog.Info("日志等级已应用", "level", levelStr)
		} else {
			slog.Warn("日志等级配置无效，使用默认 info", "value", levelStr)
		}
	}

	// 应用持久化的 HTTP 代理
	var httpProxyCfg struct {
		Proxy string `json:"proxy"`
	}
	if err := a.configService.GetJSON("http_proxy", &httpProxyCfg); err == nil && httpProxyCfg.Proxy != "" {
		if err := httputil.SetGlobalProxy(httpProxyCfg.Proxy); err != nil {
			slog.Warn("HTTP 代理配置无效，已忽略", "proxy", httpProxyCfg.Proxy, "error", err)
		} else {
			slog.Info("HTTP 代理已应用", "proxy", httpProxyCfg.Proxy)
		}
	}

	// 初始化JWT密钥
	if err := a.initJWTSecret(configRepo); err != nil {
		return fmt.Errorf("初始化JWT密钥失败: %w", err)
	}

	// 从数据库读取音乐路径配置
	var musicPathConfig struct {
		Path         string   `json:"path"`
		ExcludeDirs  []string `json:"exclude_dirs"`
		ExcludePaths []string `json:"exclude_paths"`
	}
	if err := a.configService.GetJSON("music_path", &musicPathConfig); err != nil {
		slog.Warn("读取音乐路径配置失败，使用默认值", "error", err)
		musicPathConfig.Path = "music"
		musicPathConfig.ExcludeDirs = []string{"@eaDir", "tmp"}
		musicPathConfig.ExcludePaths = []string{}
	}
	// 移动端传入的音乐目录优先级最高（每次启动时由客户端指定）
	// 注意：musicPathConfig.Path 现在可能为逗号分隔的多路径字符串。
	// 只有当 DB 中尚未配置（即仍为默认）或与传入完全一致时才覆盖，避免破坏多路径配置。
	if a.config.MusicDir != "" {
		// 仅在 DB 中路径为默认值（"music"）或与传入完全相同时覆盖
		isDefault := musicPathConfig.Path == "" || musicPathConfig.Path == "music"
		isEqual := musicPathConfig.Path == a.config.MusicDir
		if isDefault || isEqual {
			musicPathConfig.Path = a.config.MusicDir
			if err := a.configService.SetJSON("music_path", musicPathConfig); err != nil {
				slog.Warn("同步移动端音乐目录到配置失败", "error", err)
			}
		} else {
			slog.Info("音乐路径已由多路径配置保留，忽略移动端 MUSIC_DIR",
				"music_path", musicPathConfig.Path, "mobile", a.config.MusicDir)
		}
	}

	// 从数据库读取扫描配置
	var scanConfigData struct {
		AutoScan         bool     `json:"auto_scan"`
		ScanInterval     int      `json:"scan_interval"`
		SupportedFormats []string `json:"supported_formats"`
	}
	if err := a.configService.GetJSON("scan_config", &scanConfigData); err != nil {
		slog.Warn("读取扫描配置失败，使用默认值", "error", err)
		scanConfigData.SupportedFormats = []string{"mp3", "flac", "wav", "ape", "ogg", "m4a", "wma", "aif", "aiff"}
	}

	// 读取标题来源配置
	titleSource := a.configService.GetString("scan_title_source", "tag")

	// 从数据库读取 ffprobe 路径配置
	var ffprobeConfig struct {
		Path string `json:"path"`
	}
	if err := a.configService.GetJSON("ffprobe_path", &ffprobeConfig); err != nil {
		slog.Warn("读取 ffprobe 配置失败，使用默认值", "error", err)
		ffprobeConfig.Path = "ffprobe"
	}

	// 从数据库读取封面存储路径配置
	var coverStorageConfig struct {
		Path string `json:"path"`
	}
	if err := a.configService.GetJSON("cover_storage_path", &coverStorageConfig); err != nil {
		slog.Warn("读取封面存储路径配置失败，使用默认值", "error", err)
		coverStorageConfig.Path = "covers"
	}

	// 确保封面存储目录存在
	coverStoragePath := coverStorageConfig.Path
	if !filepath.IsAbs(coverStoragePath) {
		coverStoragePath = filepath.Join(filepath.Dir(a.config.DBPath), coverStoragePath)
	}
	if err := os.MkdirAll(coverStoragePath, 0755); err != nil {
		return fmt.Errorf("创建封面存储目录失败：%w", err)
	}
	slog.Info("封面存储目录已创建", "path", coverStoragePath)

	// 初始化服务层
	// 确保 cue_splits 目录不会被扫描器识别（防止 music_path 与 data_dir 重合的极端情况）
	excludeDirs := musicPathConfig.ExcludeDirs
	hasCueSplits := false
	for _, d := range excludeDirs {
		if d == "cue_splits" {
			hasCueSplits = true
			break
		}
	}
	if !hasCueSplits {
		excludeDirs = append(excludeDirs, "cue_splits")
	}
	scanConfig := &services.ScanConfig{
		MusicPath:        musicPathConfig.Path,
		ExcludeDirs:      excludeDirs,
		ExcludePaths:     musicPathConfig.ExcludePaths,
		SupportedFormats: scanConfigData.SupportedFormats,
	}
	slog.Info("音乐目录", "path", scanConfig.MusicPath)
	a.scanner = services.NewScanner(scanConfig)

	metadataConfig := &services.MetadataConfig{
		FFProbePath:      ffprobeConfig.Path,
		CoverStoragePath: coverStoragePath,
		TitleSource:      titleSource,
	}
	slog.Info("封面存储路径", "path", metadataConfig.CoverStoragePath)
	a.metadataExtractor = services.NewMetadataExtractor(metadataConfig)

	a.playlistService = services.NewPlaylistService(db.PlaylistRepository(), db.PlaylistSongRepository(), db.SongRepository(), a.metadataExtractor)
	a.songService = services.NewSongService(db.SongRepository(), db, a.metadataExtractor, a.scanner, a.configService, db.PlaylistRepository())
	a.backupService = services.NewBackupService(db)

	// 创建用户仓储和服务（多用户支持）
	a.userRepo = database.NewUserRepository(db.DB())
	a.userService = services.NewUserService(a.userRepo)

	// 首次启动时 seed admin 账号
	if err := a.userService.SeedAdmin(context.Background(), a.config.Username, a.config.Password); err != nil {
		slog.Warn("Seed admin 失败", "error", err)
	}

	// 创建认证服务（传入 UserRepository 支持多用户登录）
	authService, err := services.NewAuthService(configRepo, db.TokenRepository(), a.userRepo, a.config.Username, a.config.Password)
	if err != nil {
		return fmt.Errorf("创建认证服务失败: %w", err)
	}
	a.authService = authService

	// 创建升级服务
	a.upgradeService = services.NewUpgradeService()

	// 创建缓存服务
	cacheDir := filepath.Join(filepath.Dir(a.config.DBPath), "music_cache")
	a.cacheService = services.NewCacheService(cacheDir, a.configService)

	// 注入 ffmpeg 路径(用于音频转码)
	var ffmpegConfig struct {
		Path string `json:"path"`
	}
	if err := a.configService.GetJSON("ffmpeg_path", &ffmpegConfig); err != nil {
		slog.Debug("读取 ffmpeg 配置失败，使用默认值", "error", err)
		ffmpegConfig.Path = "ffmpeg"
	}
	a.cacheService.SetFFmpegPath(ffmpegConfig.Path)
	a.metadataExtractor.SetFFMpegPath(ffmpegConfig.Path)
	a.metadataExtractor.SetHTTPClient(httputil.NewClient(30 * time.Second))

	// 让 SongService.Delete/BatchDelete 联动清理 cache,避免 ID 复用时旧 cache 被新 song 误命中
	a.songService.SetCacheService(a.cacheService)

	// 初始化 CUE 切片器
	cueSplitDir := filepath.Join(filepath.Dir(a.config.DBPath), "cue_splits")
	if err := os.MkdirAll(cueSplitDir, 0755); err != nil {
		return fmt.Errorf("创建 CUE 切片目录失败: %w", err)
	}
	a.songService.SetCueSplitter(services.NewCueSplitter(ffmpegConfig.Path, cueSplitDir))

	// 初始化 artist cover stack:repo(song_covers 行 CRUD)→ service(图片存储/URL/upload 三种源)
	// → handler(GET/PUT/DELETE 三种 API)。歌曲图片共用 DB 同 dataDir,定义在 DBPath 同级 `artist_covers/`。
	artistCoversDir := filepath.Join(filepath.Dir(a.config.DBPath), "artist_covers")
	if err := os.MkdirAll(artistCoversDir, 0755); err != nil {
		return fmt.Errorf("创建 artist cover 存储目录失败: %w", err)
	}
	// ArtistCoverRepository 需要 *sql.DB(直接走 squirrel/raw SQL),
	// DB interface 故意不暴露 raw handle —— 此处断言到具体 *SQLiteDB
	// 是与现有体系保持一致的做法(playlist_repository.go 内部也用同类断言)。
	sqliteDB, ok := a.db.(*database.SQLiteDB)
	if !ok {
		return fmt.Errorf("artist cover wiring 需要 *SQLiteDB,得到 %T", a.db)
	}
	a.artistCoverRepo = database.NewArtistCoverRepository(sqliteDB.DB())
	a.artistCoverService = services.NewArtistCoverService(a.artistCoverRepo, artistCoversDir)
	a.artistHandler = handlers.NewArtistHandler(a.artistCoverService, a.songService)
	// 让 SongService.Delete/BatchDelete 联动清理 artist_covers 行,避免删除歌曲后 pick source 残留死链
	a.songService.SetArtistCoverRepo(a.artistCoverRepo)

	// Album 服务依赖 artist cover service 作 cover fallback
	a.albumService = services.NewAlbumService(sqliteDB.SongRepository(), a.artistCoverService)
	a.albumHandler = handlers.NewAlbumHandler(a.albumService)

	// 虚拟歌手（用户自建、空歌手），联动清理 artist_covers
	a.virtualArtistService = services.NewVirtualArtistService(
		database.NewVirtualArtistRepository(sqliteDB.DB()),
		a.artistCoverService,
	)
	a.virtualArtistHandler = handlers.NewVirtualArtistHandler(a.virtualArtistService)

	// 在线音乐搜索 (xiaomusic-online bridge)
	a.xmo = services.NewXiaoMusicOnline(a.config)

	// Scan trigger: import a single file into the local library and return the new song ID.
	// Uses the metadata extractor for tag parsing and SongRepository for DB insertion.
	dataDir := filepath.Dir(a.config.DBPath)
	scanTrigger := func(path string) (int64, error) {
		ctx := context.Background()
		metadata, err := a.metadataExtractor.Extract(ctx, path)
		if err != nil {
			return 0, fmt.Errorf("scan: extract metadata: %w", err)
		}
		stat, err := os.Stat(path)
		if err != nil {
			return 0, fmt.Errorf("scan: stat: %w", err)
		}
		song := &models.Song{
			Type:       models.TypeLocal,
			Title:      metadata.Title,
			Artist:     metadata.Artist,
			Album:      metadata.Album,
			Duration:   metadata.Duration,
			FilePath:   path,
			Format:     metadata.Format,
			BitRate:    metadata.BitRate,
			SampleRate: metadata.SampleRate,
			FileSize:   stat.Size(),
			ISRC:       metadata.ISRC,
			AddedAt:    time.Now(),
			UpdatedAt:  time.Now(),
		}
		if metadata.CoverPath != "" {
			song.CoverPath = metadata.CoverPath
		}
		models.ApplyLyricToSong(song, metadata.Lyric, metadata.LyricSource)
		mt := stat.ModTime()
		song.FileModifiedAt = &mt

		repo := a.db.SongRepository()
		if err := repo.Create(ctx, song); err != nil {
			return 0, fmt.Errorf("scan: create song: %w", err)
		}
		return song.ID, nil
	}

	a.onlineDownloader = services.NewOnlineDownloader(a.xmo, dataDir, scanTrigger)
	a.onlineTaskManager = services.NewOnlineTaskManager(a.config.MaxConcurrentDownloads, a.onlineDownloader)
	a.onlineHandler = handlers.NewOnlineHandler(a.xmo, a.onlineTaskManager)

	// 外部下载 (xiaomusic yt-dlp)
	a.biliDownloader = services.NewBilibiliDownloader(a.config)
	a.externalDownloadHandler = handlers.NewExternalDownloadHandler(a.biliDownloader)

	// 创建音源健康度指标收集器(纯内存滚动窗口,Fetcher 上报、Resolver 排序、admin API 消费)
	a.sourceMetrics = source.NewSourceMetrics(source.DefaultMetricsOpts())

	// 为内部 HTTP 调用准备 access_token,用于解析 JS 插件代理的相对路径
	internalToken, err := a.authService.GeneratePluginToken(context.Background())
	if err != nil {
		return fmt.Errorf("生成内部 token 失败: %w", err)
	}

	// 解析端口
	internalServerPort := 58091
	if p, err := strconv.Atoi(a.config.Port); err == nil {
		internalServerPort = p
	}

	a.urlResolver = services.NewInternalURLResolver(internalServerPort, internalToken)
	a.lyricFetcher = services.NewLyricFetcher(a.urlResolver, nil)

	// 初始化 JS 插件管理器（必须在 setupRouter 之前，因为路由注册需要访问 jsPluginManager）
	jsPluginsDir, err := filepath.Abs(filepath.Join(filepath.Dir(a.config.DBPath), "jsplugins"))
	if err != nil {
		return fmt.Errorf("解析 JS 插件目录绝对路径失败: %w", err)
	}
	if err := os.MkdirAll(jsPluginsDir, 0755); err != nil {
		return fmt.Errorf("创建 JS 插件目录失败: %w", err)
	}
	jsPluginsDataDir, err := filepath.Abs(filepath.Join(filepath.Dir(a.config.DBPath), "jsplugins_data"))
	if err != nil {
		return fmt.Errorf("解析 JS 插件数据目录绝对路径失败: %w", err)
	}
	if err := os.MkdirAll(jsPluginsDataDir, 0755); err != nil {
		return fmt.Errorf("创建 JS 插件数据目录失败: %w", err)
	}
	jsPluginRepo := a.db.JSPluginRepository()
	a.jsPluginManager = jsplugin.NewManager(jsPluginRepo, jsPluginsDir, jsPluginsDataDir, a.config.BasePath, a.router, a.db)
	a.jsPluginManager.SetAuthService(a.authService, a.config.Port)

	// 创建歌曲下载服务并注入到 JS 插件管理器（bridge songs.download 调用）
	songDownloader := services.NewSongDownloader(a.songService, a.cacheService, a.configService, a.scanner.GetMusicPath, a.lyricFetcher)
	a.jsPluginManager.SetSongDownloader(songDownloader)
	a.jsPluginManager.SetServices(a.songService, a.playlistService)
	a.jsPluginManager.SetConfigService(a.configService)
	
	// 注册内置兜底推荐插件（纪律 #9：唔硬编码插件名，编译进 binary）
	a.jsPluginManager.RegisterFallbackPlugin(jsplugin.NewLocalFallbackPlugin())

	// 装配音源处理链:Fetcher → Resolver → Orchestrator
	// 三个组件都通过接口注入,与具体类型(jsplugin.Manager / services.MetadataExtractor)解耦。
	// 必须在 cacheService + convertService + jsPluginManager 都创建完后再装配。
	proberAdapter := &proberAdapter{m: a.metadataExtractor}
	invokerAdapter := &jsPluginInvokerAdapter{m: a.jsPluginManager}
	listerAdapter := &jsPluginListerAdapter{m: a.jsPluginManager}
	songUpdaterAdapter := &songUpdaterAdapter{s: a.songService}

	sourceFetcher := source.NewSourceFetcher(source.FetcherOpts{
		Prober:        proberAdapter,
		PluginInvoker: invokerAdapter,
		Metrics:       a.sourceMetrics,
		HTTPClient:    httputil.NewClient(120 * time.Second),
		HTTPTimeout:   120 * time.Second,
		LoadValidationOpts: func() source.ValidationOpts {
			opts := source.DefaultValidationOpts()
			// 读 source_validation 配置;失败则用默认值(灰度降级安全)
			_ = a.configService.GetJSON("source_validation", &opts)
			return opts
		},
	})
	sourceResolver := source.NewSourceResolver(listerAdapter, invokerAdapter, a.sourceMetrics, source.DefaultResolverOpts())
	// playActivity 跟踪所有"和某首歌相关"的进行中工作（play/prefetch/transcode/reassign），
	// 让用户切歌时同会话下旧工作集体退场。issue #79：快速切歌时旧请求一直占着 plugin worker。
	a.playActivity = playactivity.New()

	sourceOrchestrator := source.NewSourceOrchestrator(source.OrchestratorOpts{
		Fetcher:          sourceFetcher,
		Resolver:         sourceResolver,
		SongUpdater:      songUpdaterAdapter,
		ActivityRegistry: &playActivityReassignTracker{reg: a.playActivity},
	})
	a.sourceOrchestrator = sourceOrchestrator
	a.cacheService.SetOrchestrator(sourceOrchestrator)

	// 注入缓存路径回调和歌曲查询
	songRepo := a.db.SongRepository()

	// === Enrichment (cover + lyrics auto-fill from iTunes + lyrics.ovh) ===
	a.enricher = enrich.NewEnricher()
	a.enricher.SetCallbacks(
		func(ctx context.Context, id int64, artist, album, coverURL string) error {
			return songRepo.UpdateSongEnrichMeta(ctx, id, artist, album, coverURL)
		},
		func(ctx context.Context, id int64, lyricText string) error {
			return songRepo.UpdateSongEnrichLyrics(ctx, id, lyricText)
		},
	)

	// getSongsForEnrich: fetch songs by IDs (or all missing cover/lyrics) as SongInput.
	getSongsForEnrich := func(songIDs []int64, onlyMissing bool) ([]enrich.SongInput, error) {
		ctx := context.Background()
		if len(songIDs) > 0 {
			var out []enrich.SongInput
			for _, id := range songIDs {
				s, err := songRepo.GetByID(ctx, id)
				if err != nil {
					continue // skip missing songs
				}
				lp := models.UnmarshalLyric(s.Lyric)
				out = append(out, enrich.SongInput{
					ID:       s.ID,
					Title:    s.Title,
					Artist:   s.Artist,
					Album:    s.Album,
					CoverURL: s.CoverURL,
					HasLyric: !lp.IsEmpty(),
				})
			}
			return out, nil
		}
		// all songs: page through everything
		var out []enrich.SongInput
		const pageSize = 500
		offset := 0
		for {
			f := &database.SongFilter{Limit: pageSize, Offset: offset, OrderBy: "added_at", Order: "DESC"}
			page, err := songRepo.List(ctx, f)
			if err != nil {
				return out, err
			}
			for _, s := range page {
				lp := models.UnmarshalLyric(s.Lyric)
				if onlyMissing && s.Artist != "" && s.Album != "" && s.CoverURL != "" && !lp.IsEmpty() {
					continue
				}
				out = append(out, enrich.SongInput{
					ID:       s.ID,
					Title:    s.Title,
					Artist:   s.Artist,
					Album:    s.Album,
					CoverURL: s.CoverURL,
					HasLyric: !lp.IsEmpty(),
				})
			}
			if len(page) < pageSize {
				break
			}
			offset += pageSize
		}
		return out, nil
	}
	a.enrichHandler = handlers.NewEnrichHandler(a.enricher, getSongsForEnrich)

	// Wire the auto-enrich hook:
	//   - enricher.SongFetcher lets EnrichSong/EnrichBatch fetch songs by ID
	//     without going through the HTTP handler's getSongs closure.
	//   - SongService.SetAutoEnrichHook lets scan/import completion trigger
	//     background enrichment for newly added songs.
	a.enricher.SetSongFetcher(enrich.SongFetcher(getSongsForEnrich))
	autoEnrichHook := enrich.NewAutoEnrichHook(a.enricher, slog.Default())
	a.songService.SetAutoEnrichHook(autoEnrichHook)

	a.cacheService.SetCachePathCallbacks(
		songRepo.UpdateCachePath,
		songRepo.ClearCachePath,
		songRepo.ClearAllCachePaths,
		songRepo.ListSongsWithCache,
	)
	a.metadataRefresher = services.NewMetadataRefresher(
		songRepo.ListSongsNeedingMetadata,
		songRepo.UpdateMetadata,
		songRepo.UpdateTagFields,
		func(ctx context.Context, song *models.Song) (string, error) {
			if song.IsPluginSourced() {
				resolved, err := a.cacheService.ResolveURL(ctx, song)
				if err != nil {
					return "", err
				}
				return resolved.URL, nil
			}
			return song.URL, nil
		},
		a.metadataExtractor,
	)
	a.metadataRefresher.SetRemoteTitleSource(func() string {
		return a.configService.GetString("remote_title_source", "filename")
	})
	a.cacheService.SetCacheCompleteCallback(
		func(ctx context.Context, song *models.Song, filePath string) {
			if services.NeedsMetadata(song) {
				a.metadataRefresher.RefreshSongFromFile(ctx, song, filePath)
			}
			songDownloader.TryAutoDownload(ctx, song)
		},
	)

	// 初始化 Tracely 监控客户端（仅在编译时注入了 AppSecret 与 Host 时启用）
	if tracelycfg.Enabled() {
		a.tracelyClient = tracely.New(tracely.Config{
			AppID:             tracelycfg.AppID,
			AppSecret:         tracelycfg.AppSecret,
			Host:              tracelycfg.Host,
			EnableHeartbeat:   true,
			HeartbeatInterval: 60 * time.Second,
			Tags: map[string]string{
				"version": version.GetFullVersion(),
			},
		})
		slog.Info("Tracely 监控初始化成功")

		// 上报安装或升级事件
		serverPlatform := runtime.GOOS + "-" + runtime.GOARCH
		hostname, _ := os.Hostname()
		if hostname == "" {
			hostname = "unknown"
		}
		lastVersion := a.configService.GetString("tracely_reported_version", "")
		currentVersion := version.Version
		if lastVersion == "" {
			a.tracelyClient.ReportInstall(currentVersion, serverPlatform, hostname)
			slog.Info("Tracely 上报安装事件", "version", currentVersion)
		} else if lastVersion != currentVersion {
			a.tracelyClient.ReportUpgrade(lastVersion, currentVersion, serverPlatform, hostname)
			slog.Info("Tracely 上报升级事件", "from", lastVersion, "to", currentVersion)
		}
		if lastVersion != currentVersion {
			if err := a.configService.Set("tracely_reported_version", currentVersion); err != nil {
				slog.Warn("写入 Tracely 上报版本失败", "error", err)
			}
		}
	} else {
		slog.Info("Tracely 监控未启用（编译时未注入 AppSecret/Host）")
	}

	// 将监听端口写入 configs 数据库（只写入，下次启动不读取）
	if err := a.configService.Set("server_port", a.config.Port); err != nil {
		slog.Warn("写入监听端口配置失败", "error", err)
	}
	slog.Info("监听端口已写入配置", "port", a.config.Port)

	// 将服务器平台信息写入 configs 数据库（供插件读取）
	serverPlatform := runtime.GOOS + "-" + runtime.GOARCH
	if err := a.configService.Set("server_platform", serverPlatform); err != nil {
		slog.Warn("写入服务器平台配置失败", "error", err)
	}
	slog.Info("服务器平台已写入配置", "platform", serverPlatform)

	a.setupRouter()

	// 启动自动扫描调度（从持久化配置恢复）
	a.autoScanner = services.NewAutoScanner(a.songService, a.configService)
	autoScanCfg := a.autoScanner.GetConfig()
	a.autoScanner.ApplyConfig(autoScanCfg)

	// 异步启动 JS 插件管理器（加载插件 + 健康检查 + 热更新监控）
	go func() {
		if err := a.jsPluginManager.Start(context.Background()); err != nil {
			slog.Error("failed to start js plugin manager", "error", err)
		}
	}()
	slog.Info("JS 插件异步加载已启动（含健康检查和热更新监控）")

	return nil
}

// onMusicPathConfigChanged 处理 music_path 配置变更
// 重建 Scanner（使用新的排除配置）并触发清理排除目录中的歌曲
func (a *App) onMusicPathConfigChanged(scanHandler *handlers.ScanHandler) {
	// 重新读取 music_path 配置
	var musicPathConfig struct {
		Path         string   `json:"path"`
		ExcludeDirs  []string `json:"exclude_dirs"`
		ExcludePaths []string `json:"exclude_paths"`
	}
	if err := a.configService.GetJSON("music_path", &musicPathConfig); err != nil {
		slog.Error("配置变更回调：读取 music_path 配置失败", "error", err)
		return
	}

	// 重新读取扫描配置（获取 SupportedFormats）
	var scanConfigData struct {
		SupportedFormats []string `json:"supported_formats"`
	}
	if err := a.configService.GetJSON("scan_config", &scanConfigData); err != nil {
		slog.Warn("配置变更回调：读取 scan_config 失败，使用默认值", "error", err)
		scanConfigData.SupportedFormats = []string{"mp3", "flac", "wav", "ape", "ogg", "m4a", "wma", "aif", "aiff"}
	}

	// 重建 Scanner
	newScanConfig := &services.ScanConfig{
		MusicPath:        musicPathConfig.Path,
		ExcludeDirs:      musicPathConfig.ExcludeDirs,
		ExcludePaths:     musicPathConfig.ExcludePaths,
		SupportedFormats: scanConfigData.SupportedFormats,
	}
	a.scanner = services.NewScanner(newScanConfig)

	// 更新 ScanHandler 中的 Scanner 引用
	scanHandler.SetScanner(a.scanner)

	// 更新 SongService 中的 Scanner 引用
	a.songService.SetScanner(a.scanner)

	// 更新 MetadataExtractor 的 TitleSource 配置
	a.metadataExtractor.SetTitleSource(a.configService.GetString("scan_title_source", "tag"))

	slog.Info("配置变更回调：Scanner 已重建",
		"musicPath", musicPathConfig.Path,
		"excludeDirs", musicPathConfig.ExcludeDirs,
		"excludePaths", musicPathConfig.ExcludePaths,
	)

	// 异步清理排除目录中的歌曲
	go func() {
		result, err := a.songService.CleanInvalidSongs(context.Background())
		if err != nil {
			slog.Error("配置变更回调：清理无效歌曲失败", "error", err)
			return
		}
		if result.Total > 0 {
			slog.Info("配置变更回调：清理无效歌曲完成",
				"total", result.Total,
				"fileNotFound", result.FileNotFound,
				"inExcludedDir", result.InExcludedDir,
			)
		}
	}()
}

// BuildHandler 构建 HTTP Handler（含 BasePath 处理），供外部自行绑定 http.Server
func (a *App) BuildHandler() http.Handler {
	var handler http.Handler = a.router
	if a.config.BasePath != "" {
		mux := http.NewServeMux()
		mux.Handle(a.config.BasePath+"/", http.StripPrefix(a.config.BasePath, a.router))
		mux.HandleFunc(a.config.BasePath, func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, a.config.BasePath+"/", http.StatusMovedPermanently)
		})
		handler = mux
	}
	return handler
}

// Start 启动应用程序（阻塞监听）
func (a *App) Start() error {
	if a.config.UsingDefaultCredentials {
		slog.Info("使用默认管理员账号密码启动")
		slog.Info(fmt.Sprintf("默认管理员账号: %s，默认密码: %s", a.config.Username, a.config.Password))
	}
	slog.Info(fmt.Sprintf("HTTP 访问地址: http://localhost:%s%s/", a.config.Port, a.config.BasePath))
	slog.Info("服务器启动",
		"version", version.GetVersion(),
		"commit", version.GitCommit,
		"build_time", version.BuildTime,
		"port", a.config.Port,
		"base_path", a.config.BasePath)

	a.server = &http.Server{
		Addr:    ":" + a.config.Port,
		Handler: a.BuildHandler(),
	}
	return a.server.ListenAndServe()
}

// initJWTSecret 初始化JWT密钥
func (a *App) initJWTSecret(configs *database.ConfigRepository) error {
	// 检查是否已有JWT密钥
	_, err := configs.Get(context.Background(), "jwt_secret")
	if err == nil {
		// 已存在JWT密钥，无需重新生成
		return nil
	}

	// 生成新的JWT密钥
	secret, err := services.GenerateSecret()
	if err != nil {
		return fmt.Errorf("生成JWT密钥失败: %w", err)
	}

	// 保存JWT密钥到数据库
	if err := configs.Set(context.Background(), &models.Config{
		Key:   "jwt_secret",
		Value: secret,
	}); err != nil {
		return fmt.Errorf("保存JWT密钥失败: %w", err)
	}

	return nil
}

// showHelp 显示帮助信息
func (a *App) showHelp() {
	flag.Usage()
	fmt.Println()
	fmt.Println("示例用法:")
	fmt.Println("  ./songloft -username admin -password admin -port 58091")
	fmt.Println("  ./songloft -username admin -password admin -db data/songloft.db")
	fmt.Println("  ./songloft -username admin -password admin -port 58091 -db data/songloft.db")
	fmt.Println()
	fmt.Println("环境变量:")
	fmt.Println("  ADMIN_USERNAME  - 管理员用户名（可通过 -username 参数指定）")
	fmt.Println("  ADMIN_PASSWORD  - 管理员密码（可通过 -password 参数指定）")
	fmt.Println("  LISTEN_PORT     - 监听端口（默认: 58091，可通过 -port 参数指定）")
	fmt.Println("  DB_PATH         - 数据库文件路径（默认: data/songloft.db，可通过 -db 参数指定）")
	fmt.Println("  BASE_PATH       - URL 基础路径，用于反向代理子路径部署（如 /songloft，可通过 -base-path 参数指定）")
	fmt.Println()
	fmt.Println("注意: 其他配置（如音乐目录、扫描配置等）存储在数据库 config 表中")
}

// normalizeBasePath 规范化 base path：确保以 / 开头、不以 / 结尾，空或 "/" 返回空串
func normalizeBasePath(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "/" {
		return "", nil
	}
	if strings.Contains(raw, "?") || strings.Contains(raw, "#") || strings.Contains(raw, "..") {
		return "", fmt.Errorf("base-path 不能包含 '?', '#' 或 '..': %q", raw)
	}
	if !strings.HasPrefix(raw, "/") {
		raw = "/" + raw
	}
	raw = strings.TrimRight(raw, "/")
	return raw, nil
}

// ParseConfig 解析配置（从命令行参数和环境变量）
func ParseConfig() (*config.AppConfig, error) {
	// 定义命令行参数
	var (
		port     = flag.String("port", "58091", "监听端口")
		dbPath   = flag.String("db", "data/songloft.db", "数据库文件路径")
		username = flag.String("username", "", "管理员用户名")
		password = flag.String("password", "", "管理员密码")
		basePath = flag.String("base-path", "", "URL 基础路径，用于反向代理子路径部署（如 /songloft）")
		help     = flag.Bool("help", false, "显示帮助信息")
		showVer  = flag.Bool("version", false, "显示版本信息")
	)

	// 解析命令行参数
	flag.Parse()

	// 显示版本信息
	if *showVer {
		fmt.Printf("Songloft Version: %s\n", version.GetVersion())
		fmt.Printf("Git Commit: %s\n", version.GitCommit)
		fmt.Printf("Build Time: %s\n", version.BuildTime)
		if version.BuildType != "" {
			fmt.Printf("Build Type: %s\n", version.BuildType)
		} else {
			fmt.Printf("Build Type: full\n")
		}
		os.Exit(0)
	}

	// 显示帮助信息
	if *help {
		a := &App{}
		a.showHelp()
		os.Exit(0)
	}

	// 检查必要凭证（优先使用命令行参数，其次使用环境变量）
	adminUsername := *username
	if adminUsername == "" {
		adminUsername = os.Getenv("ADMIN_USERNAME")
	}

	adminPassword := *password
	if adminPassword == "" {
		adminPassword = os.Getenv("ADMIN_PASSWORD")
	}

	usingDefaultCredentials := false
	if adminUsername == "" {
		adminUsername = "admin"
		usingDefaultCredentials = true
	}
	if adminPassword == "" {
		adminPassword = "admin"
		usingDefaultCredentials = true
	}

	// 获取数据库路径（优先使用命令行参数，其次使用环境变量）
	finalDBPath := *dbPath
	if envDBPath := os.Getenv("DB_PATH"); envDBPath != "" && *dbPath == "data/songloft.db" {
		finalDBPath = envDBPath
	}

	// 获取端口（优先使用命令行参数，其次使用环境变量）
	listenPort := *port
	if listenPort == "58091" {
		if envPort := os.Getenv("LISTEN_PORT"); envPort != "" {
			listenPort = envPort
		}
	}

	// 获取 base path（优先使用命令行参数，其次使用环境变量）
	finalBasePath := *basePath
	if finalBasePath == "" {
		if envBasePath := os.Getenv("BASE_PATH"); envBasePath != "" {
			finalBasePath = envBasePath
		}
	}
	normalizedBasePath, err := normalizeBasePath(finalBasePath)
	if err != nil {
		return nil, err
	}

	// 在线搜索 (xiaomusic-online bridge) — env-driven config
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

	return &config.AppConfig{
		Port:                    listenPort,
		DBPath:                  finalDBPath,
		Username:                adminUsername,
		Password:                adminPassword,
		BasePath:                normalizedBasePath,
		UsingDefaultCredentials: usingDefaultCredentials,
		XiaoMusicOnlineURL:      os.Getenv("XIAOMUSIC_ONLINE_URL"),
		XiaoMusicOnlineDisabled: disabled,
		MaxConcurrentDownloads:  maxDownloads,
	}, nil
}
