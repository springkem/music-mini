import { Play, Music2 } from 'lucide-react';
import type { Song } from '@/types/song';
import { formatDuration } from '@/lib/format';
import { usePlayerStore } from '@/stores/player';
import { coverUrl } from '@/lib/cover';

interface SongCardProps {
  song: Song;
  queue?: Song[];
}

export function SongCard({ song, queue }: SongCardProps) {
  const play = usePlayerStore((s) => s.play);
  const src = coverUrl(song.cover_url);

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40 hover:bg-card-hover hover:shadow-lg">
      <div
        className="relative aspect-square w-full cursor-pointer overflow-hidden bg-gradient-to-br from-primary/20 to-pink-500/20"
        onClick={() => play(song as any, queue as any)}
      >
        {src ? (
          <img
            src={src}
            alt={song.title}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            loading="lazy"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center gradient-brand">
            <Music2 className="h-1/3 w-1/3 text-white/70" />
          </div>
        )}
        <div className="absolute inset-0 flex items-end justify-end bg-gradient-to-t from-black/60 via-transparent to-transparent p-3 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            onClick={(e) => {
              e.stopPropagation();
              play(song as any, queue as any);
            }}
            className="flex h-10 w-10 translate-y-2 items-center justify-center rounded-full gradient-brand text-white shadow-lg transition-transform group-hover:translate-y-0"
          >
            <Play className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-0.5 p-3">
        <p className="truncate text-sm font-medium" title={song.title}>
          {song.title}
        </p>
        <p className="truncate text-xs text-muted-foreground" title={song.artist}>
          {song.artist}
        </p>
        <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
          <span className="uppercase">{song.format || 'mp3'}</span>
          <span>{formatDuration(song.duration)}</span>
        </div>
      </div>
    </div>
  );
}
