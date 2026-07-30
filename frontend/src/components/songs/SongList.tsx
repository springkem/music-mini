import { Play, Music2, Pause, Trash2 } from 'lucide-react';
import type { Song } from '@/types/song';
import { formatDuration } from '@/lib/format';
import { usePlayerStore } from '@/stores/player';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import { toast } from '@/stores/ui';
import { useLibraryStore } from '@/stores/library';
import { coverUrl } from '@/lib/cover';

interface SongListProps {
  songs: Song[];
  onChange?: () => void;
  selectedIds?: Set<number>;
  onToggleSelect?: (id: number) => void;
  showCheckbox?: boolean;
  hideAlbumForPlaceholderArtist?: boolean;
}

export function SongList({ songs, onChange, selectedIds, onToggleSelect, showCheckbox, hideAlbumForPlaceholderArtist }: SongListProps) {
  const { current, isPlaying, play } = usePlayerStore();
  const removeSong = useLibraryStore((s) => s.removeSong);

  const handleDelete = async (song: Song, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(`确定删除「${song.title}」？`)) return;
    try {
      await api.delete(`songs/${song.id}`);
      removeSong(song.id);
      toast.success('已删除');
      onChange?.();
    } catch (err) {
      toast.error('删除失败');
    }
  };

  const checked = selectedIds ?? new Set<number>();

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div
        className={cn(
          'grid items-center gap-3 border-b border-border bg-card-hover px-4 py-2.5 text-xs font-medium uppercase tracking-wide text-muted-foreground',
          showCheckbox
            ? hideAlbumForPlaceholderArtist
              ? 'grid-cols-[24px_16px_1fr_auto_auto_60px]'
              : 'grid-cols-[24px_16px_1fr_1fr_auto_auto_60px]'
            : hideAlbumForPlaceholderArtist
              ? 'grid-cols-[16px_1fr_auto_auto_60px]'
              : 'grid-cols-[16px_1fr_1fr_auto_auto_60px]'
        )}
      >
        {showCheckbox && <span></span>}
        <span>#</span>
        <span>标题</span>
        {!hideAlbumForPlaceholderArtist && <span>专辑</span>}
        <span className="text-right">时长</span>
        <span className="w-12"></span>
        <span></span>
      </div>
      <div className="divide-y divide-border/50">
        {songs.map((song, idx) => {
          const isCurrent = current?.kind === 'local' && current.id === song.id;
          const isSelected = checked.has(song.id);
          const songCover = coverUrl(song.cover_url);
          return (
            <div
              key={song.id}
              onDoubleClick={() => play(song as any, songs as any)}
              className={cn(
                'group grid cursor-pointer items-center gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-card-hover',
                showCheckbox
                  ? hideAlbumForPlaceholderArtist
                    ? 'grid-cols-[24px_16px_1fr_auto_auto_60px]'
                    : 'grid-cols-[24px_16px_1fr_1fr_auto_auto_60px]'
                  : hideAlbumForPlaceholderArtist
                    ? 'grid-cols-[16px_1fr_auto_auto_60px]'
                    : 'grid-cols-[16px_1fr_1fr_auto_auto_60px]',
                isCurrent && 'bg-primary/10',
                isSelected && showCheckbox && 'bg-primary/5'
              )}
            >
              {showCheckbox && (
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => onToggleSelect?.(song.id)}
                  onClick={(e) => e.stopPropagation()}
                  className="h-4 w-4 cursor-pointer accent-primary"
                  aria-label={`选择 ${song.title}`}
                />
              )}
              <button
                onClick={() => play(song as any, songs as any)}
                className="text-muted-foreground hover:text-foreground"
              >
                {isCurrent && isPlaying ? (
                  <Pause className="h-3.5 w-3.5 text-primary" />
                ) : idx < 9 ? (
                  <span className="inline-block w-4 text-center text-xs">{idx + 1}</span>
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-gradient-to-br from-primary/20 to-pink-500/20">
                  {songCover ? (
                    <img
                      src={songCover}
                      alt={song.title}
                      className="h-full w-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <Music2 className="h-4 w-4 text-primary" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className={cn('truncate', isCurrent && 'text-primary')}>{song.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{song.artist}</p>
                </div>
              </div>
              {!hideAlbumForPlaceholderArtist && (
                <p className="truncate text-muted-foreground">{song.album}</p>
              )}
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {formatDuration(song.duration)}
              </span>
              <span className="text-xs uppercase text-muted-foreground w-12 text-center">
                {song.format || 'mp3'}
              </span>
              <button
                onClick={(e) => handleDelete(song, e)}
                className="rounded-md p-1 text-muted-foreground opacity-0 transition hover:bg-destructive/20 hover:text-destructive group-hover:opacity-100"
                title="删除"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}