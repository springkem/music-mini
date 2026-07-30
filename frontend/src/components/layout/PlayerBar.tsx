import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Repeat,
  Repeat1,
  Shuffle,
  Music2,
  Loader2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlayerStore } from '@/stores/player';
import { formatDuration } from '@/lib/format';
import { coverUrl as buildCoverUrl } from '@/lib/cover';
import { cn } from '@/lib/utils';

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

export function PlayerBar() {
  const {
    current,
    isPlaying,
    volume,
    progress,
    duration,
    loaded,
    loading,
    loop,
    shuffle,
    toggle,
    next,
    prev,
    seek,
    setVolume,
    cycleLoop,
    toggleShuffle,
    refreshOnlineStream,
  } = usePlayerStore();
  const previousVolume = useRef(volume);
  // 2026-07-20 Step 6: onlineQueue length - used by prev/next disabled.
  const onlineQueueLength = usePlayerStore((s) => s.onlineQueue.length);

  // Mark played after first 30 seconds (local songs only)
  useEffect(() => {
    if (!current || current.kind !== 'local') return;
    const mark = () => usePlayerStore.getState().markPlayed();
    const t = setTimeout(mark, 30_000);
    return () => clearTimeout(t);
  }, [current]);

  // Auto-refresh online stream URL before expiry (check every 10s)
  useEffect(() => {
    if (!current || current.kind !== 'online') return;
    const check = () => {
      if (Date.now() / 1000 > current.expiresAt - 60) {
        refreshOnlineStream();
      }
    };
    check();
    const t = setInterval(check, 10_000);
    return () => clearInterval(t);
  }, [current, refreshOnlineStream]);

  const progressPct = useMemo(() => {
    if (!duration || duration <= 0) return 0;
    return Math.min(100, (progress / duration) * 100);
  }, [progress, duration]);

  const coverUrl = useMemo(() => {
    if (!current) return '';
    if (current.kind === 'online') {
      // Online songs have artwork (external URL) — no auth needed
      return buildCoverUrl(current.artwork) || '';
    }
    // Local songs have cover_url (internal proxy path) — needs auth
    return buildCoverUrl(current.cover_url) || '';
  }, [current]);

  if (!current) {
    return (
      <div className="flex h-20 items-center justify-center border-t border-border bg-background-soft px-6 text-sm text-muted-foreground">
        <Music2 className="mr-2 h-4 w-4" />
        选择一首歌开始播放
      </div>
    );
  }

  const onSeekBar = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, x / rect.width));
    seek(ratio * (duration || 0));
  };

  return (
    <div className="flex h-20 items-center gap-6 border-t border-border bg-background-soft px-4">
      {/* Track info */}
      {(() => {
        const inner = (
          <>
            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md">
              <CoverImg src={coverUrl} title={current.title} />
              {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                  <Loader2 className="h-4 w-4 animate-spin text-white" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{current.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                {current.artist} · {current.album}
              </p>
            </div>
          </>
        );
        // 2026-07-20 Step 2: Online song → click navigates to dedicated NowPlaying
        // route that will display cover + lyric for online playback.
        // (The /now-playing-online route will be added in Step 3 — until then
        // the user lands on a 404 → redirect to "/" via the catch-all.)
        if (current.kind === 'online') {
          return (
            <Link
              to="/now-playing-online"
              className="flex w-72 items-center gap-3 min-w-0 hover:opacity-80 transition-opacity"
            >
              {inner}
            </Link>
          );
        }
        return (
          <Link to="/now-playing" className="flex w-72 items-center gap-3 min-w-0 hover:opacity-80 transition-opacity">
            {inner}
          </Link>
        );
      })()}

      {/* Controls + progress */}
      <div className="flex flex-1 flex-col items-center gap-1">
        <div className="flex items-center gap-2">
          <button
            onClick={toggleShuffle}
            className={cn(
              'rounded-md p-1.5 text-muted-foreground transition hover:text-foreground',
              shuffle && 'text-primary'
            )}
            aria-label="随机播放"
          >
            <Shuffle className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={prev}
            disabled={
              current.kind === 'online' && onlineQueueLength <= 1
            }
            className={cn(
              'rounded-md p-1.5 text-muted-foreground transition hover:text-foreground',
              current.kind === 'online' && onlineQueueLength <= 1 &&
                'opacity-30 cursor-not-allowed'
            )}
            aria-label="上一首"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            onClick={toggle}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-background transition hover:scale-105"
            aria-label={isPlaying ? '暂停' : '播放'}
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4 translate-x-px" />
            )}
          </button>
          <button
            onClick={next}
            disabled={
              current.kind === 'online' && onlineQueueLength <= 1
            }
            className={cn(
              'rounded-md p-1.5 text-muted-foreground transition hover:text-foreground',
              current.kind === 'online' && onlineQueueLength <= 1 &&
                'opacity-30 cursor-not-allowed'
            )}
            aria-label="下一首"
          >
            <SkipForward className="h-4 w-4" />
          </button>
          <button
            onClick={cycleLoop}
            className={cn(
              'rounded-md p-1.5 text-muted-foreground transition hover:text-foreground',
              loop !== 'none' && 'text-primary'
            )}
            aria-label="循环模式"
            title={loop === 'one' ? '单曲循环' : loop === 'all' ? '列表循环' : '不循环'}
          >
            {loop === 'one' ? (
              <Repeat1 className="h-3.5 w-3.5" />
            ) : (
              <Repeat className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        <div className="flex w-full max-w-2xl items-center gap-2">
          <span className="w-10 text-right text-[11px] text-muted-foreground tabular-nums">
            {formatDuration(progress)}
          </span>
          <div
            onClick={onSeekBar}
            className="group relative h-1 flex-1 cursor-pointer rounded-full bg-border"
          >
            {!loaded && (
              <div className="absolute inset-y-0 left-0 w-1/3 animate-pulse rounded-full bg-primary/40" />
            )}
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-primary to-pink-500 transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
            <div
              className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-foreground shadow transition group-hover:scale-100"
              style={{ left: `${progressPct}%` }}
            />
          </div>
          <span className="w-10 text-[11px] text-muted-foreground tabular-nums">
            {formatDuration(duration)}
          </span>
        </div>
      </div>

      {/* Volume + queue */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => {
            if (volume > 0) {
              previousVolume.current = volume;
              setVolume(0);
            } else {
              setVolume(previousVolume.current || 0.8);
            }
          }}
          className="text-muted-foreground hover:text-foreground"
          aria-label="静音切换"
        >
          {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(e) => setVolume(parseFloat(e.target.value))}
          className="h-1 w-28 appearance-none rounded-full bg-border accent-primary"
        />
      </div>
    </div>
  );
}
