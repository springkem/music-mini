import { useEffect, useState, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePlayerStore } from '@/stores/player';
import { X, Play, Pause, SkipBack, SkipForward, Volume2, Repeat, Shuffle, Music2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { coverUrl as buildCoverUrl } from '@/lib/cover';
import { getAccessToken } from '@/lib/auth';

type LyricStatus = 'loading' | 'ok' | 'empty' | 'missing' | 'error';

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
  // Fallback chain: provided src → disc3.svg → gradient + icon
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

export function NowPlayingPage() {
  const navigate = useNavigate();
  const { current, isPlaying, progress, duration, volume, loop, shuffle, loading,
          toggle, next, prev, seek, setVolume, cycleLoop, toggleShuffle } = usePlayerStore();

  // Derive local song data — NowPlaying is only meaningful for local songs.
  // Online songs are rendered as a plain div in PlayerBar, but if the user
  // navigates directly, we show the empty state.
  const localSong = current?.kind === 'local' ? current : null;

  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [rawLyric, setRawLyric] = useState<string>('');
  const [lyricStatus, setLyricStatus] = useState<LyricStatus>('loading');
  const lyricsContainerRef = useRef<HTMLDivElement>(null);

  // Reset status when switching songs
  useEffect(() => {
    setLyricStatus('loading');
  }, [localSong?.id]);

  // Load lyrics
  useEffect(() => {
    if (!localSong) return;
    let cancelled = false;
    const fetchLyrics = async () => {
      try {
        const resp = await fetch(`/api/v1/songs/${localSong.id}/lyric`, {
          headers: {
            Authorization: `Bearer ${getAccessToken()}`,
          },
        });
        if (cancelled) return;
        if (resp.status === 404) {
          // No lyric file stored for this song.
          setRawLyric('');
          setLyrics([]);
          setLyricStatus('missing');
          return;
        }
        if (resp.ok) {
          const data = await resp.text();
          // Backend returns LyricPayload JSON: {"lyric": "...", "tlyric": "...", ...}
          // If so, extract just the lyric field before parsing LRC.
          let lrcText = data;
          try {
            const parsed = JSON.parse(data);
            if (parsed && typeof parsed === 'object' && typeof parsed.lyric === 'string') {
              lrcText = parsed.lyric;
            }
          } catch {
            // not JSON — treat as raw LRC
          }
          setRawLyric(lrcText);
          setLyrics(parseLRC(lrcText));
          setLyricStatus(lrcText.trim() ? 'ok' : 'empty');
        } else {
          setRawLyric('');
          setLyrics([]);
          setLyricStatus('error');
        }
      } catch (e) {
        if (!cancelled) {
          console.error('Lyric fetch failed', e);
          setLyrics([]);
          setLyricStatus('error');
        }
      }
    };
    fetchLyrics();
    return () => { cancelled = true; };
  }, [localSong?.id]);

  // Auto-scroll lyrics to current line
  const activeLyricIdx = useMemo(() => {
    if (lyrics.length === 0) return -1;
    for (let i = lyrics.length - 1; i >= 0; i--) {
      if (lyrics[i].time <= progress) return i;
    }
    return -1;
  }, [progress, lyrics]);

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

  if (!localSong) {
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

  const coverSrc = useMemo(() => {
    return localSong?.cover_url ? buildCoverUrl(localSong.cover_url) : '';
  }, [localSong]);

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
            <CoverImg src={coverSrc} title={localSong.title} />
            {loading && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-white border-t-transparent" />
              </div>
            )}
          </div>

          <div className="text-center mb-8 max-w-md">
            <h1 className="text-3xl font-bold text-white mb-2 truncate">{localSong.title}</h1>
            <p className="text-lg text-gray-300 mb-1">{localSong.artist || '未知歌手'}</p>
            <p className="text-sm text-gray-400">{localSong.album || ''}</p>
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
              className={`text-white ${shuffle ? 'text-green-400' : ''}`}
              onClick={toggleShuffle}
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
          ) : lyricStatus === 'missing' ? (
            <div className="flex-1 flex flex-col items-center justify-center px-8 text-center">
              <Music2 className="w-12 h-12 mb-3 text-gray-500 opacity-50" />
              <p className="text-gray-400 mb-2">暂无歌词</p>
              <p className="text-xs text-gray-500">
                中文歌词识别率较低，请到歌曲库手动点击 Enrich
              </p>
            </div>
          ) : lyricStatus === 'error' ? (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-gray-400 text-center px-8">加载失败</p>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-gray-400 text-center px-8">
                {rawLyric ? '歌词格式未识别' : '加载歌词中...'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}