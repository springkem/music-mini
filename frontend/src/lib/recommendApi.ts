import ky from 'ky';
import { getAccessToken, getRefreshToken, setTokens, clearTokens } from './auth';
import type { DailyPick, GuessPick, TopListGroup, RecommendSong, SheetGroup } from '@/types/recommend';

// 推荐功能 endpoints 由 Music Pro JS plugin 提供。
// API path: /api/v1/jsplugin/recommend/xxx（单数 jsplugin，与后端路由一致）
const baseUrl = "/jsplugin/recommend";

/** 当所有 recommend endpoint 都返回 404 时抛出此错误，UI 层可识别并降级 */
export class RecommendServiceUnavailableError extends Error {
  constructor() {
    super('推荐服务不可用 (插件异常)');
    this.name = 'RecommendServiceUnavailableError';
  }
}

export interface DailyStreamResponse {
  stream_url: string;
  expires_at: number;  // unix seconds
  /** 2026-07-20 Step 5: backend handleGetDailyStream now also returns the
   *  lyric URL (netease only for now — other platforms return empty string).
   *  Frontend uses this to fetch the LRC for NowPlayingOnlinePage. */
  lyric_url?: string;
}

export interface MetricsResponse {
  date: string;
  play_through_rate: number;
  skip_rate: number;
  collect_count: number;
  negative_count: number;
  refresh_count: number;
  ab_groups: { A: number; B: number };
}

export interface HealthResponse {
  ok: boolean;
  issues: string[];
  ts: number;
}

const PREFIX = '/api/v1';

const api = ky.create({
  prefix: PREFIX,
  retry: { limit: 0 },
  hooks: {
    beforeRequest: [
      (state) => {
        const token = getAccessToken();
        if (token) {
          state.request.headers.set('Authorization', `Bearer ${token}`);
        }
      },
    ],
    afterResponse: [
      async (state) => {
        const response = state.response as Response | undefined;
        if (!response) return;

        // 401 → 尝试 refresh token
        if (response.status === 401) {
          const refresh = getRefreshToken();
          if (!refresh) {
            clearTokens();
            return;
          }
          try {
            const fresh = await ky
              .post(`${PREFIX}/auth/refresh`, {
                json: { refresh_token: refresh },
                retry: 0,
              })
              .json<{ access_token: string; refresh_token: string }>();
            setTokens(fresh.access_token, fresh.refresh_token);
            // retry original request with new token
            const headers = new Headers(state.request.headers);
            headers.set('Authorization', `Bearer ${fresh.access_token}`);
            const retryRequest = new Request(state.request, { headers });
            return ky(retryRequest);
          } catch {
            clearTokens();
            return;
          }
        }

        // 404 → 推荐服务不可用（仅对 toplists/toplist 路径生效，daily/guess 等尚未实现）
        if (response.status === 404) {
          const url = state.request.url;
          // toplists 系列已实现但返回空时也按 404 处理；其他 daily/guess/onboarding 等尚未实现，静默忽略
          if (url.includes('/toplist') || url.includes('/sheet') || url.endsWith('/toplists')) {
            throw new RecommendServiceUnavailableError();
          }
          // 未实现的 endpoints 静默返回 null，让上层处理
          console.warn('[recommend] endpoint not implemented:', url);
        }
      },
    ],
  },
});

// 包装：未实现 endpoint 返回 null（避免 throw）
const nullable = <T>(p: Promise<T>): Promise<T | null> => p.catch((e) => {
  if (e instanceof RecommendServiceUnavailableError) throw e;
  return null;
});

export const recommendApi = {
  getDaily: () => nullable(api.get(`${baseUrl}/daily`).json<DailyPick>()),
  getGuess: (uid: number) => nullable(api.get(`${baseUrl}/guess`, { searchParams: { uid } }).json<GuessPick>()),
  getHistory: (days = 7) => nullable(api.get(`${baseUrl}/daily/history`, { searchParams: { days } }).json()),
  getExplain: (songId: string) => nullable(api.get(`${baseUrl}/explain/${encodeURIComponent(songId)}`).json<{ reasons: string[] }>()),
  markNegative: (songKey: string) => nullable(api.post(`${baseUrl}/negative`, { json: { song_key: songKey } })),
  collect: (songId: string) => nullable(api.post(`${baseUrl}/collect`, { json: { song_id: songId } })),
  /** Fetch a (5-min) stream URL for an online recommended song.
   *  `platform` / `plugin` 是 backend resolver 嘅 hint，optional 但可加速
   *  fan-out。*/
  getDailyStream: (songId: string, opts?: { platform?: string; plugin?: string }) => {
    const searchParams: Record<string, string> = {};
    if (opts?.platform) searchParams.platform = opts.platform;
    if (opts?.plugin) searchParams.plugin = opts.plugin;
    return nullable(
      api
        .get(`${baseUrl}/daily/stream/${encodeURIComponent(songId)}`, {
          searchParams,
        })
        .json<DailyStreamResponse>(),
    );
  },
  getMetrics: () => nullable(api.get(`${baseUrl}/metrics`).json<MetricsResponse>()),
  getHealth: () => nullable(api.get(`${baseUrl}/health`).json<HealthResponse>()),
  completeOnboarding: (prefs: { langs: string[]; scenes: string[] }) =>
    api.post(`${baseUrl}/onboarding`, { json: prefs }).json<{ ok: boolean }>(),

  // ── 排行榜 ──

  /** 获取排行榜列表（来自网易云） */
  getTopLists: () => api.get(`${baseUrl}/toplists`).json<{ data: TopListGroup[] }>().then(r => r.data),

  /** 获取某排行榜的歌曲详情 (plugin entry + id)
   *  默认 enrich=1 触发 backend 注入 `url` + `_streamUrl` + `_streamExpiresAt`，
   *  让 frontend playSong cascade 三层兜底都能 work。 */
  getTopListDetail: (pluginEntry: string, id: string, page?: number) =>
    api.get(`${baseUrl}/toplist/${encodeURIComponent(pluginEntry)}/${encodeURIComponent(id)}`, {
      searchParams: { page: page || 1, enrich: 1 },
    }).json<{ isEnd: boolean; musicList: RecommendSong[] }>(),

  // ── 热门歌单 ──

  /** 获取热门歌单的标签列表（如：华语/欧美/日语/…） */
  getSheetTags: () =>
    api.get(`${baseUrl}/sheet-tags`).json<{ data: { plugin: string; data: { id: string; title: string; plugin: string }[] }[] }>(),

  /** 获取指定标签下的歌单列表 */
  getSheetsByTag: (tag: string) =>
    api.get(`${baseUrl}/sheets-by-tag`, { searchParams: { tag } }).json<{ data: SheetGroup[] }>(),

  /** 获取歌单详情（点击歌单后用）
   *  默认 enrich=1 让 backend 注入 `url` + `_streamUrl` + `_streamExpiresAt`，
   *  frontend playSong cascade 三层兜底都能命中 cache。
   *  返回结构同 toplist detail 一致：{isEnd, musicList} */
  getSheetDetail: (pluginEntry: string, id: string, page?: number) =>
    api.get(`${baseUrl}/sheet/${encodeURIComponent(pluginEntry)}/${encodeURIComponent(id)}`, {
      searchParams: { page: page || 1, enrich: 1 },
    }).json<{ isEnd: boolean; musicList: RecommendSong[] }>(),
};
