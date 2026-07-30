import { useEffect, useMemo, useState } from 'react';
import { Mic2, Music2, Trash2, Edit2, Camera, Plus } from 'lucide-react';
import { useLibraryStore } from '@/stores/library';
import { usePlayerStore } from '@/stores/player';
import { Spinner } from '@/components/common/Spinner';
import { EmptyArtists } from '@/components/common/EmptyState';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Modal } from '@/components/common/Modal';
import { SongList } from '@/components/songs/SongList';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { artistsApi, renameArtist, virtualArtistsApi } from '@/lib/api';
import { ArtistCoverModal } from '@/components/artists/ArtistCoverModal';
import { CreateVirtualArtistModal } from '@/components/artists/CreateVirtualArtistModal';
import { toast } from '@/stores/ui';
import api from '@/lib/api';
import { coverUrl } from '@/lib/cover';
import type { VirtualArtist } from '@/types/virtualArtist';

interface Artist {
  name: string;
  count: number;
  albums: Set<string>;
  cover?: string;
}

// 自定义封面 timestamps: artist.name -> last update timestamp
// true（fresh）= render custom cover; false（missing）= Mic2 icon
// ts 用于 cache busting on URL: /api/v1/artists/:name/cover?t=<ts>
type CustomCoverState = 'fresh' | 'missing';

