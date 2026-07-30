import ky, { type KyInstance, type BeforeRequestState, type AfterResponseState } from 'ky';
import {
  getAccessToken,
  getRefreshToken,
  setTokens,
  clearTokens,
} from './auth';

const PREFIX = '/api/v1';

export const api: KyInstance = ky.create({
  prefix: PREFIX,
  timeout: 30_000,
  retry: {
    limit: 1,
    methods: ['get'],
    statusCodes: [408, 429, 500, 502, 503, 504],
  },
  hooks: {
    beforeRequest: [
      (state: BeforeRequestState) => {
        const token = getAccessToken();
        if (token) {
          state.request.headers.set('Authorization', `Bearer ${token}`);
        }
      },
    ],
    afterResponse: [
      async (state: AfterResponseState) => {
        if (state.response.status !== 401) return;

        const refresh = getRefreshToken();
        if (!refresh) {
          clearTokens();
          redirectToLogin();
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

          // Rebuild original request with new token
          const headers = new Headers(state.request.headers);
          headers.set('Authorization', `Bearer ${fresh.access_token}`);
          const retryRequest = new Request(state.request, { headers });
          return ky(retryRequest);
        } catch {
          clearTokens();
          redirectToLogin();
        }
      },
    ],
  },
});

function redirectToLogin() {
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
}


// ===== JS 插件 API =====
export const DEFAULT_REGISTRY_URL =
  'https://raw.githubusercontent.com/songloft-org/songloft-plugin-registry/main/registry.json';

export interface RegistryPlugin {
  name: string;
  entry_path: string;
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  icon?: string;
  download_url?: string;
  installed?: boolean;
  installed_version?: string;
  has_update?: boolean;
}

export interface RegistryRefreshResponse {
  plugins: RegistryPlugin[];
}

export const jspluginsApi = {
  list: () => api.get('jsplugins').json<any>(),
  install: (url: string) => api.post('jsplugins/install-raw-js', { json: { url } }).json<any>(),
  installFromRegistry: (downloadUrl: string, opts?: { github_proxy?: string; token?: string }) =>
    api.post('jsplugins/registry/install', {
      json: {
        download_url: downloadUrl,
        github_proxy: opts?.github_proxy,
        token: opts?.token,
      },
    }).json<{ success: boolean; message: string; plugin?: any }>(),
  uninstall: (id: string) => api.delete(`jsplugins/${id}`).json<any>(),
  enable: (id: string) => api.post(`jsplugins/${id}/enable`).json<any>(),
  disable: (id: string) => api.post(`jsplugins/${id}/disable`).json<any>(),
  restart: (id: string) => api.post(`jsplugins/${id}/restart`).json<any>(),
  logs: (id: string) => api.get(`jsplugins/${id}/logs`).text(),

  /**
   * 加载/刷新插件仓库列表。
   * 实际接口：POST /jsplugins/registry/refresh
   *  - body: { registry_url?: string }  （不传则用官方默认仓库）
   *  - 返回: { plugins: RegistryPlugin[] }
   */
  refreshRegistry: (url?: string) =>
    api
      .post('jsplugins/registry/refresh', {
        json: { registry_url: url || DEFAULT_REGISTRY_URL },
      })
      .json<RegistryRefreshResponse>(),
};

// ===== 扫描 API =====
export const scanApi = {
  trigger: () => api.post('scan').json<any>(),
  progress: () => api.get('scan/progress').json<any>(),
  cancel: () => api.post('scan/cancel').json<any>(),
  directories: () => api.get('scan/directories').json<any>(),
};

export default api;

export interface BatchDeleteResponse {
  deleted: number;
}

// === Album / Artist API ===
// 后端冇专门嘅 album/artist endpoint，
// 通过 songs API + filter 聚合实现删除
export const albumsApi = {
  list: () => api.get('albums').json<Album[]>(),

  get: (name: string) =>
    api
      .get(`albums/${encodeURIComponent(name)}`)
      .json<{ album: Album; songs: Song[] }>(),

  rename: (oldName: string, newName: string) =>
    api
      .patch(`albums/${encodeURIComponent(oldName)}`, { json: { name: newName } })
      .json<{ success: boolean; name: string; affected_songs: number }>(),

  async deleteAlbum(artist: string, album: string): Promise<BatchDeleteResponse> {
    const all = await api
      .get('songs', { searchParams: { limit: 10000 } })
      .json<{ songs: { id: number; album: string; artist: string }[]; total: number }>();
    const matches = all.songs.filter(
      (s) => (s.album || '未知专辑') === album && (s.artist || '未知') === artist
    );
    if (matches.length === 0) return { deleted: 0 };
    const ids = matches.map((s) => s.id);
    return api
      .post('songs/batch-delete', { json: { ids } })
      .json<BatchDeleteResponse>();
  },
};

