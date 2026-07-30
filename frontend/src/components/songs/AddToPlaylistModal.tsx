import { useEffect, useState } from 'react';
import { Plus, ListMusic, Loader2 } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toast } from '@/stores/ui';
import { usePlaylistsStore } from '@/stores/playlists';
import api from '@/lib/api';

const MAX_SONGS = 100;
const MAX_PLAYLISTS = 5;

interface Props {
  open: boolean;
  songIds: number[];
  onClose: () => void;
  onDone: () => void;
}

export function AddToPlaylistModal({ open, songIds, onClose, onDone }: Props) {
  const { playlists, fetchPlaylists } = usePlaylistsStore();
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (open) {
      fetchPlaylists();
    }
  }, [open, fetchPlaylists]);

  const overLimit = songIds.length > MAX_SONGS;
  const safeSongIds = songIds.slice(0, MAX_SONGS);

  async function handleAdd(playlistId: number, name: string) {
    setLoading(true);
    try {
      await api.post(`playlists/${playlistId}/songs`, { json: { song_ids: safeSongIds } });
      toast.success(`已加入 ${safeSongIds.length} 首到「${name}」`);
      onDone();
      onClose();
    } catch (e: any) {
      toast.error('加入失败: ' + (e.message || '未知错误'));
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    const name = newName.trim();
    if (!name) {
      toast.error('请输入歌单名');
      return;
    }
    setCreating(true);
    try {
      const created = await api
        .post('playlists', { json: { name, description: '' } })
        .json<{ id: number }>();
      await api.post(`playlists/${created.id}/songs`, { json: { song_ids: safeSongIds } });
      toast.success(`已创建「${name}」并加入 ${safeSongIds.length} 首`);
      onDone();
      onClose();
    } catch (e: any) {
      toast.error('创建失败: ' + (e.message || '未知错误'));
    } finally {
      setCreating(false);
      setNewName('');
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`将 ${songIds.length} 首歌加入歌单`} maxWidth="md">
      <div className="space-y-4">
        {overLimit && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            单次最多加入 {MAX_SONGS} 首，已自动截取前 {MAX_SONGS} 首。
          </div>
        )}

        <div className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="新建歌单并加入…"
            disabled={creating || loading}
            className="flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
          />
          <Button onClick={handleCreate} disabled={creating || loading || !newName.trim()}>
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            新建并加入
          </Button>
        </div>

        <div>
          <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">或选择现有歌单</p>
          {playlists.length === 0 ? (
            <div className="rounded-md border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
              <ListMusic className="mx-auto mb-2 h-8 w-8 opacity-50" />
              <p>暂无歌单，请喺上面新建</p>
            </div>
          ) : (
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {playlists.slice(0, MAX_PLAYLISTS + 10).map((pl) => (
                <button
                  key={pl.id}
                  disabled={loading || creating}
                  onClick={() => handleAdd(pl.id, pl.name)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-md border border-transparent px-3 py-2 text-left transition-colors hover:border-border hover:bg-accent disabled:opacity-50'
                  )}
                >
                  <ListMusic className="h-4 w-4 text-muted-foreground" />
                  <span className="flex-1 truncate text-sm">{pl.name}</span>
                  <span className="text-xs text-muted-foreground">{pl.song_count ?? 0} 首</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}