import { create } from 'zustand';
import api from '@/lib/api';
import type { Playlist } from '@/types/playlist';

interface PlaylistsState {
  playlists: Playlist[];
  loading: boolean;
  error: string | null;
  fetchPlaylists: () => Promise<void>;
  createPlaylist: (name: string, description?: string) => Promise<Playlist | null>;
  deletePlaylist: (id: number) => Promise<void>;
  updatePlaylist: (id: number, patch: Partial<Pick<Playlist, 'name' | 'description' | 'cover_url'>>) => Promise<void>;
}

export const usePlaylistsStore = create<PlaylistsState>((set) => ({
  playlists: [],
  loading: false,
  error: null,

  fetchPlaylists: async () => {
    set({ loading: true, error: null });
    try {
      const data = await api.get('playlists', { searchParams: { limit: 100, offset: 0 } }).json<{
        playlists: Playlist[];
        total: number;
      }>();
      set({ playlists: data.playlists || [], loading: false });
    } catch (err: any) {
      set({ loading: false, error: err.message || '获取歌单失败' });
    }
  },

  createPlaylist: async (name, description = '') => {
    try {
      const created = await api
        .post('playlists', {
          json: { name, description, type: 'normal' },
        })
        .json<Playlist>();
      set((s) => ({ playlists: [...s.playlists, created] }));
      return created;
    } catch (err) {
      console.error('createPlaylist failed', err);
      return null;
    }
  },

  deletePlaylist: async (id) => {
    try {
      await api.delete(`playlists/${id}`);
      set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) }));
    } catch (err) {
      console.error('deletePlaylist failed', err);
    }
  },

  updatePlaylist: async (id, patch) => {
    try {
      const updated = await api.put(`playlists/${id}`, { json: patch }).json<Playlist>();
      set((s) => ({
        playlists: s.playlists.map((p) => (p.id === id ? updated : p)),
      }));
    } catch (err) {
      console.error('updatePlaylist failed', err);
    }
  },
}));
