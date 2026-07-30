import { useEffect, useState, useCallback } from 'react';
import {
  Sparkles,
  RefreshCw,
  Heart,
  AlertCircle,
  AlertTriangle,
  Play,
  CheckCircle2,
  XCircle,
  X,
  HelpCircle,
  Trophy,
  ChevronLeft,
  ListMusic,
  Flame,
  Plug,
} from 'lucide-react';

// 兜底：backend 偶尔会返 {error: 'not found'} 而非 array，确保 map/filter 时唔会 crash。
// Music Mini (58099) 改版后呢个 guard 必须保留。
const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
import { useRecommend } from '@/stores/recommend';
import { usePlayerStore } from '@/stores/player';
import { recommendApi } from '@/lib/recommendApi';
import type { OnlineSongSource } from '@/stores/player';
import type { RecommendSong } from '@/types/recommend';
import type { HealthResponse } from '@/lib/recommendApi';
import { cn } from '@/lib/utils';
import { RecommendOnboarding } from '@/pages/RecommendOnboarding';
import { PluginGridInstallModal } from '@/components/PluginGridInstallModal';
import type { OnlineTrack } from '@/stores/player';

/**
 * Lightweight in-page toast — no external dependency.
 * Auto-dismisses after 2.5s.
 */
function useToast() {
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);
  const show = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ msg, kind });
    window.setTimeout(() => setToast(null), 2500);
  }, []);
  return { toast, show };
}

