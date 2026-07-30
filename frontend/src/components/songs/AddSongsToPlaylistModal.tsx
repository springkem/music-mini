import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Loader2, Check, Music2, Plus } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toast } from '@/stores/ui';
import api from '@/lib/api';
import type { Song } from '@/types/song';
import { formatDuration } from '@/lib/format';

const PAGE_SIZE = 50;
const DEBOUNCE_MS = 300;

interface Props {
  open: boolean;
  playlistId: number | null;
  playlistName: string;
  existingSongIds: Set<number>;
  onClose: () => void;
  onAdded: () => void;
}

interface ListResponse {
  songs?: Song[];
  total?: number;
  limit?: number;
  offset?: number;
}

export function AddSongsToPlaylistModal({
  open,
  playlistId,
  playlistName,
  existingSongIds,
  onClose,
  onAdded,
}: Props) {
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [submitting, setSubmitting] = useState(false);

  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Debounce keyword
  useEffect(() => {
    const t = setTimeout(() => setDebouncedKeyword(keyword.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [keyword]);

  // Reset + initial fetch on open
  useEffect(() => {
    if (!open || !playlistId) return;
    setKeyword('');
    setDebouncedKeyword('');
    setSongs([]);
    setOffset(0);
    setHasMore(false);
    setTotal(0);
    setSelected(new Set());
    void fetchPage(0, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, playlistId, debouncedKeyword]);

  async function fetchPage(reqOffset: number, reset: boolean) {
    if (reset) setLoading(true);
    else setLoadingMore(true);
    try {
      const data = await api
        .get('songs', {
          searchParams: {
            limit: PAGE_SIZE,
            offset: reqOffset,
            keyword: debouncedKeyword || undefined,
            sort_by: 'title',
            order: 'asc',
          },
        })
        .json<ListResponse>();
      const received = data.songs || [];
      const newOffset = (data.offset ?? reqOffset) + received.length;
      setSongs((prev) => (reset ? received : [...prev, ...received]));
      setTotal(data.total ?? received.length);
      setOffset(newOffset);
      setHasMore(newOffset < (data.total ?? 0));
    } catch (e: any) {
      toast.error('加载歌曲失败: ' + (e.message || '未知错误'));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }

  // Infinite scroll for next page
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry.isIntersecting && hasMore && !loadingMore && !loading) {
          void fetchPage(offset, false);
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loading, offset, debouncedKeyword]);

  function toggle(id: number) {
    if (existingSongIds.has(id)) return; // already in playlist
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllVisible() {
    const additions = songs
      .filter((s) => !existingSongIds.has(s.id))
      .map((s) => s.id);
    setSelected((prev) => {
      const next = new Set(prev);
      additions.forEach((id) => next.add(id));
      return next;
    });
  }

  function clearSelection() {
    setSelected(new Set());
  }

  async function handleSubmit() {
    if (!playlistId || selected.size === 0) return;
    setSubmitting(true);
    try {
      const ids = Array.from(selected);
      const res = await api
        .post(`playlists/${playlistId}/songs`, { json: { song_ids: ids } })
        .json<{ added: number; skipped: number; message?: string }>();
      toast.success(
        `已添加 ${res.added ?? ids.length} 首到「${playlistName}」` +
          (res.skipped ? `（${res.skipped} 首已存在）` : '')
      );
      onAdded();
      onClose();
    } catch (e: any) {
      toast.error('添加失败: ' + (e.message || '未知错误'));
    } finally {
      setSubmitting(false);
    }
  }

  const visibleCount = useMemo(() => songs.length, [songs.length]);
  const selectableCount = useMemo(
    () => songs.filter((s) => !existingSongIds.has(s.id)).length,
    [songs, existingSongIds]
  );

  return (
    <Modal open={open} onClose={onClose} title={`添加歌曲到「${playlistName}」`} maxWidth="lg">
      <div className="space-y-3">
        {/* Search bar */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="按歌名、艺人搜索…"
            autoFocus
            className="w-full rounded-md border border-border bg-background py-2 pl-9 pr-3 text-sm focus:border-primary focus:outline-none"
          />
        </div>

        {/* Toolbar */}
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <div>
            {loading
              ? '加载中…'
              : `已加载 ${visibleCount} / 共 ${total} 首 · 库内 ${existingSongIds.size} 首已加入`}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={selectAllVisible}
              disabled={loading || selectableCount === 0}
              className="rounded px-2 py-1 hover:bg-accent disabled:opacity-40"
            >
              全选当前
            </button>
            <button
              type="button"
              onClick={clearSelection}
              disabled={selected.size === 0}
              className="rounded px-2 py-1 hover:bg-accent disabled:opacity-40"
            >
              清空选择
            </button>
          </div>
        </div>

        {/* Song list */}
        <div className="max-h-[55vh] overflow-y-auto rounded-md border border-border">
          {loading && songs.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : songs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Music2 className="h-8 w-8 opacity-50" />
              没有匹配的歌曲
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {songs.map((song) => {
                const inPlaylist = existingSongIds.has(song.id);
                const isSelected = selected.has(song.id);
                return (
                  <li
                    key={song.id}
                    className={cn(
                      'flex items-center gap-3 px-3 py-2 transition-colors',
                      inPlaylist
                        ? 'cursor-not-allowed bg-muted/40 opacity-60'
                        : isSelected
                          ? 'cursor-pointer bg-primary/10'
                          : 'cursor-pointer hover:bg-accent'
                    )}
                    onClick={() => toggle(song.id)}
                  >
                    {/* Checkbox */}
                    <div
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded border',
                        inPlaylist
                          ? 'border-muted-foreground/40 bg-muted text-muted-foreground'
                          : isSelected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border'
                      )}
                    >
                      {(inPlaylist || isSelected) && <Check className="h-3.5 w-3.5" />}
                    </div>

                    {/* Meta */}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{song.title || '未命名'}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {song.artist || '未知艺人'}
                        {song.album ? ` · ${song.album}` : ''}
                      </p>
                    </div>

                    {/* Duration */}
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatDuration(song.duration)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Infinite scroll sentinel */}
          <div ref={sentinelRef} className="flex items-center justify-center py-3 text-xs text-muted-foreground">
            {loadingMore ? (
              <span className="flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" />
                加载更多…
              </span>
            ) : hasMore ? (
              '滚动加载更多'
            ) : songs.length > 0 ? (
              '已加载全部'
            ) : null}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="text-sm">
            已选 <span className="font-semibold text-foreground">{selected.size}</span> 首
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={submitting}>
              取消
            </Button>
            <Button onClick={handleSubmit} disabled={selected.size === 0 || submitting}>
              {submitting ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  添加中…
                </>
              ) : (
                <>
                  <Plus className="mr-1.5 h-4 w-4" />
                  添加 {selected.size > 0 ? `${selected.size} ` : ''}首
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}