export default function ArtistsPage() {
  const { songs, loading, error, fetchSongs } = useLibraryStore();
  const [selected, setSelected] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Artist | null>(null);
  const [deletingConfirm, setDeletingConfirm] = useState(false);
  const [renamingArtist, setRenamingArtist] = useState<string | null>(null);
  const [newArtistName, setNewArtistName] = useState('');
  const [renameLoading, setRenameLoading] = useState(false);
  const [showPlaceholders, setShowPlaceholders] = useState(true);
  const PLACEHOLDER_ARTISTS = ["歌曲", "Unknown Artist", "未知歌手", "未知艺术家"];

  // 虚拟歌手(用户自建)
  const [virtualArtists, setVirtualArtists] = useState<VirtualArtist[]>([]);
  const [createVirtualOpen, setCreateVirtualOpen] = useState(false);
  const [virtualToDelete, setVirtualToDelete] = useState<VirtualArtist | null>(null);
  const [deletingVirtualId, setDeletingVirtualId] = useState<number | null>(null);
  const [hiddenArtists, setHiddenArtists] = useState<string[]>([]);

const isPlaceholderArtist = (name: string) =>
  PLACEHOLDER_ARTISTS.includes((name || '').trim());

  useEffect(() => {
    // Reuse cached songs if already loaded; only fetch when store is empty.
    if (songs.length === 0 || error) {
      fetchSongs(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 拉虚拟歌手列表
  useEffect(() => {
    virtualArtistsApi
      .list()
      .then((r) => setVirtualArtists(r.data ?? []))
      .catch(() => setVirtualArtists([]));
  }, []);

  // 拉隐藏歌手列表
  useEffect(() => {
    artistsApi.getHiddenArtists().then(setHiddenArtists).catch(() => {});
  }, []);

  const virtualByName = useMemo(
    () => new Map(virtualArtists.map((va) => [va.name, va])),
    [virtualArtists]
  );

  const artists = useMemo<Artist[]>(() => {
    const map = new Map<string, Artist>();
    for (const s of songs) {
      const name = (s.artist || '未知').trim() || '未知';
      const a = map.get(name) ?? { name, count: 0, albums: new Set<string>() };
      a.count++;
      if (s.album) a.albums.add(s.album);
      map.set(name, a);
    }
    // 合并虚拟歌手(仅当无同名真歌手时,避免重复)
    for (const va of virtualArtists) {
      if (!map.has(va.name)) {
        map.set(va.name, { name: va.name, count: 0, albums: new Set<string>() });
      }
    }
    let result = Array.from(map.values());
    if (!showPlaceholders) {
      result = result.filter(a => !PLACEHOLDER_ARTISTS.includes(a.name));
    }
    return result.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [songs, virtualArtists]);

  // 过滤隐藏歌手
  const visibleArtists = useMemo(
    () => artists.filter((a) => !hiddenArtists.includes(a.name)),
    [artists, hiddenArtists]
  );

  // --- 自定义封面探测 & Modal 状态 ---
  const [coverModalArtist, setCoverModalArtist] = useState<{
    name: string;
    songs: typeof songs;
    currentCoverUrl?: string;
    hasCustomCover: boolean;
  } | null>(null);
  const [hasCustomCovers, setHasCustomCovers] = useState<Record<string, CustomCoverState>>({});
  const [customCoverTs, setCustomCoverTs] = useState<Record<string, number>>({});

  // 探测每位 artist 有无自定义封面（HEAD 请求 /api/v1/artists/:name/cover）
  // 状态映射: 'fresh' = render 自定义封面, 'missing' = render Mic2 icon / 歌封面 fallback
  // 未探测 = undefined，不 render 自定义封面（避免 stale state 漏 cover）
  useEffect(() => {
    artists.forEach((a) => {
      if (hasCustomCovers[a.name] !== undefined) return;
      api
        .head(`artists/${encodeURIComponent(a.name)}/cover`)
        .then(() => {
          setHasCustomCovers((prev) => ({ ...prev, [a.name]: 'fresh' }));
          setCustomCoverTs((prev) => ({ ...prev, [a.name]: Date.now() }));
        })
        .catch((err) => {
          const status = err?.response?.status;
          // 200/204 都视为有 cover;其他(包括 405 HEAD-not-supported 但 GET 会 work)保守视为 missing
          // 但如果 backend 已经支持 HEAD，405 应该不再出现
          setHasCustomCovers((prev) => ({
            ...prev,
            [a.name]: status === 200 || status === 204 ? 'fresh' : 'missing',
          }));
        });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artists]);

  const openCoverModal = (artist: Artist) => {
    const songsForArtist = useLibraryStore.getState().songs.filter(
      (s) => (s.artist || '未知').trim() === artist.name
    );
    const hasCustom = hasCustomCovers[artist.name] === 'fresh';
    setCoverModalArtist({
      name: artist.name,
      songs: songsForArtist,
      currentCoverUrl: hasCustom
        ? `/api/v1/artists/${encodeURIComponent(artist.name)}/cover?t=${Date.now()}`
        : undefined,
      hasCustomCover: hasCustom,
    });
  };

  const selectedSongs = useMemo(
    () => (selected ? songs.filter((s) => (s.artist || '未知') === selected) : []),
    [songs, selected]
  );

  const selectedAlbums = useMemo(
    () =>
      Array.from(
        new Set(
          selectedSongs
            .filter((s) => !isPlaceholderArtist(s.artist))
            .map((s) => s.album)
            .filter(Boolean)
        )
      ).sort() as string[],
    [selectedSongs]
  );

  const handleDeleteArtist = (
    artistName: string,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (deleting === artistName) return;
    const ar = artists.find((x) => x.name === artistName);
    if (!ar) return;
    setConfirmDelete(ar);
  };

  const performDeleteArtist = async () => {
    if (!confirmDelete) return;
    const artistName = confirmDelete.name;
    setDeletingConfirm(true);
    setDeleting(artistName);
    try {
      const res = await artistsApi.deleteArtist(artistName);
      if (res.deleted === 0) {
        toast.info('该歌手已隐藏');
      } else {
        toast.success(`已隐藏歌手「${artistName}」（歌曲保留）`);
      }
      // 更新隐藏列表
      setHiddenArtists((prev) => [...prev, artistName]);
      if (selected === artistName) setSelected(null);
    } catch (err: any) {
      toast.error('隐藏失败：' + (err?.message ?? String(err)));
    } finally {
      setDeletingConfirm(false);
      setConfirmDelete(null);
      setDeleting(null);
    }
  };

  const openRename = (artistName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setRenamingArtist(artistName);
    setNewArtistName(artistName);
  };

  const handleRename = async () => {
    if (!renamingArtist || !newArtistName.trim()) return;
    if (newArtistName.trim() === renamingArtist) {
      setRenamingArtist(null);
      return;
    }
    setRenameLoading(true);
    try {
      const res = await renameArtist(renamingArtist, newArtistName.trim());
      toast.success(`已重命名 ${res.updated} 首歌`);
      if (selected === renamingArtist) setSelected(newArtistName.trim());
      setRenamingArtist(null);
      await fetchSongs(true);
    } catch (err: any) {
      toast.error('重命名失败：' + (err?.message ?? String(err)));
    } finally {
      setRenameLoading(false);
    }
  };

  return (
      <div className="space-y-5">
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b bg-muted/30">
        <label className="flex items-center gap-2 cursor-pointer text-sm text-muted-foreground hover:text-foreground transition-colors">
          <input
            type="checkbox"
            checked={showPlaceholders}
            onChange={(e) => setShowPlaceholders(e.target.checked)}
            className="w-4 h-4 cursor-pointer accent-primary"
          />
          显示占位符（歌曲 / Unknown Artist / 未知歌手 / 未知艺术家）
        </label>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setCreateVirtualOpen(true)}
          className="flex items-center gap-1"
        >
          <Plus className="w-4 h-4" />
          创建歌手
        </Button>
      </div>
      <header>
        <h1 className="text-2xl font-bold">歌手</h1>
        <p className="text-sm text-muted-foreground">音乐库中的所有艺术家</p>
      </header>

      {loading && songs.length === 0 ? (
        <div className="flex h-64 items-center justify-center">
          <Spinner size={28} text="加载中…" />
        </div>
      ) : visibleArtists.length === 0 ? (
        <EmptyArtists />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {visibleArtists.map((a) => (
            <div
              key={a.name}
              className={cn(
                'group relative flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-4 transition hover:border-primary/40 hover:bg-card-hover',
                selected === a.name && 'border-primary bg-primary/10'
              )}
            >
              <button
                onClick={() => setSelected(a.name)}
                className="flex w-full flex-col items-center gap-3"
              >
                <div className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-full gradient-brand">
                  {hasCustomCovers[a.name] === 'fresh' ? (
                    <img
                      src={coverUrl(`/api/v1/artists/${encodeURIComponent(a.name)}/cover?t=${customCoverTs[a.name]}`)}
                      alt={a.name}
                      className="h-full w-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  ) : a.cover ? (
                    <img
                      src={a.cover}
                      alt={a.name}
                      className="h-full w-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <Mic2 className="h-10 w-10 text-white" />
                  )}
                </div>
                <div className="min-w-0 text-center">
                  <p className="truncate text-sm font-semibold">{a.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {a.count} 首 · {a.albums.size} 张专辑
                  </p>
                </div>
              </button>
              {/* 重命名按钮（hover 显示） */}
              <button
                onClick={(e) => openRename(a.name, e)}
                className="absolute right-10 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-primary/80 text-white opacity-0 shadow-md transition hover:bg-primary group-hover:opacity-100"
                title={`重命名歌手「${a.name}」`}
                aria-label="重命名歌手"
              >
                <Edit2 className="h-3.5 w-3.5" />
              </button>
              {/* 删除按钮（hover 显示） */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  const va = virtualByName.get(a.name);
                  if (va) {
                    setVirtualToDelete(va);
                  } else {
                    handleDeleteArtist(a.name, e);
                  }
                }}
                disabled={deleting === a.name || deletingVirtualId === virtualByName.get(a.name)?.id}
                className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-destructive/90 text-white opacity-0 shadow-md transition hover:bg-destructive group-hover:opacity-100 disabled:opacity-50"
                title={virtualByName.has(a.name) ? `删除虚拟歌手「${a.name}」` : `隐藏歌手「${a.name}」`}
                aria-label="隐藏歌手"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              {/* 修改封面按钮（自定义常显 / 默认 hover 显示） */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  openCoverModal(a);
                }}
                className={cn(
                  'absolute right-[6.5rem] top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white shadow-md backdrop-blur-sm transition hover:bg-black/80',
                  hasCustomCovers[a.name] === 'fresh' ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                )}
                title={`修改封面（${a.name}）`}
                aria-label="修改封面"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="mt-8 space-y-4 rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full gradient-brand">
                {(() => {
                  const ar = artists.find((x) => x.name === selected);
                  return ar?.cover ? (
                    <img
                      src={ar.cover}
                      alt={selected}
                      className="h-full w-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <Mic2 className="h-8 w-8 text-white" />
                  );
                })()}
              </div>
              <div>
                <h2 className="text-xl font-bold">{selected}</h2>
                <p className="text-sm text-muted-foreground">
                  {selectedSongs.length} 首歌 · {selectedAlbums.length} 张专辑
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {selectedSongs.length > 0 && (
                <button
                  onClick={() => usePlayerStore.getState().playList(selectedSongs as any, 0)}
                  className="gradient-brand flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium text-white"
                >
                  <Music2 className="h-4 w-4" />
                  播放全部
                </button>
              )}
              <button
                onClick={(e) => handleDeleteArtist(selected, e)}
                disabled={deleting === selected}
                className="flex items-center gap-1.5 rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-white transition hover:bg-destructive/90 disabled:opacity-50"
                title="隐藏歌手"
              >
                <Trash2 className="h-4 w-4" />
                隐藏歌手
              </button>
            </div>
          </div>

          {selectedAlbums.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {selectedAlbums.map((alb) => (
                <span
                  key={alb}
                  className="rounded-md bg-accent px-3 py-1 text-xs text-foreground"
                >
                  {alb}
                </span>
              ))}
            </div>
          )}

          <SongList
          songs={selectedSongs}
          onChange={() => fetchSongs(true)}
          hideAlbumForPlaceholderArtist
        />
        </div>
      )}

      {/* 确认删除对话框 */}
      <ConfirmDialog
        open={!!confirmDelete}
        title="隐藏歌手"
        message={
          confirmDelete
            ? `确定要隐藏歌手「${confirmDelete.name}」吗？\n\n歌曲不会被删除，仅从歌手列表中移除。`
            : ''
        }
        confirmText="隐藏"
        cancelText="取消"
        variant="destructive"
        loading={deletingConfirm}
        onConfirm={performDeleteArtist}
        onCancel={() => setConfirmDelete(null)}
      />

      {/* 重命名对话框 */}
      <Modal
        open={!!renamingArtist}
        onClose={() => setRenamingArtist(null)}
        title="重命名歌手"
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            将所有「{renamingArtist}」的歌曲改为：
          </p>
          <input
            type="text"
            value={newArtistName}
            onChange={(e) => setNewArtistName(e.target.value)}
            placeholder="新歌手名"
            autoFocus
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            onKeyDown={(e) => e.key === 'Enter' && handleRename()}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={() => setRenamingArtist(null)}
              disabled={renameLoading}
            >
              取消
            </Button>
            <Button
              onClick={handleRename}
              disabled={renameLoading || !newArtistName.trim()}
            >
              {renameLoading ? '处理中...' : '确认'}
            </Button>
          </div>
        </div>
      </Modal>

      {coverModalArtist && (
        <ArtistCoverModal
          open={true}
          artistName={coverModalArtist.name}
          songs={coverModalArtist.songs}
          currentCoverUrl={coverModalArtist.currentCoverUrl}
          hasCustomCover={coverModalArtist.hasCustomCover}
          onClose={() => setCoverModalArtist(null)}
          onSaved={() => {
            setHasCustomCovers((prev) => ({ ...prev, [coverModalArtist.name]: 'fresh' }));
            setCustomCoverTs((prev) => ({ ...prev, [coverModalArtist.name]: Date.now() }));
            setCoverModalArtist(null);
          }}
          onDeleted={() => {
            setHasCustomCovers((prev) => ({ ...prev, [coverModalArtist.name]: 'missing' }));
            setCoverModalArtist(null);
          }}
        />
      )}

      {/* 创建虚拟歌手 Modal */}
      <CreateVirtualArtistModal
        open={createVirtualOpen}
        onClose={() => setCreateVirtualOpen(false)}
        onCreated={(va) => {
          setCreateVirtualOpen(false);
          // 乐观合并,避免再 fetch
          setVirtualArtists((prev) =>
            prev.find((v) => v.id === va.id) ? prev : [...prev, va]
          );
          // 关闭"是否新建虚拟歌手"对话框后,直接进入创建后引导: 打开 ArtistCoverModal
          setCoverModalArtist({
            name: va.name,
            songs: [],
            currentCoverUrl: undefined,
            hasCustomCover: false,
          });
          // 也提示一下
          toast.success(`已创建虚拟歌手「${va.name}」,请上传封面`);
        }}
      />

      {/* 虚拟歌手删除确认 */}
      <ConfirmDialog
        open={!!virtualToDelete}
        title={`删除虚拟歌手「${virtualToDelete?.name ?? ''}」？`}
        message="此操作不可撤销。如有自定义封面会一并清理。"
        confirmText="删除"
        cancelText="取消"
        variant="destructive"
        onConfirm={async () => {
          if (!virtualToDelete) return;
          setDeletingVirtualId(virtualToDelete.id);
          try {
            await virtualArtistsApi.remove(virtualToDelete.id);
            setVirtualArtists((prev) => prev.filter((v) => v.id !== virtualToDelete.id));
            // 同步清理 cover state
            setHasCustomCovers((prev) => {
              const next = { ...prev };
              delete next[virtualToDelete.name];
              return next;
            });
            setCustomCoverTs((prev) => {
              const next = { ...prev };
              delete next[virtualToDelete.name];
              return next;
            });
            toast.success(`已删除虚拟歌手「${virtualToDelete.name}」`);
            setVirtualToDelete(null);
          } catch (e: any) {
            toast.error(`删除失败: ${e?.message ?? '未知错误'}`);
          } finally {
            setDeletingVirtualId(null);
          }
        }}
        onCancel={() => setVirtualToDelete(null)}
      />
    </div>
  );
}