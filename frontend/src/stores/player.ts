import { create } from 'zustand';
import { Howl } from 'howler';
import api from '@/lib/api';
import { onlineApi } from '@/lib/api';
import { getAccessToken } from '@/lib/auth';
import type { OnlineSong } from '@/types/online';

export type LoopMode = 'none' | 'one' | 'all';
export type PlayMode = 'order' | 'random' | 'repeat_one';

interface LocalSongFields {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover_url?: string;
  lyric_url?: string;
}

export interface LocalSong extends LocalSongFields {
  kind: 'local';
}

export interface OnlineSongSource extends OnlineSong {
  kind: 'online';
  streamUrl: string;
  expiresAt: number;  // unix seconds
}

export type PlayableSource = LocalSong | OnlineSongSource;

/**
 * OnlineTrack — lightweight queue entry for "Play All" multi-song online playback.
 * Holds the resolved streamUrl (already fetched) so queue playback doesn't need
 * to re-resolve URLs mid-playlist. Optional lyricUrl for NowPlaying lyrics.
 *
 * 2026-07-20: added to support "Play All" on Recommend page toplists/sheets/etc.
 */
export interface OnlineTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  artwork: string;
  platform: string;
  streamUrl: string;
  expiresAt: number;  // unix seconds
  lyricUrl?: string;
}

interface PlayerState {
  current: PlayableSource | null;
  queue: LocalSong[];  // local queue only — online plays are one-shot
  /** Online queue for "Play All" multi-song playback. Empty when not active. */
  onlineQueue: OnlineTrack[];
  /** Index into onlineQueue for the currently playing track. -1 when not active. */
  onlineIndex: number;
  isPlaying: boolean;
  volume: number;
  loop: LoopMode;
  shuffle: boolean;
  progress: number;       // seconds
  duration: number;       // seconds
  loaded: boolean;
  loading: boolean;

  play: (song: LocalSong, queue?: LocalSong[]) => void;
  playList: (queue: LocalSong[], startIndex?: number) => void;
  playOnline: (item: OnlineSongSource) => void;
  /**
   * 2026-07-20: Play a list of online tracks sequentially. Each track already
   * has its streamUrl resolved (caller fetched them). Auto-advances on `onend`.
   */
  playOnlineList: (tracks: OnlineTrack[], startIndex?: number) => void;
  refreshOnlineStream: () => Promise<void>;
  pause: () => void;
  resume: () => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (sec: number) => void;
  setVolume: (v: number) => void;
  cycleLoop: () => void;
  toggleShuffle: () => void;
  markPlayed: () => Promise<void>;
  cleanup: () => void;
}

let howl: Howl | null = null;
let rafId: number | null = null;

function streamUrl(songId: number): string {
  // Howler uses HTML5 Audio element which does NOT go through ky interceptor.
  // Pass access_token as query param so backend auth middleware can authenticate the stream.
  const token = getAccessToken();
  if (token) {
    return `/api/v1/songs/${songId}/play?access_token=${encodeURIComponent(token)}`;
  }
  return `/api/v1/songs/${songId}/play`;
}

/**
 * Compute the audio src for the current PlayableSource.
 * - Local songs: backend /api/v1/songs/{id}/play?access_token=...
 * - Online songs: streamUrl from xiaomusic-online + access_token query param
 */
function srcForSource(src: PlayableSource): string {
  const token = getAccessToken();
  const tokenQ = token ? `access_token=${encodeURIComponent(token)}` : '';
  if (src.kind === 'local') {
    return tokenQ
      ? `/api/v1/songs/${src.id}/play?${tokenQ}`
      : `/api/v1/songs/${src.id}/play`;
  }
  // online
  const sep = src.streamUrl.includes('?') ? '&' : '?';
  return tokenQ ? `${src.streamUrl}${sep}${tokenQ}` : src.streamUrl;
}