// === DAV Plugin API ===
export const davApi = {
  listSources: () => api.get("jsplugin/dav/lists").json<Array<{ id: string; name: string; url: string; username?: string; password?: string }>>(),
  addSource: (config: { name: string; url: string; username?: string; password?: string }) =>
    api.post("jsplugin/dav/lists", { json: config }).json<{ success: boolean }>(),
  deleteSource: (id: string) =>
    api.delete(`jsplugin/dav/lists/${encodeURIComponent(id)}`).json<{ success: boolean }>(),
  testConnection: (config: { name: string; url: string; username?: string; password?: string }) =>
    api.post("jsplugin/dav/test", { json: config }).json<{ success: boolean; error?: string }>(),
};

export const artistsApi = {
  /** 隐藏歌手（不删除歌曲，只从列表移除） */
  async deleteArtist(artist: string): Promise<BatchDeleteResponse> {
    const resp = await api
      .get('configs/hidden_artists')
      .json<{ value: string }>()
      .catch(() => ({ value: '[]' }));
    const hidden: string[] = JSON.parse(resp.value || '[]');
    if (hidden.includes(artist)) return { deleted: 0 };
    hidden.push(artist);
    await api.put('configs/hidden_artists', { json: { value: JSON.stringify(hidden) } });
    return { deleted: 1 };
  },

  /** 获取隐藏歌手列表 */
  async getHiddenArtists(): Promise<string[]> {
    const resp = await api
      .get('configs/hidden_artists')
      .json<{ value: string }>()
      .catch(() => ({ value: '[]' }));
    return JSON.parse(resp.value || '[]');
  },
};

// === Enrich API (Cover + Lyrics) ===
export const enrichApi = {
  batchEnrich: (songIds?: number[], onlyMissing = true) =>
    api.post("songs/enrich", {
      json: {
        song_ids: songIds,
        only_missing: onlyMissing,
      },
    }).json<{ task_id: string; total: number; message?: string }>(),

  singleEnrich: (songId: number) =>
    api.post(`songs/${songId}/enrich`).json<{ task_id: string; total: number; message?: string }>(),

  getTask: (taskId: string) =>
    api.get(`enrich/tasks/${taskId}`).json<any>(),

  cancelTask: (taskId: string) =>
    api.delete(`enrich/tasks/${taskId}`).json<{ cancelled?: boolean }>(),
};

// === Rename Artist ===
export const renameArtist = (oldName: string, newName: string) =>
  api.post("songs/rename-artist", {
    json: { old_name: oldName, new_name: newName },
  }).json<{ updated: number; old_name: string; new_name: string }>();

// === Artist Cover CRUD ===
export const artistCoversApi = {
  setPick: (artistName: string, songId: number) =>
    api
      .put(`artists/${encodeURIComponent(artistName)}/cover`, {
        json: { source: 'pick', song_id: songId },
      })
      .json<{ success: boolean; cover_url: string }>(),

  setUrl: (artistName: string, url: string) =>
    api
      .put(`artists/${encodeURIComponent(artistName)}/cover`, {
        json: { source: 'url', url },
      })
      .json<{ success: boolean; cover_url: string }>(),

  upload: (artistName: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api
      .put(`artists/${encodeURIComponent(artistName)}/cover`, {
        body: fd,
      })
      .json<{ success: boolean; cover_url: string }>();
  },

  delete: (artistName: string) =>
    api
      .delete(`artists/${encodeURIComponent(artistName)}/cover`)
      .json<{ success: boolean }>(),
};

// === Albums ===
import type { Album } from '@/types/album';
import type { Song } from '@/types/song';

// === Virtual Artists ===
import type { VirtualArtist } from '@/types/virtualArtist';

export const virtualArtistsApi = {
  list: () => api.get('virtual-artists').json<{ data: VirtualArtist[]; count: number }>(),
  create: (name: string) =>
    api.post('virtual-artists', { json: { name } }).json<VirtualArtist>(),
  remove: (id: number) =>
    api.delete(`virtual-artists/${id}`).json<{ success: boolean }>(),
};

// === Online (xiaomusic-online) ===
import type { OnlinePlatform, OnlineSong, OnlineTask, OnlinePlayResponse } from '@/types/online';