export function RecommendPage() {
  const {
    topLists,
    topListDetail,
    topListLoading,
    fetchTopLists,
    fetchTopListDetail,
    sheetTagGroups,
    sheetsByTag,
    sheetsByTagLoading,
    fetchSheetTags,
    fetchSheetsByTag,
  } = useRecommend();
  const play = usePlayerStore((s) => s.play);
  const playOnlineList = usePlayerStore((s) => s.playOnlineList);
  const playOnline = usePlayerStore((s) => s.playOnline);
  const [refreshing, setRefreshing] = useState(false);
  const [apiError, setApiError] = useState(false);
  const [removedKeys, setRemovedKeys] = useState<Set<string>>(new Set());
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(
    () => !localStorage.getItem('recommend_onboarded')
  );
  const [showPluginModal, setShowPluginModal] = useState(false);
  const { toast, show } = useToast();

  // ── 排行榜视图状态 ──
  const [topListView, setTopListView] = useState<'list' | 'detail'>('list');
  const [selectedTopListTitle, setSelectedTopListTitle] = useState('');
  /** 排行榜页顶部 plugin 切换（MusicFree 风格：按 plugin 切 tab） */
  const [selectedTopListPlugin, setSelectedTopListPlugin] = useState<string | null>(null);

  // Music Mini 58099 后端偶尔会返 {error:"not found"} 而非 array，过滤掉。
  const validTopLists = asArray<{plugin: string; data: unknown}>(topLists).filter(
    (g) => Array.isArray(g.data) && g.data.length > 0,
  );
  const validSheetTagGroups = asArray<{plugin: string; data: unknown}>(sheetTagGroups).filter(
    (g) => Array.isArray(g.data) && g.data.length > 0,
  );
  const validSheetsByTag = asArray<{plugin: string; data: unknown; pluginEntry?: string}>(sheetsByTag).filter(
    (g) => Array.isArray(g.data) && g.data.length > 0,
  );
  /** 热门歌单页顶部 plugin 切换 */
  const [selectedSheetPlugin, setSelectedSheetPlugin] = useState<string | null>(null);

  // ── 歌单详情视图状态（点歌单卡片 → 弹出歌单歌曲列表） ──
  const [sheetDetailView, setSheetDetailView] = useState<null | {
    plugin: string;       // plugin entry_path (backend 用嚟 InvokeHTTP)
    pluginName: string;   // plugin display name (UI 显示)
    id: string;           // sheet id
    title: string;        // sheet title
  }>(null);
  const [sheetDetailSongs, setSheetDetailSongs] = useState<RecommendSong[]>([]);
  const [sheetDetailLoading, setSheetDetailLoading] = useState(false);
  const [sheetDetailError, setSheetDetailError] = useState<string | null>(null);

  /** 点歌单卡片：开详情 + 拉歌 */
  const openSheetDetail = useCallback(async (pluginEntry: string, pluginName: string, sheetId: string, sheetTitle: string) => {
    setSheetDetailView({ plugin: pluginEntry, pluginName, id: sheetId, title: sheetTitle });
    setSheetDetailSongs([]);
    setSheetDetailError(null);
    setSheetDetailLoading(true);
    try {
      const resp = await recommendApi.getSheetDetail(pluginEntry, sheetId);
      setSheetDetailSongs(resp.musicList || []);
    } catch (e) {
      console.error('[sheet detail] load failed:', e);
      setSheetDetailError(String((e as Error)?.message || e));
    } finally {
      setSheetDetailLoading(false);
    }
  }, []);

  // ── 推荐页主标签（排行榜 / 热门歌单） ──
  // 2026-07-28 主編決策：刪除「每日推薦」「猜你喜歡」tab，保留「排行榜」「熱門歌單」。
  const [currentTab, setCurrentTab] = useState<'toplist' | 'sheets'>('toplist');
  const [selectedSheetTagId, setSelectedSheetTagId] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetchTopLists().catch((e) => {
        console.error('fetchTopLists failed:', e);
      }),
      fetchSheetTags().catch((e) => {
        console.error('fetchSheetTags failed:', e);
      }),
      recommendApi.getHealth().then(setHealth).catch((e) => {
        console.error('getHealth failed:', e);
      }),
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // 只跑一次，避免无限 retry

  /**
   * Build the backend `song_key` for a RecommendSong. Used for markNegative.
   * Format: "{source}:{id}" — local songs use numeric id, online songs use
   * the platform-qualified string id.
   */
  const songKey = useCallback((s: RecommendSong) => `${s.source}:${s.id}`, []);

  /**
   * Full playback wiring:
   * - Local song: directly call `play(song)` with a LocalSong shape.
   * - Online song: fetch the 5-min stream URL via `recommendApi.getDailyStream`,
   *   then call `playOnline` with an OnlineSongSource. If the RecommendSong
   *   already carries a cached `_streamUrl` + `_streamExpiresAt` that hasn't
   *   expired, skip the fetch.
   */
  const playSong = useCallback(
    async (song: RecommendSong) => {
      try {
        if (song.source === 'local') {
          // LocalSong shape — numeric id required by player store.
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const localSong: any = {
            id: typeof song.id === 'string' ? parseInt(song.id, 10) || 0 : song.id,
            title: song.title,
            artist: song.artist,
            album: song.album || '',
            duration: typeof song.duration === 'number' ? song.duration : 0,
            cover_url: song.artwork,
          };
          play(localSong);
          return;
        }

        // 排行榜歌曲：如果有直链 url，优先用 url 播放
        // Bug 58099 fix: 直鏈路徑無 lyric endpoint，lyricUrl 留 undefined 係預期（同 resolveStreamForSong）
        if (song.url) {
          const onlineSong: OnlineSongSource = {
            kind: 'online',
            platform: song.platform || 'unknown',
            title: song.title,
            artist: song.artist,
            album: song.album || '',
            duration: song.duration || 0,
            quality: 'standard',
            artwork: song.artwork || '',
            source: {},
            // 2026-07-29 Step 8: 带上 song.id（平台 song id），畀 NowPlayingOnline fallback。
            id: song.id,
            streamUrl: song.url,
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
            lyricUrl: undefined,
          };
          playOnline(onlineSong);
          return;
        }

        // Online — use cached stream URL if still valid (>60s left), else fetch.
        const nowSec = Math.floor(Date.now() / 1000);
        let streamUrl = song._streamUrl;
        let expiresAt = song._streamExpiresAt ?? 0;
        // 2026-07-20 Step 7: capture lyric_url from backend response.
        let lyricUrl: string | undefined = (song as { _lyricUrl?: string })._lyricUrl;

        if (!streamUrl || expiresAt - nowSec < 60) {
          const res = await recommendApi.getDailyStream(song.id, {
            platform: song.platform,
            plugin: (song as { _pluginEntry?: string })._pluginEntry,
          });
          if (res) {
            streamUrl = res.stream_url;
            expiresAt = res.expires_at;
            // 2026-07-20 Step 7: capture lyric_url.
            if (res.lyric_url) lyricUrl = res.lyric_url;
          }
        }

        if (!streamUrl) {
          show('无法获取播放链接', 'err');
          return;
        }

        // Build OnlineSongSource. OnlineSong requires several fields; we
        // populate the ones the player/Howl pipeline actually uses.
        const onlineSong: OnlineSongSource = {
          kind: 'online',
          platform: song.platform || 'unknown',
          title: song.title,
          artist: song.artist,
          album: song.album || '',
          duration: song.duration || 0,
          quality: 'standard',
          artwork: song.artwork || '',
          source: {},
          // 2026-07-29 Step 8: 带上 song.id（平台 song id），畀 NowPlayingOnline fallback。
          id: song.id,
          streamUrl,
          expiresAt,
          // 2026-07-20 Step 7: propagate lyric_url (netease) for NowPlaying.
          lyricUrl,
        };
        playOnline(onlineSong);
      } catch (err) {
        console.error('[Recommend] playSong failed:', err);
        show('播放失败', 'err');
      }
    },
    [play, playOnline, show],
  );

  /**
   * 共用：resolve 一首歌嘅 stream URL。本地 / 有直鏈 / cached 都 cover。
   * 返 { streamUrl, expiresAt, lyricUrl? } | null（null = 無法播放：訊息已 show）。
   * 2026-07-20 Step 7: 同步 capture backend 嘅 lyric_url，方便 buildOnlineTrack 帶到 OnlineTrack。
   */
  const resolveStreamForSong = useCallback(
    async (song: RecommendSong): Promise<{ streamUrl: string; expiresAt: number; lyricUrl?: string } | null> => {
      try {
        // 本地無 stream URL — 唔列入播放全部 batch
        if (song.source === 'local') {
          return null;
        }
        // 有直鏈（排行榜、cache 預填）— 唔包 lyric（直接 url 路徑無 lyric endpoint tracking，留 undefined 係預期）
        if (song.url) {
          return { streamUrl: song.url, expiresAt: Math.floor(Date.now() / 1000) + 3600, lyricUrl: undefined };
        }
        const nowSec = Math.floor(Date.now() / 1000);
        let streamUrl = song._streamUrl;
        let expiresAt = song._streamExpiresAt ?? 0;
        let lyricUrl: string | undefined = (song as { _lyricUrl?: string })._lyricUrl;
        if (!streamUrl || expiresAt - nowSec < 60) {
          const res = await recommendApi.getDailyStream(song.id, {
            platform: song.platform,
            plugin: (song as { _pluginEntry?: string })._pluginEntry,
          });
          if (res) {
            streamUrl = res.stream_url;
            expiresAt = res.expires_at;
            if (res.lyric_url) lyricUrl = res.lyric_url;
          }
        }
        if (!streamUrl) {
          return null;
        }
        return { streamUrl, expiresAt, lyricUrl };
      } catch (err) {
        console.error('[Recommend] resolveStreamForSong failed:', err, song);
        return null;
      }
    },
    [],
  );

  /** 共用：RecommendSong + resolved stream → OnlineTrack
   *  Bug 58099 fix: lyricUrl 必須讀 stream.lyricUrl（由 resolveStreamForSong 填入），
   *  而唔係 song._lyricUrl（後者喺直鏈 path 下從未被設過，永遠 undefined）。
   */
  const buildOnlineTrack = useCallback(
    (song: RecommendSong, stream: { streamUrl: string; expiresAt: number; lyricUrl?: string }): OnlineTrack => ({
      id: song.id,
      title: song.title,
      artist: song.artist,
      album: song.album ?? '',
      duration: song.duration || 0,
      artwork: song.artwork ?? '',
      platform: song.platform ?? 'unknown',
      streamUrl: stream.streamUrl,
      expiresAt: stream.expiresAt,
      lyricUrl: stream.lyricUrl,
    }),
    [],
  );

  /**
   * 共用：批量播放。parallel resolve 所有 streamUrl → playOnlineList。
   * 本地歌自動 skip（呢 batch queue 唔支援混 local）。
   * 部分失敗提示 X/Y 首；全失敗提示失敗。
   * @param songs  要播嘅 RecommendSong list
   * @param label  提示文字 e.g. "每日推荐" / "歌單" / "排行榜"
   */
  const playListOfOnlineSongs = useCallback(
    async (songs: RecommendSong[], label: string) => {
      const filtered = songs.filter((s) => !removedKeys.has(songKey(s)));
      if (filtered.length === 0) {
        show('呢個列表冇歌可播', 'err');
        return;
      }
      const onlineOnly = filtered.filter((s) => s.source !== 'local');
      const localCount = filtered.length - onlineOnly.length;
      if (onlineOnly.length === 0) {
        show('呢個列表只有本地歌曲，暫唔支援批量播', 'err');
        return;
      }
      show('準備 ' + label + ' · ' + onlineOnly.length + ' 首…', 'ok');
      const results = await Promise.allSettled(
        onlineOnly.map(async (s) => {
          const stream = await resolveStreamForSong(s);
          if (!stream) throw new Error('no stream');
          return { song: s, stream };
        }),
      );
      const ok: OnlineTrack[] = [];
      let fail = 0;
      results.forEach((r) => {
        if (r.status === 'fulfilled') {
          ok.push(buildOnlineTrack(r.value.song, r.value.stream));
        } else {
          fail++;
        }
      });
      if (ok.length === 0) {
        show('未能獲取任何播放連結', 'err');
        return;
      }
      playOnlineList(ok, 0);
      const parts: string[] = ['已播 ' + ok.length + ' 首'];
      if (fail > 0) parts.push(fail + ' 失敗');
      if (localCount > 0) parts.push(localCount + ' 本地略過');
      show(parts.join(' · '), fail > 0 ? 'err' : 'ok');
    },
    [removedKeys, songKey, resolveStreamForSong, buildOnlineTrack, playOnlineList, show],
  );

  /** 「不喜欢」— mark negative, hide from UI immediately, toast. */
  const handleNegative = useCallback(
    async (song: RecommendSong) => {
      const key = songKey(song);
      // Optimistic: remove from UI right away.
      setRemovedKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      show('已忽略', 'ok');
      try {
        await recommendApi.markNegative(key);
      } catch (err) {
        console.error('[Recommend] markNegative failed:', err);
      }
    },
    [songKey, show],
  );

  /** 「收藏」— call collect, toast. */
  const handleCollect = useCallback(
    async (song: RecommendSong) => {
      show('已收藏', 'ok');
      try {
        await recommendApi.collect(song.id);
      } catch (err) {
        console.error('[Recommend] collect failed:', err);
      }
    },
    [show],
  );

  /** 「为什么推荐」— fetch explain reasons, toast. */
  const handleExplain = useCallback(
    async (song: RecommendSong) => {
      try {
        const res = await recommendApi.getExplain(song.id);
        const reasons = res?.reasons?.length
          ? res.reasons.join('、')
          : '暂无推荐理由';
        show(reasons, 'ok');
      } catch (err) {
        console.error('[Recommend] getExplain failed:', err);
        show('获取推荐理由失败', 'err');
      }
    },
    [show],
  );

  // ── 排行榜交互 ──

  /**
   * 显示名（plugin field）→ backend entry path 嘅映射。
   * backend /api/v1/jsplugin/recommend/toplist/{plugin}/{id} 需要 entry path。
   */
  const pluginDisplayToEntry = useCallback((display: string): string => {
    // display name (来自 backend fan-out) → backend entry_path
    // 2026-07-18: DB 已齐全部 active plugins，映射应覆盖所有 entry_path
    const m: Record<string, string> = {
      '元力榜单': 'yuanli-bridge',
      '本地推荐': 'recommend',
      '智能推荐': 'recommend',
      '酷狗榜单': 'kg',
      '酷我榜单': 'kw',
      'QQ榜单': 'qq',
      '碳酸氢钠': 'carbonate',
      'Meting': 'meting',
    };
    return m[display] ?? display;
  }, []);

  /** 点击排行榜卡片 → 加载榜内歌曲（plugin entry + id） */
  const handleSelectTopList = useCallback(
    (pluginDisplay: string, id: string, title: string) => {
      setSelectedTopListTitle(title);
      setTopListView('detail');
      const entry = pluginDisplayToEntry(pluginDisplay);
      fetchTopListDetail(entry, id);
    },
    [fetchTopListDetail, pluginDisplayToEntry],
  );

  /** 排行榜详情 → 返回列表 */
  const handleBackToTopLists = useCallback(() => {
    setTopListView('list');
    setSelectedTopListTitle('');
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        fetchTopLists().catch((e) => {
          console.error('refresh fetchTopLists failed:', e);
          throw e;
        }),
        fetchSheetTags().catch((e) => {
          console.error('refresh fetchSheetTags failed:', e);
          throw e;
        }),
      ]);
      setApiError(false);
      show('已更新', 'ok');
    } catch (err) {
      console.error('Refresh failed:', err);
      setApiError(true);
      show('刷新失败', 'err');
    } finally {
      setRefreshing(false);
    }
  };

  if (showOnboarding) {
    return (
      <RecommendOnboarding
        open={showOnboarding}
        onComplete={() => {
          localStorage.setItem('recommend_onboarded', '1');
          setShowOnboarding(false);
        }}
      />
    );
  }

  if (topListLoading && !topLists.length) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <Sparkles className="mx-auto h-12 w-12 animate-pulse text-primary" />
          <p className="mt-4 text-muted-foreground">正在加载排行榜...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto p-6 space-y-8">
      {/* 错误提示条 */}
      {apiError && (
        <div className="space-y-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span className="font-medium">推荐暂不可用</span>
          </div>
          <p className="text-xs text-red-600/80 ml-7">
            推荐服务暂时不可用，可能是网络异常或插件未正确加载。请稍后重试或检查插件状态。
          </p>
          <button
            onClick={() => {
              setApiError(false);
              setRefreshing(true);
              handleRefresh();
            }}
            className="ml-7 text-xs underline hover:no-underline"
          >
            重新检测服务状态
          </button>
        </div>
      )}

      {/* 健康状态条 */}
      {health && !health.ok && (
        <div className="flex items-center gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-700">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <span>推荐服务部分功能异常：{health.issues.join(', ')}</span>
        </div>
      )}

      {/* Toast 提示 */}
      {toast && (
        <div
          className={cn(
            'fixed right-6 top-6 z-50 flex items-center gap-2 rounded-lg border px-4 py-2 text-sm shadow-lg',
            toast.kind === 'ok'
              ? 'border-green-500/30 bg-green-500/10 text-green-600'
              : 'border-red-500/30 bg-red-500/10 text-red-600',
          )}
        >
          {toast.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <XCircle className="h-4 w-4" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* 歌单详情 Modal — 2026-07-17 新增 */}
      <SheetDetailModal
        view={sheetDetailView}
        songs={sheetDetailSongs}
        loading={sheetDetailLoading}
        error={sheetDetailError}
        onClose={() => setSheetDetailView(null)}
        onPlay={playSong}
        onPlayAll={() => {
          if (sheetDetailView) {
            playListOfOnlineSongs(sheetDetailSongs, '歌單 · ' + sheetDetailView.title);
          }
        }}
      />

      {/* 网格插件安装 Modal */}
      <PluginGridInstallModal
        open={showPluginModal}
        onClose={() => setShowPluginModal(false)}
        onInstalled={() => {
          setShowPluginModal(false);
          setCurrentTab('sheets');
        }}
      />

      {/* 标题区 */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-3 text-3xl font-bold">
            {currentTab === 'toplist' && <Trophy className="h-8 w-8 text-yellow-500" />}
            {currentTab === 'sheets' && <Flame className="h-8 w-8 text-orange-500" />}
            {currentTab === 'toplist' && '排行榜'}
            {currentTab === 'sheets' && '热门歌单'}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {currentTab === 'toplist' && (
              <>覆盖网易云、咪咕、iTunes 多平台热门榜</>
            )}
            {currentTab === 'sheets' && (
              <>按风格浏览编辑精选歌单</>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowPluginModal(true)}
            className="flex items-center gap-2 rounded-md bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted/80"
          >
            <Plug className="h-4 w-4" />
            网格插件
          </button>
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="flex items-center gap-2 rounded-md bg-primary/10 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
            {refreshing ? '刷新中...' : '刷新'}
          </button>
        </div>
      </div>

      {/* ── 主 Tab 导航：排行榜 / 热门歌单 ── */}
      <div className="flex flex-wrap gap-2 border-b border-border/50 pb-1">
        {(
          [
            { id: 'toplist', label: '排行榜', icon: <Trophy className="h-4 w-4" /> },
            { id: 'sheets', label: '热门歌单', icon: <Flame className="h-4 w-4" /> },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setCurrentTab(tab.id);
              // 进入 sheets tab 时，自动选第一个 tag 触发 fetch
              if (tab.id === 'sheets' && sheetTagGroups.length > 0 && !selectedSheetTagId) {
                const firstGroup = sheetTagGroups[0];
                const first = firstGroup?.data?.[0];
                if (first) {
                  setSelectedSheetTagId(first.id);
                  fetchSheetsByTag(first.id);
                }
              }
              // 进入 toplist detail 视图后切出去，重置回 list
              if (tab.id !== 'toplist') {
                setTopListView('list');
                setSelectedTopListTitle('');
              }
            }}
            className={cn(
              'flex items-center gap-2 rounded-t-md border-b-2 px-4 py-2 text-sm font-medium transition-colors',
              currentTab === tab.id
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground',
            )}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── 排行榜 (MusicFree 风格：顶部 plugin tab 切换) ── */}
      {currentTab === 'toplist' && topListView === 'list' && (
        <section>
          <h2 className="mb-4 flex items-center gap-2 text-xl font-semibold">
            <Trophy className="h-5 w-5 text-yellow-500" />
            热门榜单
          </h2>

          {/* 插件 Tab 栏（按 plugin 切换，对应 MusicFree 顶部 tab） */}
          {validTopLists.length > 0 ? (
            <div className="mb-4 flex flex-wrap gap-2 border-b border-border/50 pb-2">
              {validTopLists.map((group) => (
                <button
                  key={group.plugin}
                  type="button"
                  onClick={() => setSelectedTopListPlugin(group.plugin)}
                  className={cn(
                    'rounded-t-md border-b-2 px-4 py-2 text-sm font-medium transition-colors',
                    (selectedTopListPlugin ?? validTopLists[0]?.plugin) === group.plugin
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {group.plugin}
                </button>
              ))}
            </div>
          ) : null}

          {/* 当前 plugin 嘅 toplist 卡片（6 列响应式） */}
          {(() => {
            const validLists = asArray<{plugin: string; data: unknown}>(topLists).filter(
              (g) => Array.isArray(g.data) && g.data.length > 0,
            );
            if (validLists.length === 0) {
              return (
                <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
                  <Trophy className="mx-auto h-10 w-10" />
                  <p className="mt-3">暂无排行榜数据</p>
                  <p className="mt-2 text-xs">可能插件未加载或未实现 /toplists 端点</p>
                </div>
              );
            }
            const activePlugin = selectedTopListPlugin ?? validLists[0]?.plugin;
            const activeGroup = validLists.find((g) => g.plugin === activePlugin);
            const items = asArray<{id: string; title: string; cover?: string; desc?: string}>(activeGroup?.data);
            if (items.length === 0) {
              return (
                <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
                  <Trophy className="mx-auto h-10 w-10" />
                  <p className="mt-3">该插件暂无可用的排行榜</p>
                </div>
              );
            }
            return (
              <div className="grid gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {items.map((item) => (
                  <button
                    key={`${activePlugin}-${item.id}`}
                    type="button"
                    onClick={() => handleSelectTopList(activePlugin, item.id, item.title)}
                    className="group flex flex-col gap-2 overflow-hidden rounded-lg border bg-card text-left transition-colors hover:bg-accent"
                  >
                    {/* 封面占位（grad placeholder until we have cover） */}
                    <div className="relative aspect-square w-full overflow-hidden bg-gradient-to-br from-primary/20 via-primary/10 to-muted">
                      {item.cover ? (
                        <img
                          src={item.cover}
                          alt={item.title}
                          className="h-full w-full object-cover transition-transform group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Trophy className="h-12 w-12 text-primary/40" />
                        </div>
                      )}
                    </div>
                    <div className="flex-1 p-3">
                      <div className="line-clamp-1 font-medium">{item.title}</div>
                      {item.desc && (
                        <div className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                          数据来源: {item.desc}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            );
          })()}
        </section>
      )}

      {/* ── 排行榜详情 ── */}
      {currentTab === 'toplist' && topListView === 'detail' && (
        <section>
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleBackToTopLists}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-accent"
              >
                <ChevronLeft className="h-4 w-4" />
                排行榜
              </button>
              <h2 className="text-xl font-semibold">{selectedTopListTitle}</h2>
            </div>
            {topListDetail.length > 0 && (
              <button
                type="button"
                onClick={() => playListOfOnlineSongs(topListDetail, '排行榜 · ' + selectedTopListTitle)}
                className="inline-flex items-center gap-2 rounded-md bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/20"
                title="按顺序播完榜内所有歌"
              >
                <Play className="h-3.5 w-3.5" />
                播放全部
              </button>
            )}
          </div>
          {topListLoading ? (
            <div className="flex items-center justify-center py-12">
              <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : topListDetail.length === 0 ? (
            <div className="rounded-lg border border-dashed p-12 text-center">
              <Trophy className="mx-auto h-10 w-10 text-muted-foreground" />
              <p className="mt-3 text-muted-foreground">暂无歌曲数据</p>
            </div>
          ) : (
            <ul className="divide-y rounded-lg border">
              {topListDetail.map((s, idx) => (
                <SongRow
                  key={`${s.id}-${idx}`}
                  song={s}
                  idx={idx + 1}
                  onPlay={playSong}
                  onNegative={handleNegative}
                  onCollect={handleCollect}
                  onExplain={handleExplain}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {/* ── 热门歌单 (MusicFree 风格：顶部 plugin tab 切换) ── */}
      {currentTab === 'sheets' && (
        <section>
          <h2 className="mb-4 flex items-center gap-2 text-xl font-semibold">
            <Flame className="h-5 w-5 text-orange-500" />
            热门歌单
          </h2>

          {/* 插件 Tab 栏（按 plugin 切换，对应 MusicFree 顶部 tab） */}
          {validSheetTagGroups.length > 0 ? (
            <div className="mb-4 flex flex-wrap gap-2 border-b border-border/50 pb-2">
              {validSheetTagGroups.map((g) => (
                <button
                  key={g.plugin}
                  type="button"
                  onClick={() => {
                    setSelectedSheetPlugin(g.plugin);
                    // 切 plugin → 自动选第一个 tag + 拉歌单
                    const tags = asArray<{id: string; title: string}>(g.data);
                    const firstTag = tags[0];
                    if (firstTag) {
                      setSelectedSheetTagId(firstTag.id);
                      fetchSheetsByTag(firstTag.id);
                    }
                  }}
                  className={cn(
                    'rounded-t-md border-b-2 px-4 py-2 text-sm font-medium transition-colors',
                    (selectedSheetPlugin ?? validSheetTagGroups[0]?.plugin) === g.plugin
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {g.plugin}
                </button>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
              <Flame className="mx-auto mb-3 h-10 w-10" />
              <p>暂无热门歌单</p>
              <p className="mt-2 text-xs">可能相关插件未加载</p>
            </div>
          )}

          {/* 当前 plugin 嘅 tag 列表 */}
          {(() => {
            const activePlugin = selectedSheetPlugin ?? validSheetTagGroups[0]?.plugin;
            const activeGroup = validSheetTagGroups.find((g) => g.plugin === activePlugin);
            const pluginTags = asArray<{id: string; title: string}>(activeGroup?.data);

            return (
              <>
                {pluginTags.length > 0 && (
                  <div className="mb-4 flex flex-wrap gap-2">
                    {pluginTags.map((tag) => (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => {
                          setSelectedSheetTagId(tag.id);
                          fetchSheetsByTag(tag.id);
                        }}
                        className={cn(
                          'rounded-full border px-3 py-1 text-sm transition-colors',
                          selectedSheetTagId === tag.id
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        {tag.title}
                      </button>
                    ))}
                  </div>
                )}

                {/* 选中 tag 后的歌单列表 */}
                {selectedSheetTagId && (
                  <>
                    {sheetsByTagLoading ? (
                      <div className="flex items-center justify-center py-12">
                        <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
                      </div>
                    ) : validSheetsByTag.length === 0 ? (
                      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
                        <ListMusic className="mx-auto h-10 w-10" />
                        <p className="mt-3">该标签下暂无歌单</p>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        {validSheetsByTag.map((group) => {
                          const sheets = asArray<{id: string; title: string; pic?: string; desc?: string; source?: string}>(group.data);
                          return (
                          <div key={group.plugin}>
                            <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
                              <span className="rounded bg-primary/10 px-2 py-0.5 text-xs text-primary">
                                {group.plugin}
                              </span>
                              <span>· {sheets.length} 个歌单</span>
                            </h3>
                            <div className="grid gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                              {sheets.map((sheet) => (
                                <button
                                  key={`${group.plugin}-${sheet.id}`}
                                  type="button"
                                  onClick={() => {
                                    // backend 喺 sheets-by-tag 入面 embed pluginEntry (entry_path)；
                                    // 如果冇（例如 fallback 数据），fallback 用 plugin name
                                    // —— 大多数情况下 backend handler 会返正确 entry_path
                                    const pluginEntry = group.pluginEntry || group.plugin;
                                    openSheetDetail(pluginEntry, group.plugin, sheet.id, sheet.title);
                                  }}
                                  className="group flex flex-col gap-2 overflow-hidden rounded-lg border bg-card text-left transition-colors hover:bg-accent"
                                >
                                  <div className="relative aspect-square w-full overflow-hidden bg-gradient-to-br from-orange-500/20 via-orange-500/10 to-muted">
                                    {sheet.pic ? (
                                      <img
                                        src={sheet.pic}
                                        alt={sheet.title}
                                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                                      />
                                    ) : (
                                      <div className="flex h-full w-full items-center justify-center">
                                        <ListMusic className="h-12 w-12 text-orange-500/40" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex-1 p-3">
                                    <div className="line-clamp-1 font-medium">{sheet.title}</div>
                                    {sheet.desc && (
                                      <div className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                                        {sheet.desc}
                                      </div>
                                    )}
                                    {sheet.source && (
                                      <div className="mt-1 line-clamp-1 text-xs text-muted-foreground/70">
                                        来源: {sheet.source}
                                      </div>
                                    )}
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </>
            );
          })()}
        </section>
      )}
    </div>
  );
}

function SongRow({
  song,
  idx,
  onPlay,
  onNegative,
  onCollect,
  onExplain,
}: {
  song: RecommendSong;
  idx: number;
  onPlay: (song: RecommendSong) => void;
  onNegative: (song: RecommendSong) => void;
  onCollect: (song: RecommendSong) => void;
  onExplain: (song: RecommendSong) => void;
}) {
  return (
    <li className="group flex items-center gap-4 p-3 hover:bg-accent">
      <span className="w-6 text-center text-sm text-muted-foreground">{idx}</span>
      <button
        type="button"
        onClick={() => onPlay(song)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary opacity-0 transition-opacity group-hover:opacity-100"
        aria-label={`播放 ${song.title}`}
      >
        <Play className="h-4 w-4" />
      </button>
      <div className="flex-1 min-w-0">
        <div className="truncate font-medium">{song.title}</div>
        <div className="truncate text-xs text-muted-foreground">
          {song.artist}
          {song.album ? ` · ${song.album}` : ''}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {song._isNewRelease === 'brand_new' && (
          <span className="rounded bg-green-500/10 px-2 py-0.5 text-xs text-green-600">
            新歌首发
          </span>
        )}
        {song._isNewRelease === 'fresh' && (
          <span className="rounded bg-blue-500/10 px-2 py-0.5 text-xs text-blue-600">新歌</span>
        )}
        <span className="text-xs text-muted-foreground">
          {song.source === 'local' ? '本地' : song.platform || '在线'}
        </span>
        <button
          type="button"
          onClick={() => onExplain(song)}
          title="为什么推荐"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-primary group-hover:opacity-100"
          aria-label={`为什么推荐 ${song.title}`}
        >
          <HelpCircle className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => onCollect(song)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100"
          aria-label={`收藏 ${song.title}`}
        >
          <Heart className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => onNegative(song)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100"
          aria-label={`不喜欢 ${song.title}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </li>
  );
}

// ════════════════════════════════════════════════════════════
// 歌单详情 Modal (2026-07-17 新增)
// 点热门歌单卡片 → 显示歌单歌曲列表 + 一键播放
// ════════════════════════════════════════════════════════════
function SheetDetailModal({
  view,
  songs,
  loading,
  error,
  onClose,
  onPlay,
  onPlayAll,
}: {
  view: { plugin: string; pluginName: string; id: string; title: string } | null;
  songs: RecommendSong[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onPlay: (song: RecommendSong) => void;
  /** 2026-07-20: play all songs in the modal at once */
  onPlayAll: () => void;
}) {
  if (!view) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-3xl overflow-hidden rounded-lg bg-background shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b p-5">
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="rounded bg-primary/10 px-2 py-0.5 text-primary">
                {view.pluginName}
              </span>
              <span>·</span>
              <span>歌单 · {songs.length} 首</span>
            </div>
            <h2 className="truncate text-xl font-semibold">{view.title}</h2>
          </div>
          {songs.length > 0 && (
            <button
              type="button"
              onClick={onPlayAll}
              className="mr-2 inline-flex items-center gap-2 rounded-md bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/20"
              title="按顺序播完所有可见歌"
            >
              <Play className="h-4 w-4" />
              播放全部
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-4 flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-accent"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[calc(85vh-100px)] overflow-y-auto p-3">
          {loading ? (
            <div className="flex items-center justify-center py-16">
              <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : error ? (
            <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
              <AlertCircle className="mx-auto h-10 w-10" />
              <p className="mt-3">加载歌单失败</p>
              <p className="mt-1 text-xs">{error}</p>
            </div>
          ) : songs.length === 0 ? (
            <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
              <ListMusic className="mx-auto h-10 w-10" />
              <p className="mt-3">该歌单暂无歌曲</p>
              <p className="mt-1 text-xs">
                (插件 <code>{view.plugin}</code> 可能未实现 <code>/sheet/&#123;id&#125;</code> 端点)
              </p>
            </div>
          ) : (
            <ol className="divide-y">
              {songs.map((song, idx) => (
                <li key={`${song.id}-${idx}`} className="group flex items-center gap-4 p-3 hover:bg-accent">
                  <span className="w-8 text-center text-sm text-muted-foreground">{idx + 1}</span>
                  <button
                    type="button"
                    onClick={() => onPlay(song)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary opacity-0 transition-opacity group-hover:opacity-100"
                    aria-label={`播放 ${song.title}`}
                  >
                    <Play className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{song.title}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {song.artist}
                      {song.album ? ` · ${song.album}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {song.source === 'local' ? '本地' : song.platform || '在线'}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
// edit test