function startProgressLoop(set: (p: Partial<PlayerState>) => void, get: () => PlayerState) {
  stopProgressLoop();
  let lastPos = -1;
  let lastDur = -1;
  const tick = () => {
    if (!howl) return;
    const pos = howl.seek() as number;
    const dur = howl.duration() || get().duration || 0;
    // Only setState when value actually changed — avoids spamming React with
    // identical updates that still trigger re-render in subscribers.
    const patch: Partial<PlayerState> = {};
    if (pos !== lastPos) {
      patch.progress = pos;
      lastPos = pos;
    }
    if (dur !== lastDur && dur > 0) {
      patch.duration = dur;
      lastDur = dur;
    }
    if (Object.keys(patch).length > 0) {
      set(patch);
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

function stopProgressLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

/**
 * Create a Howl instance and wire callbacks. Used by both local `play` and
 * `playOnline` to avoid duplicating onload/onplay/onend logic.
 */
function buildHowl(
  url: string,
  volume: number,
  set: (p: Partial<PlayerState>) => void,
  get: () => PlayerState,
) {
  return new Howl({
    src: [url],
    html5: true,
    volume,
    format: ['mp3', 'm4a', 'ogg', 'wav', 'flac', 'aac'],
    onload: () => {
      const dur = howl?.duration() || get().duration || 0;
      set({ loaded: true, loading: false, duration: dur });
      startProgressLoop(set, get);
    },
    onplay: () => {
      set({ isPlaying: true });
      startProgressLoop(set, get);
    },
    onpause: () => set({ isPlaying: false }),
    onend: () => {
      const { loop, next, current, onlineQueue } = get();
      // 2026-07-20: online queue playback — advance to next track in queue
      // when in "Play All" mode (onlineQueue non-empty). Preserve old
      // one-shot behavior when playing a single online song (onlineQueue empty).
      if (current?.kind === 'online' && onlineQueue.length > 0) {
        if (loop === 'one' && howl) {
          howl.seek(0);
          howl.play();
        } else {
          next();
        }
        return;
      }
      if (current?.kind === 'online') {
        // Single online song (no queue) — original one-shot behavior.
        set({ isPlaying: false });
        return;
      }
      if (loop === 'one' && howl) {
        howl.seek(0);
        howl.play();
      } else {
        next();
      }
    },
    onloaderror: (_id, err) => {
      console.error('Howl loaderror', err);
      set({ loading: false, loaded: false, isPlaying: false });
    },
    onplayerror: (_id, err) => {
      console.error('Howl playerror', err);
      set({ isPlaying: false });
    },
  });
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  current: null,
  queue: [],
  onlineQueue: [],
  onlineIndex: -1,
  isPlaying: false,
  volume: 0.8,
  loop: 'all',
  shuffle: false,
  progress: 0,
  duration: 0,
  loaded: false,
  loading: false,

  play: (song, queue) => {
    if (howl) {
      howl.unload();
      howl = null;
    }

    const localSong: LocalSong = { ...song, kind: 'local' };
    set({
      current: localSong,
      queue: queue && queue.length ? queue.map(s => ({ ...s, kind: 'local' as const })) : [localSong],
      isPlaying: false,
      loading: true,
      loaded: false,
      progress: 0,
      duration: song.duration || 0,
    });

    const url = streamUrl(song.id);

    howl = buildHowl(url, get().volume, set, get);
    howl.play();
  },

  playList: (queue, startIndex = 0) => {
    if (queue.length === 0) return;
    const idx = Math.max(0, Math.min(startIndex, queue.length - 1));
    get().play(queue[idx], queue);
  },

  /**
   * 2026-07-20: Convert an OnlineSongSource into an OnlineTrack.
   * Preserves all stream metadata. Keeps the existing `playOnline(item)`
   * signature intact by routing through playOnlineList with a 1-track queue.
   */
  playOnline: (item) => {
    const track: OnlineTrack = {
      // 2026-07-29 Step 8: 优先用 item.id（平台 song id）作 queue id；
      // 否则 fallback 到 platform:title（仅展示用，不能进 lyric proxy）。
      id: (item as { id?: string }).id || (typeof item.platform === 'string' ? `${item.platform}:${item.title}` : `online:${Date.now()}`),
      title: item.title,
      artist: item.artist,
      album: item.album || '',
      duration: item.duration || 0,
      artwork: item.artwork || '',
      platform: item.platform || 'unknown',
      streamUrl: item.streamUrl,
      expiresAt: item.expiresAt,
      // 2026-07-20 Step 7: forward lyricUrl from caller so the
      // NowPlayingOnline page can fetch LRC for this track.
      lyricUrl: item.lyricUrl,
    };
    get().playOnlineList([track], 0);
  },

  /**
   * 2026-07-20: Play a list of online tracks sequentially.
   * Each track's streamUrl must already be resolved (caller responsibility).
   * Auto-advances on `onend`. Respects loop + shuffle.
   */
  playOnlineList: (tracks, startIndex = 0) => {
    if (tracks.length === 0) return;
    const idx = Math.max(0, Math.min(startIndex, tracks.length - 1));
    const track = tracks[idx];

    if (howl) {
      howl.unload();
      howl = null;
    }

    const onlineItem: OnlineSongSource = {
      kind: 'online',
      // 2026-07-29 Step 8: 带上 track.id，畀 NowPlayingOnline fallback 用。
      id: track.id,
      platform: track.platform,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      quality: 'standard',
      artwork: track.artwork,
      source: {},
      streamUrl: track.streamUrl,
      expiresAt: track.expiresAt,
      // 2026-07-20 Step 7: forward lyricUrl from queue track to current,
      // so NowPlayingOnlinePage can read onlineSong.lyricUrl.
      lyricUrl: track.lyricUrl,
    };

    set({
      current: onlineItem,
      // Clear local queue — online playback uses onlineQueue
      queue: [],
      onlineQueue: tracks,
      onlineIndex: idx,
      isPlaying: false,
      loading: true,
      loaded: false,
      progress: 0,
      duration: track.duration || 0,
    });

    const url = srcForSource(onlineItem);
    howl = buildHowl(url, get().volume, set, get);
    howl.play();
  },

  refreshOnlineStream: async () => {
    const c = get().current;
    if (!c || c.kind !== 'online') return;
    // Refresh when within 60s of expiry
    if (Date.now() / 1000 > c.expiresAt - 60) {
      try {
        const { streamUrl, expiresAt } = await onlineApi.play(c);
        const updated: OnlineSongSource = { ...c, streamUrl, expiresAt };
        set({ current: updated });
        // If howl is loaded, swap the source by reloading with the new URL.
        if (howl) {
          const pos = (howl.seek() as number) || 0;
          const wasPlaying = get().isPlaying;
          howl.unload();
          howl = buildHowl(srcForSource(updated), get().volume, set, get);
          // Preserve position — best effort (howler may not seek before load)
          howl.once('load', () => {
            try { howl?.seek(pos); } catch { /* ignore */ }
            if (wasPlaying) howl?.play();
          });
        }
      } catch (err) {
        console.warn('refreshOnlineStream failed', err);
      }
    }
  },

  pause: () => {
    howl?.pause();
    set({ isPlaying: false });
  },

  resume: () => {
    howl?.play();
    set({ isPlaying: true });
  },

  toggle: () => {
    if (get().isPlaying) get().pause();
    else get().resume();
  },

  next: () => {
    const { queue, current, shuffle, onlineQueue, onlineIndex } = get();
    if (!current) return;
    // 2026-07-20: online queue advance (Play All)
    if (current.kind === 'online' && onlineQueue.length > 0) {
      if (onlineQueue.length === 1) {
        if (howl) {
          howl.seek(0);
          howl.play();
        }
        return;
      }
      let nextIdx: number;
      if (shuffle) {
        do {
          nextIdx = Math.floor(Math.random() * onlineQueue.length);
        } while (nextIdx === onlineIndex && onlineQueue.length > 1);
      } else {
        nextIdx = (onlineIndex + 1) % onlineQueue.length;
      }
      get().playOnlineList(onlineQueue, nextIdx);
      return;
    }
    // Single online (no queue) — original behavior: no-op
    if (current.kind === 'online') return;
    if (queue.length === 0) return;
    if (queue.length === 1) {
      // Single song — replay
      if (howl) {
        howl.seek(0);
        howl.play();
      }
      return;
    }
    let idx = queue.findIndex((s) => s.id === current.id);
    if (idx === -1) idx = 0;
    let nextIdx: number;
    if (shuffle) {
      do {
        nextIdx = Math.floor(Math.random() * queue.length);
      } while (nextIdx === idx && queue.length > 1);
    } else {
      nextIdx = (idx + 1) % queue.length;
    }
    get().play(queue[nextIdx], queue);
  },

  prev: () => {
    const { queue, current, onlineQueue, onlineIndex } = get();
    if (!current) return;
    // 2026-07-20: online queue prev (Play All)
    if (current.kind === 'online' && onlineQueue.length > 0) {
      if (onlineQueue.length === 1) {
        if (howl) {
          howl.seek(0);
          howl.play();
        }
        return;
      }
      const prevIdx = (onlineIndex - 1 + onlineQueue.length) % onlineQueue.length;
      get().playOnlineList(onlineQueue, prevIdx);
      return;
    }
    if (current.kind === 'online') return;
    if (queue.length === 0) return;
    let idx = queue.findIndex((s) => s.id === current.id);
    if (idx === -1) idx = 0;
    const prevIdx = (idx - 1 + queue.length) % queue.length;
    get().play(queue[prevIdx], queue);
  },

  seek: (sec) => {
    if (howl && howl.duration()) {
      howl.seek(sec);
      set({ progress: sec });
    }
  },

  setVolume: (v) => {
    const vol = Math.max(0, Math.min(1, v));
    if (howl) howl.volume(vol);
    set({ volume: vol });
  },

  cycleLoop: () => {
    const order: LoopMode[] = ['all', 'one', 'none'];
    const next = order[(order.indexOf(get().loop) + 1) % order.length];
    set({ loop: next });
  },

  toggleShuffle: () => set({ shuffle: !get().shuffle }),

  markPlayed: async () => {
    const cur = get().current;
    if (!cur || cur.kind !== 'online') {
      // Only mark local songs (which have an id) as played
      if (!cur) return;
      try {
        await api.post(`songs/${cur.id}/played`);
      } catch (err) {
        console.warn('markPlayed failed', err);
      }
    }
    // Online songs have no backend id yet — skip markPlayed
  },

  cleanup: () => {
    stopProgressLoop();
    if (howl) {
      howl.unload();
      howl = null;
    }
  },
}));

// Persist volume
const savedVol = parseFloat(localStorage.getItem('volume') || '0.8');
if (!isNaN(savedVol)) {
  usePlayerStore.setState({ volume: savedVol });
}
usePlayerStore.subscribe((s) => {
  localStorage.setItem('volume', String(s.volume));
});