export const onlineApi = {
  listPlatforms: (): Promise<{ data: OnlinePlatform[] }> =>
    api.get('online/platforms').json(),

  search: (params: { keyword: string; plugin?: string; page?: number; limit?: number }) => {
    const sp = new URLSearchParams();
    sp.set('keyword', params.keyword);
    if (params.plugin) sp.set('plugin', params.plugin);
    if (params.page) sp.set('page', String(params.page));
    if (params.limit) sp.set('limit', String(params.limit));
    return api.get(`online/search?${sp.toString()}`).json<{
      data: OnlineSong[];
      total: number;
      page: number;
      limit: number;
    }>();
  },

  play: (item: OnlineSong): Promise<OnlinePlayResponse> =>
    api.post('online/play', { json: { item } }).json(),

  download: (item: OnlineSong): Promise<{ task_id: string }> =>
    api.post('online/download', { json: { item } }).json(),

  getTask: (id: string): Promise<OnlineTask> =>
    api.get(`online/tasks/${id}`).json(),

  getTasks: (): Promise<{ data: OnlineTask[] }> =>
    api.get('online/tasks').json(),

  cancelTask: (id: string): Promise<{ success: boolean }> =>
    api.delete(`online/tasks/${id}`).json(),
};

// ===== 用户管理 API =====
export interface UserResponse {
  id: number;
  username: string;
  display_name: string;
  role: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  last_login_at?: string | null;
}

export interface UserListResponse {
  users: UserResponse[];
}

export interface CreateUserBody {
  username: string;
  password: string;
  display_name?: string;
  role?: string;
}

export interface UpdateUserBody {
  display_name?: string;
  role?: string;
  is_active?: boolean;
}

export const adminApi = {
  listUsers: (): Promise<UserListResponse> =>
    api.get('admin/users').json<UserListResponse>(),

  createUser: (body: CreateUserBody): Promise<UserResponse> =>
    api.post('admin/users', { json: body }).json<UserResponse>(),

  updateUser: (id: number, body: UpdateUserBody): Promise<UserResponse> =>
    api.put(`admin/users/${id}`, { json: body }).json<UserResponse>(),

  deleteUser: (id: number): Promise<{ message: string }> =>
    api.delete(`admin/users/${id}`).json<{ message: string }>(),

  resetPassword: (id: number, body: { password: string }): Promise<{ message: string }> =>
    api.put(`admin/users/${id}/reset-password`, { json: body }).json<{ message: string }>(),

  getMe: (): Promise<UserResponse> =>
    api.get('auth/me').json<UserResponse>(),
};

// ===== 外部下载 API (xiaomusic yt-dlp) =====
// 对应后端 /api/v1/online/external-download/*
import type { DownloadTask } from '@/types/externalDownload';

export const externalDownloadApi = {
  /** 提交歌单下载 */
  downloadPlaylist: (body: { url: string; dirname: string }) =>
    api.post('online/external-download/playlist', { json: body }).json<{
      task_id: string; task_type: string; name: string; url: string;
      status: string; progress: number; total: number; completed: number;
    }>(),

  /** 提交单曲下载 */
  downloadSingle: (body: { url: string; name: string; dirname?: string; playlist_name?: string }) =>
    api.post('online/external-download/single', { json: body }).json<{
      task_id: string; task_type: string; name: string; url: string;
      status: string; progress: number; total: number; completed: number;
    }>(),

  /** 查询进度 (task_id 可选，不传则返回全部) */
  getProgress: (taskId?: string) =>
    api.get('online/external-download/progress', { searchParams: taskId ? { task_id: taskId } : {} }).json<{
      data: DownloadTask[]; total: number;
    }>(),

  /** 暂停 */
  pause: (taskId: string) =>
    api.post('online/external-download/pause', { json: { task_id: taskId } }).json<{ success: boolean }>(),

  /** 恢复 */
  resume: (taskId: string) =>
    api.post('online/external-download/resume', { json: { task_id: taskId } }).json<{ success: boolean }>(),

  /** 停止 */
  stop: (taskId: string) =>
    api.post('online/external-download/stop', { json: { task_id: taskId } }).json<{ success: boolean }>(),

  /** 重试 */
  restart: (taskId: string) =>
    api.post('online/external-download/restart', { json: { task_id: taskId } }).json<{ success: boolean }>(),

  /** 删除 */
  delete: (taskId: string) =>
    api.post('online/external-download/delete', { json: { task_id: taskId } }).json<{ success: boolean }>(),

  /** 清理已完成 */
  clearCompleted: () =>
    api.post('online/external-download/clear-completed').json<{ success: boolean }>(),
};
