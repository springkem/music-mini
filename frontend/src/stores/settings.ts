import { create } from 'zustand';
import api from '@/lib/api';

interface UserPreferences {
  theme_mode: string;
  play_mode: string;
  playlist_view_mode: string;
  audio_quality: string;
  local_cache_max_size: number;
  volume: number;
}

interface MusicPath {
  path: string;
  exclude_dirs?: string[];
  exclude_paths?: string[];
  auto_create_exclude_dirs?: string[];
}

interface AutoScan {
  enabled: boolean;
  interval_seconds: number;
}

interface Equalizer {
  enabled: boolean;
  preset: string;
  bands: number[];
}

interface LogLevel {
  level: string;
}

interface SettingsState {
  musicPath: MusicPath | null;
  autoScan: AutoScan | null;
  logLevel: LogLevel | null;
  equalizer: Equalizer | null;
  userPreferences: UserPreferences | null;
  loading: boolean;
  saving: boolean;

  fetchAll: () => Promise<void>;
  saveMusicPath: (p: MusicPath) => Promise<void>;
  saveAutoScan: (a: AutoScan) => Promise<void>;
  saveLogLevel: (l: LogLevel) => Promise<void>;
  saveEqualizer: (e: Equalizer) => Promise<void>;
  saveUserPreferences: (p: UserPreferences) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  musicPath: null,
  autoScan: null,
  logLevel: null,
  equalizer: null,
  userPreferences: null,
  loading: false,
  saving: false,

  fetchAll: async () => {
    set({ loading: true });
    try {
      const [mp, as, ll, eq, up] = await Promise.all([
        api.get('settings/music-path').json<MusicPath>().catch(() => null),
        api.get('settings/auto-scan').json<AutoScan>().catch(() => null),
        api.get('settings/log-level').json<LogLevel>().catch(() => null),
        api.get('settings/equalizer').json<Equalizer>().catch(() => null),
        api.get('settings/user-preferences').json<UserPreferences>().catch(() => null),
      ]);
      set({
        musicPath: mp,
        autoScan: as,
        logLevel: ll,
        equalizer: eq,
        userPreferences: up,
        loading: false,
      });
    } catch (err) {
      set({ loading: false });
    }
  },

  saveMusicPath: async (p) => {
    set({ saving: true });
    try {
      const updated = await api.put('settings/music-path', { json: p }).json<MusicPath>();
      set({ musicPath: updated, saving: false });
    } catch (err) {
      set({ saving: false });
      throw err;
    }
  },

  saveAutoScan: async (a) => {
    set({ saving: true });
    try {
      const updated = await api.put('settings/auto-scan', { json: a }).json<AutoScan>();
      set({ autoScan: updated, saving: false });
    } catch (err) {
      set({ saving: false });
      throw err;
    }
  },

  saveLogLevel: async (l) => {
    set({ saving: true });
    try {
      const updated = await api.put('settings/log-level', { json: l }).json<LogLevel>();
      set({ logLevel: updated, saving: false });
    } catch (err) {
      set({ saving: false });
      throw err;
    }
  },

  saveEqualizer: async (e) => {
    set({ saving: true });
    try {
      const updated = await api.put('settings/equalizer', { json: e }).json<Equalizer>();
      set({ equalizer: updated, saving: false });
    } catch (err) {
      set({ saving: false });
      throw err;
    }
  },

  saveUserPreferences: async (p) => {
    set({ saving: true });
    try {
      const updated = await api.put('settings/user-preferences', { json: p }).json<UserPreferences>();
      set({ userPreferences: updated, saving: false });
    } catch (err) {
      set({ saving: false });
      throw err;
    }
  },
}));
