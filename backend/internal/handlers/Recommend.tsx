import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Sparkles,
  RefreshCw,
  TrendingUp,
  Music,
  Heart,
  AlertCircle,
  AlertTriangle,
  Play,
  CheckCircle2,
  XCircle,
  X,
  HelpCircle,
  History,
  Trophy,
  ChevronLeft,
  ListMusic,
  Flame,
} from 'lucide-react';
import { useRecommend } from '@/stores/recommend';
import { usePlayerStore } from '@/stores/player';
import { recommendApi } from '@/lib/recommendApi';
import type { OnlineSongSource } from '@/stores/player';
import type { RecommendSong } from '@/types/recommend';
import type { MetricsResponse, HealthResponse } from '@/lib/recommendApi';
import { cn } from '@/lib/utils';
import { RecommendOnboarding } from '@/pages/RecommendOnboarding';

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
    daily,
    guess,
    loading,
    fetchDaily,
    fetchGuess,
    topLists,
    topListDetail,
    topListLoading,
    fetchTopLists,
    fetchTopListDetail,
    sheetTags,
    sheetTagGroups,
    sheetsByTag,
    sheetsByTagLoading,
    fetchSheetTags,
    fetchSheetsByTag,
  } = useRecommend();
  const play = usePlayerStore((s) => s.play);
  const playOnline = usePlayerStore((s) => s.playOnline);
  const [refreshing, setRefreshing] = useState(false);
  const [apiError, setApiError] = useState(false);
  const [removedKeys, setRemovedKeys] = useState<Set<string>>(new Set());
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(
    () => !localStorage.getItem('recommend_onboarded')
  );
  const { toast, show } = useToast();

  // ── 排行榜视图状态 ──
  const [topListView, setTopListView] = useState<'list' | 'detail'>('list');
  const [selectedTopListTitle, setSelectedTopListTitle] = useState('');
  /** 排行榜页顶部 plugin 切换（MusicFree 风格：按 plugin 切 tab） */
  const [selectedTopListPlugin, setSelectedTopListPlugin] = useState<string | null>(null);
  /** 热门歌单页顶部 plugin 切换 */
  const [selectedSheetPlugin, setSelectedSheetPlugin] = useState<string | null>(null);

  // ── 推荐页主标签（每日推荐 / 猜你喜欢 / 排行榜 / 热门歌单） ──
  const [currentTab, setCurrentTab] = useState<'daily' | 'guess' | 'toplist' | 'sheets'>('daily');
  const [selectedSheetTagId, setSelectedSheetTagId] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetchDaily().catch((e) => {
        console.error('fetchDaily failed:', e);
        setApiError(true);
      }),
      fetchGuess(0).catch((e) => {
        console.error('fetchGuess failed:', e);
        setApiError(true);
      }),
      fetchTopLists().catch((e) => {
        console.error('fetchTopLists failed:', e);
      }),
      fetchSheetTags().catch((e) => {
        console.error('fetchSheetTags failed:', e);
      }),
      recommendApi.getHealth().then(setHealth).catch((e) => {
        console.error('getHealth failed:', e);
      }),
      recommendApi.getMetrics().then(setMetrics).catch((e) => {
        console.error('getMetrics failed:', e);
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
            streamUrl: song.url,
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
          };
          playOnline(onlineSong);
          return;
        }

        // Online — use cached stream URL if still valid (>60s left), else fetch.
        const nowSec = Math.floor(Date.now() / 1000);
        let streamUrl = song._streamUrl;
        let expiresAt = song._streamExpiresAt ?? 0;

        if (!streamUrl || expiresAt - nowSec < 60) {
          const res = await recommendApi.getDailyStream(song.id, {
            platform: song.platform,
            plugin: (song as { _pluginEntry?: string })._pluginEntry,
          });
          if (res) {
            streamUrl = res.stream_url;
            expiresAt = res.expires_at;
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
          streamUrl,
          expiresAt,
        };
        playOnline(onlineSong);
      } catch (err) {
        console.error('[Recommend] playSong failed:', err);
        show('播放失败', 'err');
      }
    },
    [play, playOnline, show],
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
    // Meting → meting, 碳酸氢钠 → carbonate, …— backend 实际 entry path
    const m: Record<string, string> = {
      '元力榜单': 'yuanli-bridge',
      '碳酸氢钠': 'carbonate',
      '碳酸Meting': 'meting',
      '本地推荐': 'local-fallback',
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

  const navigate = useNavigate();

  const handleRefresh = async () => {
    if (apiError) {
      // 服务不可用时不做任何 API call，避免无效请求
      return;
    }
    setRefreshing(true);
    console.log('AB group: A');
    try {
      await recommendApi.markNegative('refresh_trigger');
      await Promise.all([
        fetchDaily().catch((e) => {
          console.error('refresh fetchDaily failed:', e);
          throw e;
        }),
        fetchGuess(0).catch((e) => {
          console.error('refresh fetchGuess failed:', e);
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

  if (loading && !daily) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <Sparkles className="mx-auto h-12 w-12 animate-pulse text-primary" />
          <p className="mt-4 text-muted-foreground">为你精心挑选中...</p>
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

      {/* 标题区 */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-3 text-3xl font-bold">
            {currentTab === 'daily' && <Sparkles className="h-8 w-8 text-primary" />}
            {currentTab === 'guess' && <HelpCircle className="h-8 w-8 text-primary" />}
            {currentTab === 'toplist' && <Trophy className="h-8 w-8 text-yellow-500" />}
            {currentTab === 'sheets' && <Flame className="h-8 w-8 text-orange-500" />}
            {currentTab === 'daily' && '每日推荐'}
            {currentTab === 'guess' && '猜你喜欢'}
            {currentTab === 'toplist' && '排行榜'}
            {currentTab === 'sheets' && '热门歌单'}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {currentTab === 'daily' && (
              <>今日精选 · {daily?.date || ''} · {daily?.total || 0} 首</>
            )}
            {currentTab === 'guess' && (
              <>根据你的听歌习惯，从历史偏好猜你想听</>
            )}
            {currentTab === 'toplist' && (
              <>覆盖网易云、咪咕、iTunes 多平台热门榜</>
            )}
            {currentTab === 'sheets' && (
              <>按风格浏览编辑精选歌单</>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {currentTab === 'daily' && (
            <>
              <button
                onClick={() => navigate('/recommend/history')}
                className="flex items-center gap-2 rounded-md bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted/80"
              >
                <History className="h-4 w-4" />
                历史推荐
              </button>
              <button
                onClick={handleRefresh}
                disabled={refreshing || apiError}
                title={apiError ? '推荐服务不可用，请稍后重试' : ''}
                className="flex items-center gap-2 rounded-md bg-primary/10 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
                {refreshing ? '刷新中...' : '换一批'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── 主 Tab 导航：每日推荐 / 猜你喜欢 / 排行榜 / 热门歌单 ── */}
      <div className="flex flex-wrap gap-2 border-b border-border/50 pb-1">
        {(
          [
            { id: 'daily', label: '每日推荐', icon: <Sparkles className="h-4 w-4" /> },
            { id: 'guess', label: '猜你喜欢', icon: <HelpCircle className="h-4 w-4" /> },
            { id: 'toplist', label: '排行榜', icon: <Trophy className="h-4 w-4" /> },
            { id: 'sheets', label: '热门歌单', icon: <Flame className="h-4 w-4" /> },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setCurrentTab(tab.id);
              // 进入 sheets tab 时，自动选第一个 tag 触发 fetch
              if (tab.id === 'sheets' && sheetTags.length > 0 && !selectedSheetTagId) {
                const first = sheetTags[0];
                setSelectedSheetTagId(first.id);
                fetchSheetsByTag(first.id);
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

      {/* 来源分布 */}
      {daily && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard icon={<Music />} label="本地歌曲" value={daily.source_mix.local} />
          <StatCard icon={<TrendingUp />} label="在线新歌" value={daily.source_mix.online} />
          <StatCard
            icon={<Sparkles />}
            label="新歌比例"
            value={`${Math.round((daily.source_mix.online / daily.total) * 100)}%`}
          />
          <StatCard
            icon={<Heart />}
            label="状态"
            value={daily.is_degraded ? '降级' : '正常'}
            variant={daily.is_degraded ? 'warning' : 'ok'}
          />
        </div>
      )}

      {/* 每日推荐 Bucket */}
      {currentTab === 'daily' && daily && (
        <section>
          <h2 className="mb-4 text-xl font-semibold">今日歌单</h2>
          {(() => {
            // Filter out disliked songs across all buckets.
            const visibleBuckets = Object.fromEntries(
              Object.entries(daily.buckets).map(([lang, songs]) => [
                lang,
                songs.filter((s) => !removedKeys.has(songKey(s))),
              ]),
            );
            const totalVisible = Object.values(visibleBuckets).reduce(
              (sum, songs) => sum + songs.length,
              0,
            );
            if (totalVisible === 0) {
              return (
                <div className="rounded-lg border border-dashed p-12 text-center">
                  <Sparkles className="mx-auto h-10 w-10 text-muted-foreground" />
                  <p className="mt-3 text-muted-foreground">
                    暂时无新歌推荐，请听多几首歌
                  </p>
                  <button
                    onClick={handleRefresh}
                    disabled={refreshing}
                    className="mt-4 inline-flex items-center gap-2 rounded-md bg-primary/10 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
                  >
                    <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
                    手动刷新
                  </button>
                </div>
              );
            }
            return (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {Object.entries(visibleBuckets).map(([lang, songs]) => (
                  <LangBucket
                    key={lang}
                    lang={lang}
                    songs={songs}
                    onPlay={playSong}
                    onNegative={handleNegative}
                    onCollect={handleCollect}
                    onExplain={handleExplain}
                  />
                ))}
              </div>
            );
          })()}
        </section>
      )}

      {/* KPI 指标卡片 */}
      {currentTab === 'daily' && metrics && (
        <section>
          <h2 className="mb-4 text-xl font-semibold">推荐数据</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatCard
              icon={<TrendingUp />}
              label="完成率"
              value={`${Math.round(metrics.play_through_rate * 100)}%`}
            />
            <StatCard
              icon={<X />}
              label="跳过率"
              value={`${Math.round(metrics.skip_rate * 100)}%`}
            />
            <StatCard
              icon={<Heart />}
              label="收藏数"
              value={metrics.collect_count}
            />
            <StatCard
              icon={<XCircle />}
              label="不感兴趣"
              value={metrics.negative_count}
            />
          </div>
        </section>
      )}

      {/* ── 排行榜 (MusicFree 风格：顶部 plugin tab 切换) ── */}
      {currentTab === 'toplist' && topListView === 'list' && (
        <section>
          <h2 className="mb-4 flex items-center gap-2 text-xl font-semibold">
            <Trophy className="h-5 w-5 text-yellow-500" />
            热门榜单
          </h2>

          {/* 插件 Tab 栏（按 plugin 切换，对应 MusicFree 顶部 tab） */}
          <div className="mb-4 flex flex-wrap gap-2 border-b border-border/50 pb-2">
            {topLists.map((group) => (
              <button
                key={group.plugin}
                type="button"
                onClick={() => setSelectedTopListPlugin(group.plugin)}
                className={cn(
                  'rounded-t-md border-b-2 px-4 py-2 text-sm font-medium transition-colors',
                  (selectedTopListPlugin ?? topLists[0]?.plugin) === group.plugin
                    ? 'border-primary text-primary'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {group.plugin}
              </button>
            ))}
          </div>

          {/* 当前 plugin 嘅 toplist 卡片（6 列响应式） */}
          {(() => {
            const activePlugin = selectedTopListPlugin ?? topLists[0]?.plugin;
            const activeGroup = topLists.find((g) => g.plugin === activePlugin);
            const items = activeGroup?.data ?? [];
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
          <div className="mb-4 flex items-center gap-2">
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

      {/* 猜你喜欢 */}
      {currentTab === 'guess' && guess && (
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-semibold">猜你喜欢</h2>
            <span className="text-xs text-muted-foreground">
              {guess.total} 首 · 冷启动 L{guess.cold_start_level}
            </span>
          </div>
          {(() => {
            const visible = guess.songs.filter((s) => !removedKeys.has(songKey(s)));
            if (visible.length === 0) {
              return (
                <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
                  听多几首歌，呢度会更精准 ✨
                </p>
              );
            }
            return (
              <ul className="divide-y rounded-lg border">
                {visible.map((s, idx) => (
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
            );
          })()}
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
          {sheetTagGroups.length > 0 ? (
            <div className="mb-4 flex flex-wrap gap-2 border-b border-border/50 pb-2">
              {sheetTagGroups.map((g) => (
                <button
                  key={g.plugin}
                  type="button"
                  onClick={() => {
                    setSelectedSheetPlugin(g.plugin);
                    // 切 plugin → 自动选第一个 tag + 拉歌单
                    const firstTag = g.data[0];
                    if (firstTag) {
                      setSelectedSheetTagId(firstTag.id);
                      fetchSheetsByTag(firstTag.id);
                    }
                  }}
                  className={cn(
                    'rounded-t-md border-b-2 px-4 py-2 text-sm font-medium transition-colors',
                    (selectedSheetPlugin ?? sheetTagGroups[0]?.plugin) === g.plugin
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
            const activePlugin = selectedSheetPlugin ?? sheetTagGroups[0]?.plugin;
            const activeGroup = sheetTagGroups.find((g) => g.plugin === activePlugin);
            const pluginTags = activeGroup?.data ?? [];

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
                    ) : sheetsByTag.length === 0 ? (
                      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
                        <ListMusic className="mx-auto h-10 w-10" />
                        <p className="mt-3">该标签下暂无歌单</p>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        {sheetsByTag.map((group) => (
                          <div key={group.plugin}>
                            <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
                              <span className="rounded bg-primary/10 px-2 py-0.5 text-xs text-primary">
                                {group.plugin}
                              </span>
                              <span>· {group.data.length} 个歌单</span>
                            </h3>
                            <div className="grid gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                              {group.data.map((sheet) => (
                                <button
                                  key={`${group.plugin}-${sheet.id}`}
                                  type="button"
                                  onClick={() => {
                                    // 后续可以接 onlinePlayer.playSheet(sheet) — 先 toast 占位
                                    show(`即将打开「${sheet.title}」—— 接口待对接`, 'ok');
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
                        ))}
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

function StatCard({
  icon,
  label,
  value,
  variant,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  variant?: 'ok' | 'warning';
}) {
  return (
    <div
      className={cn(
        'rounded-lg border p-4',
        variant === 'warning' && 'border-yellow-500/30 bg-yellow-500/5',
      )}
    >
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-2 text-2xl font-bold">{value}</div>
    </div>
  );
}

function LangBucket({
  lang,
  songs,
  onPlay,
  onNegative,
  onCollect,
  onExplain,
}: {
  lang: string;
  songs: RecommendSong[];
  onPlay: (song: RecommendSong) => void;
  onNegative: (song: RecommendSong) => void;
  onCollect: (song: RecommendSong) => void;
  onExplain: (song: RecommendSong) => void;
}) {
  const labels: Record<string, string> = {
    zh: '华语',
    en: '欧美',
    ja: '日语',
    ko: '韩语',
    other: '其他',
  };
  return (
    <div className="rounded-lg border p-4">
      <h3 className="mb-3 font-semibold">{labels[lang] || lang}</h3>
      {songs.length === 0 ? (
        <p className="text-sm text-muted-foreground">暂无</p>
      ) : (
        <ol className="space-y-2 text-sm">
          {songs.slice(0, 5).map((s, idx) => (
            <li
              key={`${s.id}-${idx}`}
              className="group flex items-center gap-2 rounded px-1 py-1 hover:bg-accent"
            >
              <span className="w-4 text-right text-muted-foreground">{idx + 1}</span>
              <button
                type="button"
                onClick={() => onPlay(s)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary opacity-0 transition-opacity group-hover:opacity-100"
                aria-label={`播放 ${s.title}`}
              >
                <Play className="h-3 w-3" />
              </button>
              <div className="flex-1 truncate">
                <div className="truncate font-medium">{s.title}</div>
                <div className="truncate text-xs text-muted-foreground">{s.artist}</div>
              </div>
              {s._isNewRelease === 'brand_new' && (
                <span className="rounded bg-green-500/10 px-1.5 py-0.5 text-xs text-green-600">
                  新
                </span>
              )}
              <button
                type="button"
                onClick={() => onExplain(s)}
                title="为什么推荐"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-primary group-hover:opacity-100"
                aria-label={`为什么推荐 ${s.title}`}
              >
                <HelpCircle className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onCollect(s)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100"
                aria-label={`收藏 ${s.title}`}
              >
                <Heart className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNegative(s)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100"
                aria-label={`不喜欢 ${s.title}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ol>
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
