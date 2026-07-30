import { useEffect, useState, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePlayerStore } from '@/stores/player';
import { X, Play, Pause, SkipBack, SkipForward, Volume2, Repeat, Shuffle, Music2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { coverUrl as buildCoverUrl } from '@/lib/cover';
import { getAccessToken } from '@/lib/auth';
import type { OnlineSongSource } from '@/stores/player';

type LyricStatus = 'idle' | 'loading' | 'ok' | 'empty' | 'missing' | 'error';

interface LyricLine {
  time: number;  // seconds
  text: string;
}

function parseLRC(lrc: string): LyricLine[] {
  if (!lrc) return [];
  const lines: LyricLine[] = [];
  const regex = /\[(\d+):(\d+)(?:\.(\d+))?\](.*)/g;
  let m;
  while ((m = regex.exec(lrc)) !== null) {
    const min = parseInt(m[1]);
    const sec = parseInt(m[2]);
    const ms = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3)) : 0;
    const text = m[4].trim();
    if (text) {
      lines.push({ time: min * 60 + sec + ms / 1000, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function CoverImg({ src, title }: { src?: string; title: string }) {
  const [err, setErr] = useState(false);
  if (!src || err) {
    return (
      <div className="flex h-full w-full items-center justify-center gradient-brand">
        <Music2 className="h-1/2 w-1/2 text-white/80" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={title}
      className="h-full w-full object-cover"
      onError={() => setErr(true)}
    />
  );
}

/**
 * 2026-07-20 Step 3: Full-screen NowPlaying page for ONLINE songs.
 *
 * Mirrors NowPlayingPage layout (large cover + control + lyric panel) but
 * reads from `current` (PlayableSource) and only renders content when
 * current.kind === 'online'. Shows queue position when playing from a
 * "Play All" online queue.
 *
 * Lyric fetch uses current.lyricUrl (OnlineSong.lyricUrl, populated by
 * Step 5 backend). Falls back to "暂无歌词" when the field is absent —
 * expected during Step 3 / Step 4 testing before Step 5 lands.
 *
 * Local song playback is still handled by NowPlayingPage at /now-playing.
 */
export function NowPlayingOnlinePage() {
  const navigate = useNavigate();
  const {
    current,
    onlineQueue,
    onlineIndex,
    isPlaying,
    progress,
    duration,
    volume,
    loop,
    shuffle,
    loading,
    toggle,
    next,
    prev,
    seek,
    setVolume,
    cycleLoop,
    toggleShuffle,
  } = usePlayerStore();

  const onlineSong: OnlineSongSource | null =
    current?.kind === 'online' ? (current as OnlineSongSource) : null;

  // Queue position string: "3 / 12" — only shown when in a queue.
  const queuePosition = useMemo(() => {
    if (!onlineSong || onlineQueue.length === 0) return '';
    return `${onlineIndex + 1} / ${onlineQueue.length}`;
  }, [onlineSong, onlineQueue.length, onlineIndex]);

  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [lyricStatus, setLyricStatus] = useState<LyricStatus>('idle');
  const lyricsContainerRef = useRef<HTMLDivElement>(null);

  // Reset lyric state when track changes (by id+platform — both are needed
  // because two distinct platforms could share a numeric/string id).
  useEffect(() => {
    if (!onlineSong) {
      setLyricStatus('idle');
      setLyrics([]);
      return;
    }
    setLyricStatus('loading');
    setLyrics([]);
  }, [onlineSong?.title, onlineSong?.platform]);

  // Fetch lyric when current online song changes.
  useEffect(() => {
    if (!onlineSong) return;
    let lyricUrl = onlineSong.lyricUrl;
    // 2026-07-29 Step 8: 没有 plugin 预设嘅 lyricUrl 时自动 fallback 到
    // backend /api/v1/lyric/proxy，用 platform + id 去各平台搜索歌词。
    // 平台名兼容：kw→kuwo / kg→kugou / tencent→qq。
    if (!lyricUrl) {
      const platform = onlineSong.platform || 'netease';
      // id 来源优先级：onlineSong.id（若已扩展）→ source.id / source.song_id / source.rid / source.hash
      const srcObj = (onlineSong.source || {}) as Record<string, unknown>;
      const rawId =
        (typeof (onlineSong as { id?: unknown }).id === 'string' && String((onlineSong as { id?: unknown }).id)) ||
        (typeof srcObj.id === 'string' && srcObj.id) ||
        (typeof srcObj.song_id === 'string' && srcObj.song_id) ||
        (typeof srcObj.rid === 'string' && srcObj.rid) ||
        (typeof srcObj.hash === 'string' && srcObj.hash) ||
        '';
      if (rawId) {
        const platformAlias =
          platform === 'kw' ? 'kuwo'
          : platform === 'kg' ? 'kugou'
          : platform === 'tencent' ? 'qq'
          : platform;
        lyricUrl = `/api/v1/lyric/proxy?platform=${encodeURIComponent(platformAlias)}&id=${encodeURIComponent(rawId)}`;
      }
    }
    if (!lyricUrl) {
      // No lyric URL and no id for fallback — gracefully degrade.
      setLyrics([]);
      setLyricStatus('missing');
      return;
    }
    let cancelled = false;
    const fetchLyrics = async () => {
      try {
        const resp = await fetch(lyricUrl, {
          headers: {
            // 2026-07-20: include bearer so plugin-side auth (if any) works.
            // Most lyric endpoints are public — auth is harmless either way.
            Authorization: `Bearer ${getAccessToken()}`,
          },
        });
        if (cancelled) return;
        if (resp.status === 404) {
          setLyrics([]);
          setLyricStatus('missing');
          return;
        }
        if (!resp.ok) {
          setLyrics([]);
          setLyricStatus('error');
          return;
        }
        const data = await resp.text();
        // Some lyric APIs return JSON: extract .lyric if so; otherwise raw LRC.
        let lrcText = data;
        try {
          const parsed = JSON.parse(data);
          if (parsed && typeof parsed === 'object') {
            // 1) netease shape: { lrc: { lyric: "..." }, tlyric?: { lyric: "..." } }
            if (parsed.lrc && typeof parsed.lrc === 'object' && typeof parsed.lrc.lyric === 'string') {
              lrcText = parsed.lrc.lyric;
            }
            // 2) qq / direct shape: { lyric: "..." }
            else if (typeof parsed.lyric === 'string') {
              lrcText = parsed.lyric;
            }
          }
        } catch {
          // not JSON — treat as raw LRC
        }
        const parsed = parseLRC(lrcText);
        setLyrics(parsed);
        setLyricStatus(parsed.length > 0 ? 'ok' : 'empty');
      } catch (e) {
        if (!cancelled) {
          console.error('Online lyric fetch failed', e);
          setLyrics([]);
          setLyricStatus('error');
        }
      }
    };
    fetchLyrics();
    return () => { cancelled = true; };
  }, [onlineSong?.title, onlineSong?.platform, onlineSong?.lyricUrl]);

  // Active lyric index — same algorithm as NowPlayingPage
  const activeLyricIdx = useMemo(() => {
    if (lyrics.length === 0) return -1;
    for (let i = lyrics.length - 1; i >= 0; i--) {
      if (lyrics[i].time <= progress) return i;
    }
    return -1;
  }, [progress, lyrics]);

  // Auto-scroll to active line
  useEffect(() => {
    if (activeLyricIdx < 0 || !lyricsContainerRef.current || lyrics.length === 0) return;
    const lineEl = lyricsContainerRef.current.children[activeLyricIdx] as HTMLElement;
    if (lineEl) {
      lineEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLyricIdx, lyrics.length]);

  const progressPct = useMemo(() => {
    if (!duration || duration <= 0) return 0;
    return Math.min(100, (progress / duration) * 100);
  }, [progress, duration]);

  const onSeekBar = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, x / rect.width));
    seek(ratio * (duration || 0));
  };

  // Empty state — same UX as NowPlayingPage so behaviour is predictable
  // if the user navigates here with nothing playing.
  if (!onlineSong) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-gradient-to-br from-purple-900 to-black">
        <div className="text-center">
          <Music2 className="mx-auto mb-4 h-16 w-16 text-gray-400" />
          <p className="text-white text-xl mb-4">暂无播放歌曲</p>
          <Button onClick={() => navigate('/')}>返回歌曲库</Button>
        </div>
      </div>
    );
  }

  const coverSrc = onlineSong.artwork ? buildCoverUrl(onlineSong.artwork) : '';

  // Online playback uses prev/next against the online queue; locally we
  // treat "no online queue" as the old single-song behaviour (button is
  // a no-op via the store's existing guards).
  const hasQueue = onlineQueue.length > 1;

  return (
    <div className="fixed inset-0 z-50 bg-gradient-to-br from-purple-900 via-black to-blue-900 overflow-hidden">
      {/* Blurred background cover */}
      {coverSrc && (
        <div
          className="absolute inset-0 opacity-20 blur-3xl"
          style={{ backgroundImage: `url(${coverSrc})`, backgroundSize: 'cover', backgroundPosition: 'center' }}
        />
      )}

      {/* Close button */}
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-4 right-4 text-white hover:bg-white/10 z-10"
        onClick={() => navigate(-1)}
      >
        <X className="w-6 h-6" />
      </Button>

      <div className="relative h-full flex">
        {/* Left: large cover + song info + controls */}
        <div className="flex-1 flex flex-col items-center justify-center p-8">
          <div className="relative w-96 h-96 rounded-2xl overflow-hidden shadow-2xl mb-8">
            <CoverImg src={coverSrc} title={onlineSong.title} />
            {loading && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-white border-t-transparent" />
              </div>
            )}
          </div>

          <div className="text-center mb-8 max-w-md">
            <h1 className="text-3xl font-bold text-white mb-2 truncate">{onlineSong.title}</h1>
            <p className="text-lg text-gray-300 mb-1">{onlineSong.artist || '未知歌手'}</p>
            <p className="text-sm text-gray-400">
              {onlineSong.album || ''}
              {queuePosition && (
                <span className="ml-2 inline-block rounded-full bg-white/10 px-2 py-0.5 text-xs">
                  {queuePosition}
                </span>
              )}
            </p>
            {onlineSong.platform && (
              <p className="mt-1 text-xs text-gray-500">
                来源: {onlineSong.platform}
              </p>
            )}
          </div>

          {/* Progress bar */}
          <div className="w-full max-w-md space-y-2">
            <div
              className="group relative h-1.5 w-full cursor-pointer rounded-full bg-white/20"
              onClick={onSeekBar}
            >
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-white"
                style={{ width: `${progressPct}%` }}
              />
              <div
                className="absolute top-1/2 -translate-y-1/2 h-3 w-3 rounded-full bg-white opacity-0 group-hover:opacity-100 transition-opacity"
                style={{ left: `calc(${progressPct}% - 6px)` }}
              />
            </div>
            <div className="flex justify-between text-xs text-gray-400">
              <span>{formatTime(progress)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          {/* Control buttons */}
          <div className="flex items-center gap-4 mt-6">
            <Button
              variant="ghost"
              size="icon"
              className={`text-white ${shuffle && hasQueue ? 'text-green-400' : ''}`}
              onClick={toggleShuffle}
              // Shuffle is only meaningful when there's actually a queue.
              // Single online song: keep enabled (no-op) to avoid confusion.
            >
              <Shuffle className="w-5 h-5" />
            </Button>
            <Button variant="ghost" size="icon" className="text-white" onClick={prev}>
              <SkipBack className="w-6 h-6" />
            </Button>
            <Button
              size="icon"
              className="w-14 h-14 rounded-full bg-white text-black hover:bg-gray-200"
              onClick={toggle}
            >
              {isPlaying ? <Pause className="w-7 h-7" /> : <Play className="w-7 h-7" />}
            </Button>
            <Button variant="ghost" size="icon" className="text-white" onClick={next}>
              <SkipForward className="w-6 h-6" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className={`text-white ${loop !== 'none' ? 'text-green-400' : ''}`}
              onClick={cycleLoop}
            >
              <Repeat className="w-5 h-5" />
            </Button>
          </div>

          {/* Volume */}
          <div className="flex items-center gap-2 mt-6 w-full max-w-xs">
            <Volume2 className="w-4 h-4 text-gray-400" />
            <div
              className="group relative h-1 w-full cursor-pointer rounded-full bg-white/20"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const ratio = Math.max(0, Math.min(1, x / rect.width));
                setVolume(ratio);
              }}
            >
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-white"
                style={{ width: `${volume * 100}%` }}
              />
            </div>
          </div>
        </div>

        {/* Right: lyrics panel */}
        <div className="w-96 bg-black/30 backdrop-blur-sm overflow-hidden flex flex-col">
          <h2 className="text-lg font-semibold text-white p-4 border-b border-white/10">歌词</h2>
          {lyrics.length > 0 ? (
            <div ref={lyricsContainerRef} className="flex-1 overflow-y-auto p-4 space-y-3">
              {lyrics.map((line, i) => {
                const isActive = i === activeLyricIdx;
                const isPast = i < activeLyricIdx;
                return (
                  <p
                    key={i}
                    className={`text-base transition-all cursor-pointer ${
                      isActive
                        ? 'text-white font-bold text-xl scale-105'
                        : isPast
                          ? 'text-gray-300/70 hover:text-gray-200'
                          : 'text-gray-500 hover:text-gray-300'
                    }`}
                    onClick={() => seek(line.time)}
                  >
                    {line.text}
                  </p>
                );
              })}
            </div>
          ) : lyricStatus === 'loading' ? (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-gray-400 text-center px-8">加载歌词中...</p>
            </div>
          ) : lyricStatus === 'missing' ? (
            <div className="flex-1 flex flex-col items-center justify-center px-8 text-center">
              <Music2 className="w-12 h-12 mb-3 text-gray-500 opacity-50" />
              <p className="text-gray-400 mb-2">暂无歌词</p>
              <p className="text-xs text-gray-500">
                当前平台暂未提供歌词接口 · 网易云已支持
              </p>
            </div>
          ) : lyricStatus === 'error' ? (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-gray-400 text-center px-8">歌词加载失败</p>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-gray-400 text-center px-8">暂无歌词</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}