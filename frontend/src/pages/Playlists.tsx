import { useEffect, useState, useMemo } from 'react';
import { Plus, ListMusic, Music2, Trash2, Pencil, Play, FolderPlus } from 'lucide-react';
import api from '@/lib/api';
import { usePlaylistsStore } from '@/stores/playlists';
import { usePlayerStore } from '@/stores/player';
import { Modal } from '@/components/common/Modal';
import { Spinner } from '@/components/common/Spinner';
import { EmptyPlaylists } from '@/components/common/EmptyState';
import { toast } from '@/stores/ui';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { Song } from '@/types/song';
import { coverUrl } from '@/lib/cover';
import { useSettingsStore } from '@/stores/settings';
import { SongCard } from '@/components/songs/SongCard';
import { AddSongsToPlaylistModal } from '@/components/songs/AddSongsToPlaylistModal';

export default function PlaylistsPage() {
  const { playlists, loading, fetchPlaylists, createPlaylist, deletePlaylist, updatePlaylist } =
    usePlaylistsStore();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [loadingSongs, setLoadingSongs] = useState(false);
  const userPreferences = useSettingsStore((s) => s.userPreferences);
  const fetchAllSettings = useSettingsStore((s) => s.fetchAll);
  const viewMode = userPreferences?.playlist_view_mode || 'list';
  const setViewMode = async (m: 'grid' | 'list') => {
    if (!userPreferences) return;
    await useSettingsStore.getState().saveUserPreferences({
      ...userPreferences,
      playlist_view_mode: m,
    });
  };
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [showAddSongs, setShowAddSongs] = useState(false);

  useEffect(() => {
    fetchPlaylists();
    fetchAllSettings();
  }, [fetchPlaylists, fetchAllSettings]);

  // Auto-select first playlist
  useEffect(() => {
    if (selectedId === null && playlists.length > 0) {
      const userCreated = playlists.find((p) => !(p.labels || []).includes('built_in'));
      setSelectedId((userCreated ?? playlists[0]).id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlists.length]);

  const selected = useMemo(
    () => playlists.find((p) => p.id === selectedId) || null,
    [playlists, selectedId]
  );

  // Set of song IDs already in the currently selected playlist — used by the
  // "Add songs" modal to mark which songs are already present and disable
  // re-selecting them.
  const existingSongIdSet = useMemo(() => new Set(songs.map((s) => s.id)), [songs]);

  // Load songs for selected playlist
  useEffect(() => {
    if (!selected) {
      setSongs([]);
      return;
    }
    let cancel = false;
    setLoadingSongs(true);
    api
      .get(`playlists/${selected.id}/songs`, { searchParams: { limit: '999', offset: '0' } })
      .json<{ songs?: Song[] }>()
      .then((data) => {
        if (!cancel) setSongs(data.songs || []);
      })
      .catch(() => {
        if (!cancel) setSongs([]);
      })
      .finally(() => !cancel && setLoadingSongs(false));
    return () => {
      cancel = true;
    };
  }, [selected]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = await createPlaylist(newName.trim(), newDesc.trim());
    if (created) {
      setSelectedId(created.id);
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
      toast.success(`已创建「${created.name}」`);
    } else {
      toast.error('创建失败');
    }
  };

  const handleDelete = async (id: number) => {
    const p = playlists.find((x) => x.id === id);
    if (!p) return;
    const isBuiltIn = (p.labels || []).includes('built_in');
    if (isBuiltIn) {
      toast.error('内置歌单不能删除');
      return;
    }
    if (!confirm(`确定删除歌单「${p.name}」？`)) return;
    await deletePlaylist(id);
    if (selectedId === id) {
      setSelectedId(playlists.find((x) => x.id !== id)?.id ?? null);
    }
    toast.success('已删除');
  };

  const handleRename = async (id: number) => {
    if (!renameValue.trim()) return;
    await updatePlaylist(id, { name: renameValue.trim() });
    setRenaming(null);
    setRenameValue('');
    toast.success('已重命名');
  };

  const handleRemoveSong = async (songId: number) => {
    if (!selected) return;
    try {
      await api.delete(`playlists/${selected.id}/songs/${songId}`);
      setSongs((s) => s.filter((x) => x.id !== songId));
      toast.success('已从歌单移除');
    } catch {
      toast.error('移除失败');
    }
  };

  return (
    <div className="flex h-full flex-col gap-4">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">我的歌单</h1>
          <p className="text-sm text-muted-foreground">整理你的私人曲库</p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> 新建歌单
        </Button>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[260px_1fr] gap-5">
        {/* Sidebar list */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            共 {playlists.length} 个
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {loading && playlists.length === 0 ? (
              <Spinner className="px-2 py-4" size={20} text="加载中…" />
            ) : playlists.length === 0 ? (
              <EmptyPlaylists />
            ) : (
              playlists.map((p) => {
                const isActive = p.id === selectedId;
                const isBuiltIn = (p.labels || []).includes('built_in');
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedId(p.id)}
                    className={cn(
                      'group mb-1 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 transition-colors',
                      isActive ? 'bg-primary/15 text-primary' : 'hover:bg-accent'
                    )}
                  >
                    <div
                      className={cn(
                        'flex h-9 w-9 shrink-0 items-center justify-center rounded-md',
                        isActive ? 'gradient-brand text-white' : 'bg-muted text-muted-foreground'
                      )}
                    >
                      <ListMusic className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      {renaming === p.id ? (
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleRename(p.id);
                            if (e.key === 'Escape') setRenaming(null);
                          }}
                          onBlur={() => setRenaming(null)}
                          className="w-full rounded border border-border bg-background px-1 text-sm"
                        />
                      ) : (
                        <p className="truncate text-sm font-medium">{p.name}</p>
                      )}
                      <p className="truncate text-xs text-muted-foreground">
                        {p.song_count} 首{isBuiltIn ? ' · 内置' : ''}
                      </p>
                    </div>
                    <div className="hidden gap-1 group-hover:flex">
                      {!isBuiltIn && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenaming(p.id);
                            setRenameValue(p.name);
                          }}
                          className="rounded p-1 text-muted-foreground hover:text-foreground"
                          title="重命名"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      {!isBuiltIn && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(p.id);
                          }}
                          className="rounded p-1 text-muted-foreground hover:text-destructive"
                          title="删除"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Detail */}
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
          {selected ? (
            <>
              <header className="flex items-center justify-between gap-3 border-b border-border p-5">
                <div className="flex items-center gap-4">
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl gradient-brand">
                    <ListMusic className="h-8 w-8 text-white" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold">{selected.name}</h2>
                    <p className="text-sm text-muted-foreground">
                      {selected.description || '暂无描述'} · {songs.length} 首歌
                    </p>
                  </div>
                </div>
                {songs.length > 0 && (
                  <Button
                    onClick={() => usePlayerStore.getState().playList(songs as any, 0)}
                    className="gradient-brand"
                  >
                    <Play className="mr-1.5 h-4 w-4" /> 播放全部
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => setShowAddSongs(true)}
                  title="从曲库添加歌曲到当前歌单"
                >
                  <Plus className="mr-1.5 h-4 w-4" /> 添加歌曲
                </Button>
                <div className="ml-2 flex rounded-md border border-border">
                  <button
                    onClick={() => setViewMode('list')}
                    className={cn(
                      'flex h-9 w-9 items-center justify-center transition-colors',
                      viewMode === 'list' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                    )}
                    title="列表视图"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                  </button>
                  <button
                    onClick={() => setViewMode('grid')}
                    className={cn(
                      'flex h-9 w-9 items-center justify-center transition-colors border-l border-border',
                      viewMode === 'grid' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                    )}
                    title="网格视图"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
                  </button>
                </div>
              </header>

              <div className="flex-1 overflow-y-auto p-4">
                {loadingSongs ? (
                  <Spinner className="py-12" size={28} text="加载歌曲…" />
                ) : songs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <Music2 className="mb-3 h-12 w-12 opacity-40" />
                    <p className="text-sm">这个歌单还没有歌曲</p>
                    <p className="mt-1 text-xs">回到音乐库，点击歌曲旁的「＋」加入</p>
                  </div>
                ) : viewMode === 'grid' ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                    {songs.map((s) => (
                      <SongCard key={s.id} song={s} queue={songs} />
                    ))}
                  </div>
                ) : (
                  <PlaylistSongList songs={songs} onRemove={handleRemoveSong} onChange={() => setSongs((s) => [...s])} />
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-muted-foreground">
              <p>选择一个歌单查看详情</p>
            </div>
          )}
        </section>
      </div>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="新建歌单">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">名称</label>
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
              placeholder="例如：开车时听"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">描述（可选）</label>
            <input
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
              placeholder="副标题或简介"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>
              取消
            </Button>
            <Button type="submit" disabled={!newName.trim()}>
              <FolderPlus className="mr-1.5 h-4 w-4" />
              创建
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add songs from library into the currently selected playlist */}
      <AddSongsToPlaylistModal
        open={showAddSongs}
        playlistId={selected?.id ?? null}
        playlistName={selected?.name ?? ''}
        existingSongIds={existingSongIdSet}
        onClose={() => setShowAddSongs(false)}
        onAdded={() => {
          // Re-fetch songs for the currently selected playlist so the detail
          // list updates without a full page reload.
          if (!selected) return;
          let cancel = false;
          setLoadingSongs(true);
          api
            .get(`playlists/${selected.id}/songs`, { searchParams: { limit: '999', offset: '0' } })
            .json<{ songs?: Song[] }>()
            .then((data) => {
              if (!cancel) setSongs(data.songs || []);
            })
            .catch(() => {
              if (!cancel) setSongs([]);
            })
            .finally(() => !cancel && setLoadingSongs(false));
        }}
      />
    </div>
  );
}

// Reuse SongList but expose a per-row remove action
function PlaylistSongList({
  songs,
  onRemove,
  onChange,
}: {
  songs: Song[];
  onRemove: (id: number) => void;
  onChange: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="grid grid-cols-[16px_1fr_1fr_auto_40px] items-center gap-3 border-b border-border px-4 py-2.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <span>#</span>
        <span>标题</span>
        <span>专辑</span>
        <span>时长</span>
        <span></span>
      </div>
      <div className="divide-y divide-border/50">
        {songs.map((song, idx) => (
          <PlaylistRow
            key={song.id}
            song={song}
            idx={idx}
            queue={songs}
            onRemove={() => onRemove(song.id)}
            onChange={onChange}
          />
        ))}
      </div>
    </div>
  );
}

function PlaylistRow({
  song,
  idx,
  queue,
  onRemove,
}: {
  song: Song;
  idx: number;
  queue: Song[];
  onRemove: () => void;
  onChange: () => void;
}) {
  const play = usePlayerStore((s) => s.play);

  // Helper to get cover source with auth token
  const getCoverSrc = (s: Song): string => {
    return coverUrl((s as any).cover_url);
  };

  return (
    <div
      onDoubleClick={() => play(song as any, queue as any)}
      className="grid grid-cols-[16px_1fr_1fr_auto_40px] cursor-pointer items-center gap-3 px-4 py-2.5 text-sm hover:bg-card-hover"
    >
      <button onClick={() => play(song as any, queue as any)} className="text-muted-foreground hover:text-foreground">
        {idx < 9 ? <span className="inline-block w-4 text-center text-xs">{idx + 1}</span> : <Play className="h-3.5 w-3.5" />}
      </button>
      <div className="flex items-center gap-3 min-w-0">
        <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-muted">
          {getCoverSrc(song) ? (
            <img
              src={getCoverSrc(song)}
              alt={song.title}
              className="h-full w-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/20 to-pink-500/20">
              <Music2 className="h-4 w-4 text-primary" />
            </div>
          )}
        </div>
        <div className="min-w-0">
          <p className="truncate">{song.title}</p>
          <p className="truncate text-xs text-muted-foreground">{song.artist}</p>
        </div>
      </div>
      <p className="truncate text-muted-foreground">{song.album}</p>
      <span className="font-mono text-xs text-muted-foreground tabular-nums">
        {Math.floor(song.duration / 60)}:{String(Math.floor(song.duration % 60)).padStart(2, '0')}
      </span>
      <button
        onClick={onRemove}
        className="rounded p-1 text-muted-foreground hover:bg-destructive/20 hover:text-destructive"
        title="从歌单移除"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
