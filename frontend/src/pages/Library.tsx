import { useEffect, useMemo, useState, useRef } from 'react';
import {
  LayoutGrid,
  List,
  RefreshCw,
  Disc3,
  Scan,
  Loader2,
  CheckSquare,
  Square,
  Trash2,
  Sparkles,
  ListMusic,
} from 'lucide-react';
import { useLibraryStore } from '@/stores/library';
import { useAuthStore } from '@/stores/auth';
import { SongCard } from '@/components/songs/SongCard';
import { SongList } from '@/components/songs/SongList';
import { AddToPlaylistModal } from '@/components/songs/AddToPlaylistModal';
import { Spinner } from '@/components/common/Spinner';
import { Modal } from '@/components/common/Modal';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EnrichModal } from '@/components/common/EnrichModal';
import { scanApi, enrichApi } from '@/lib/api';
import api from '@/lib/api';
import { toast } from '@/stores/ui';
import { formatDurationLong } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

type View = 'grid' | 'list';
type Filter = 'all' | 'recent' | 'favorites';

interface ScanProgress {
  status?: string;
  total?: number;
  scanned?: number;
  added?: number;
  current_file?: string;
  progress?: number;
  percentage?: number;
  message?: string;
}

export default function LibraryPage() {
  const username = useAuthStore((s) => s.username);
  const { songs, loading, total, error, hasMore, fetchSongs, fetchMore, filters, setSort } = useLibraryStore();
  const [view, setView] = useState<View>('grid');
  const [filter, setFilter] = useState<Filter>('all');

  // === 多选状态 ===
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  // === Enrich state ===
  const [enrichTaskId, setEnrichTaskId] = useState<string | null>(null);
  const [enrichOpen, setEnrichOpen] = useState(false);

  // === Add to playlist ===
  const [addToPlaylistOpen, setAddToPlaylistOpen] = useState(false);

  const handleBatchEnrich = async () => {
    try {
      const ids = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
      const res = await enrichApi.batchEnrich(ids, true);
      if (res.task_id) {
        setEnrichTaskId(res.task_id);
        setEnrichOpen(true);
        toast.success('补全任务已启动');
      } else {
        toast.info(res.message || '没有需要补全的歌曲');
      }
    } catch (err: any) {
      toast.error('启动补全失败: ' + (err?.message ?? String(err)));
    }
  };

  // 切换 Tab / 搜索时清理选择
  useEffect(() => {
    setSelectedIds(new Set());
  }, [filter, filters.search]);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(filtered.map((s) => s.id)));
  };

  const clearSelection = () => setSelectedIds(new Set());

  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);

  const handleBatchDeleteClick = () => {
    if (selectedIds.size === 0) {
      toast.info('请先选择歌曲');
      return;
    }
    setConfirmBatchOpen(true);
  };

  const confirmBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    setBatchDeleting(true);
    try {
      const res = await api
        .post('songs/batch-delete', { json: { ids } })
        .json<{ deleted: number }>();
      toast.success(`已删除 ${res.deleted ?? ids.length} 首歌曲`);
      setSelectedIds(new Set());
      await fetchSongs(true);
    } catch (err: any) {
      toast.error('删除失败：' + (err?.message ?? String(err)));
    } finally {
      setBatchDeleting(false);
      setConfirmBatchOpen(false);
    }
  };

  // 扫描进度 Modal
  const [scanOpen, setScanOpen] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress>({});
  const [scanTriggering, setScanTriggering] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // Only fetch on first mount; subsequent navigation to Library reuses
    // cached songs from Zustand store to avoid extra round-trip + flicker.
    if (songs.length === 0 || error) {
      fetchSongs(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Infinite scroll: trigger fetchMore when sentinel becomes visible.
  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry.isIntersecting && hasMore && !loading) {
          fetchMore();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, fetchMore]);

  const filtered = useMemo(() => {
    let list = songs;
    if (filter === 'recent') {
      list = [...list].sort(
        (a, b) =>
          new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime()
      );
      list = list.slice(0, 50);
    } else if (filter === 'favorites') {
      // 后端冇 favorites 字段，先全部展示（按热度）
      list = [...list].sort((a, b) => (b.play_count ?? 0) - (a.play_count ?? 0));
    } else {
      // 'all' view: 优先显示有封面的歌曲（按 ID DESC），无封面的排后面。
      // 这样新加未 enrich 的歌曲不会把已有封面的老歌挤到看不见的位置。
      list = [...list].sort((a, b) => {
        const aHas = !!(a.cover_url && a.cover_url.length > 0);
        const bHas = !!(b.cover_url && b.cover_url.length > 0);
        if (aHas !== bHas) return aHas ? -1 : 1;
        return b.id - a.id;
      });
    }
    return list;
  }, [songs, filter]);

  const totalDuration = useMemo(
    () => filtered.reduce((sum, s) => sum + (s.duration || 0), 0),
    [filtered]
  );

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const triggerScan = async () => {
    setScanTriggering(true);
    try {
      await scanApi.trigger();
      toast.success('已开始扫描');
      setScanOpen(true);
      // 立即拉一次状态
      pollRef.current = setInterval(async () => {
        try {
          const p = await scanApi.progress();
          setScanProgress(p);
          if (p.status === 'completed' || p.status === 'idle' || p.status === 'error') {
            stopPolling();
            await fetchSongs(true);
          }
        } catch (e) {
          // ignore
        }
      }, 1500);
    } catch (e: any) {
      toast.error('扫描失败：' + (e?.message ?? e));
    } finally {
      setScanTriggering(false);
    }
  };

  return (
    <div className="space-y-5">
      <header className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">音乐库</h1>
          <p className="text-sm text-muted-foreground">
            欢迎回来，{username || '朋友'} · 共 {total} 首 ·{' '}
            {formatDurationLong(totalDuration)}
          </p>
        </div>
        <Button size="sm" onClick={triggerScan} disabled={scanTriggering}>
          {scanTriggering ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Scan className="mr-1.5 h-3.5 w-3.5" />
          )}
          扫描音乐
        </Button>
      </header>

      {/* Tabs + View switcher */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2">
        <div className="flex items-center gap-1">
          {(['all', 'recent', 'favorites'] as Filter[]).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                filter === f
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
            >
              {f === 'all' ? '全部' : f === 'recent' ? '最近添加' : '收藏'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={filters.sort}
            onChange={(e) => setSort(e.target.value as any)}
            className="h-9 rounded-md border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          >
            <option value="created_at">按添加时间</option>
            <option value="title">按标题</option>
            <option value="artist">按歌手</option>
            <option value="album">按专辑</option>
            <option value="duration">按时长</option>
            <option value="play_count">按播放次数</option>
          </select>

          <div className="flex items-center rounded-md border border-border bg-card p-0.5">
            <button
              onClick={() => setView('grid')}
              className={cn(
                'rounded px-2 py-1',
                view === 'grid' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
              aria-label="网格视图"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setView('list')}
              className={cn(
                'rounded px-2 py-1',
                view === 'list' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
              aria-label="列表视图"
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>

          <Button variant="ghost" size="sm" onClick={() => fetchSongs(true)} disabled={loading}>
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </Button>

          <Button variant="outline" size="sm" onClick={handleBatchEnrich} disabled={loading}>
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            补全封面/歌词
          </Button>
        </div>
      </section>

      {/* === 多选操作条 === */}
      {view === 'list' && filtered.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2">
          <span className="text-sm font-medium">
            {selectedIds.size > 0 ? `已选择 ${selectedIds.size} 首` : `共 ${filtered.length} 首`}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={selectedIds.size === filtered.length ? clearSelection : selectAll}
            >
              {selectedIds.size === filtered.length && selectedIds.size > 0 ? (
                <Square className="mr-1.5 h-3.5 w-3.5" />
              ) : (
                <CheckSquare className="mr-1.5 h-3.5 w-3.5" />
              )}
              {selectedIds.size === filtered.length && selectedIds.size > 0 ? '清除' : '全选'}
            </Button>
            {selectedIds.size > 0 && (
              <>
                <Button variant="outline" size="sm" onClick={clearSelection}>
                  <Square className="mr-1.5 h-3.5 w-3.5" />
                  取消选择
                </Button>
                <Button variant="outline" size="sm" onClick={() => setAddToPlaylistOpen(true)}>
                  <ListMusic className="mr-1.5 h-3.5 w-3.5" />
                  加入歌单 ({selectedIds.size})
                </Button>
                <Button variant="outline" size="sm" onClick={handleBatchEnrich}>
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                  补全封面/歌词
                </Button>
                <Button variant="destructive" size="sm" onClick={handleBatchDeleteClick}>
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  删除选中 ({selectedIds.size})
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* List */}
      {loading && songs.length === 0 ? (
        <div className="flex h-64 items-center justify-center">
          <Spinner size={32} text="加载音乐中…" />
        </div>
      ) : songs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-20 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
            <Disc3 className="h-8 w-8 text-primary" />
          </div>
          <h3 className="text-lg font-semibold">音乐库空空如也</h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            去设置页面配置音乐目录，然后扫描本地音乐文件，开始你的私人音乐之旅
          </p>
          <Button size="sm" className="mt-6" onClick={triggerScan}>
            <Scan className="mr-1.5 h-3.5 w-3.5" />
            立即扫描
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex h-32 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm text-muted-foreground">
          <span>没有匹配「{filters.search}」的歌曲</span>
          <Button variant="outline" size="sm" onClick={() => useLibraryStore.getState().setSearch('')}>
            清除搜索
          </Button>
        </div>
      ) : view === 'grid' ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filtered.map((song) => (
            <SongCard key={song.id} song={song} queue={filtered} />
          ))}
        </div>
      ) : (
        <SongList
          songs={filtered}
          onChange={() => fetchSongs(true)}
          showCheckbox
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
        />
      )}

      {/* Load more: sentinel for IntersectionObserver + manual button fallback */}
      {filtered.length > 0 && (
        <div ref={loadMoreRef} className="flex flex-col items-center gap-2 py-6">
          {hasMore ? (
            <>
              {loading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  加载更多…
                </div>
              ) : (
                <Button variant="outline" size="sm" onClick={() => fetchMore()}>
                  载入更多（{songs.length}/{total}）
                </Button>
              )}
            </>
          ) : (
            <div className="text-xs text-muted-foreground">
              已加载全部 {total} 首
            </div>
          )}
        </div>
      )}

      {/* Scan Progress Modal */}
      <Modal
        open={scanOpen}
        onClose={() => {
          // 关闭时停止轮询但保持后台扫描
          stopPolling();
          setScanOpen(false);
        }}
        title="扫描进度"
      >
        <div className="space-y-3">
          <div className="text-sm">
            状态：<span className="font-medium">{scanProgress.status ?? '准备中'}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${scanProgress.percentage ?? 0}%` }}
            />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>
              {scanProgress.scanned ?? 0} / {scanProgress.total ?? 0} · 新增{' '}
              {scanProgress.added ?? 0}
            </span>
            <span>{scanProgress.percentage ?? 0}%</span>
          </div>
          {scanProgress.current_file && (
            <div className="truncate text-xs text-muted-foreground">
              {scanProgress.current_file}
            </div>
          )}
        </div>
      </Modal>

      {/* 批量删除确认对话框 */}
      <ConfirmDialog
        open={confirmBatchOpen}
        title="批量删除歌曲"
        message={`确定要删除选中的 ${selectedIds.size} 首歌曲吗？\n\n此操作不可恢复，请谨慎操作。`}
        confirmText="删除"
        cancelText="取消"
        variant="destructive"
        loading={batchDeleting}
        onConfirm={confirmBatchDelete}
        onCancel={() => setConfirmBatchOpen(false)}
      />

      <EnrichModal
        taskId={enrichTaskId}
        open={enrichOpen}
        onClose={() => setEnrichOpen(false)}
        onComplete={() => fetchSongs()}
      />

      <AddToPlaylistModal
        open={addToPlaylistOpen}
        songIds={Array.from(selectedIds)}
        onClose={() => setAddToPlaylistOpen(false)}
        onDone={() => setSelectedIds(new Set())}
      />
    </div>
  );
}
