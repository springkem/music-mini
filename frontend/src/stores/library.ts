import { create } from 'zustand';
import api from '@/lib/api';
import type { Song } from '@/types/song';
import type { ListResponse } from '@/types/api';

interface LibraryFilters {
  search: string;
  sort: 'created_at' | 'title' | 'artist' | 'album' | 'duration' | 'play_count' | 'id' | 'updated_at';
  order: 'asc' | 'desc';
  type: 'all' | Song['type'];
}

interface LibraryState {
  songs: Song[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  filters: LibraryFilters;

  fetchSongs: (reset?: boolean) => Promise<void>;
  fetchMore: () => Promise<void>;
  setSearch: (q: string) => void;
  setSort: (sort: LibraryFilters['sort']) => void;
  setType: (t: LibraryFilters['type']) => void;
  removeSong: (id: number) => void;
  reset: () => void;
}

const DEFAULT_LIMIT = 50;

export const useLibraryStore = create<LibraryState>((set, get) => ({
  songs: [],
  total: 0,
  limit: DEFAULT_LIMIT,
  offset: 0,
  hasMore: false,
  loading: false,
  error: null,
  filters: {
    search: '',
    sort: 'id',
    order: 'desc',
    type: 'all',
  },

  fetchSongs: async (reset = true) => {
    const { filters, limit, offset } = get();
    const requestOffset = reset ? 0 : offset;

    set({ loading: true, error: null });
    try {
      const data = await api
        .get('songs', {
          searchParams: {
            limit,
            offset: requestOffset,
            sort_by: filters.sort,
            order: filters.order,
            type: filters.type === 'all' ? undefined : filters.type,
          },
        })
        .json<ListResponse<Song>>();

      const received = (data.songs || []).length;
      const newOffset = (data.offset ?? requestOffset) + received;
      set({
        songs: data.songs || [],
        total: data.total,
        limit: data.limit,
        offset: newOffset,
        hasMore: newOffset < (data.total ?? 0),
        loading: false,
      });
    } catch (err: any) {
      set({
        loading: false,
        error: err.message || '获取歌曲列表失败',
      });
    }
  },

  fetchMore: async () => {
    const { filters, limit, offset, hasMore, loading, songs } = get();
    if (!hasMore || loading) return;

    set({ loading: true, error: null });
    try {
      const data = await api
        .get('songs', {
          searchParams: {
            limit,
            offset,
            sort_by: filters.sort,
            order: filters.order,
            type: filters.type === 'all' ? undefined : filters.type,
          },
        })
        .json<ListResponse<Song>>();

      const received = (data.songs || []).length;
      const newOffset = offset + received;
      set({
        songs: [...songs, ...(data.songs || [])],
        total: data.total,
        limit: data.limit,
        offset: newOffset,
        hasMore: newOffset < (data.total ?? 0),
        loading: false,
      });
    } catch (err: any) {
      set({
        loading: false,
        error: err.message || '获取更多歌曲失败',
      });
    }
  },

  setSearch: (q) => {
    set((s) => ({ filters: { ...s.filters, search: q } }));
  },

  setSort: (sort) => {
    set((s) => ({ filters: { ...s.filters, sort } }));
    get().fetchSongs(true);
  },

  setType: (t) => {
    set((s) => ({ filters: { ...s.filters, type: t } }));
    get().fetchSongs(true);
  },

  removeSong: (id) => {
    set((s) => ({ songs: s.songs.filter((song) => song.id !== id) }));
  },

  reset: () => {
    set({
      songs: [],
      total: 0,
      offset: 0,
      filters: {
        search: '',
        sort: 'id',
        order: 'desc',
        type: 'all',
      },
    });
  },
}));
