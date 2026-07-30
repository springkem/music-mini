import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Edit2, Disc3, Loader2 } from 'lucide-react';
import { albumsApi } from '@/lib/api';
import { coverUrl } from '@/lib/cover';
import { Modal } from '@/components/common/Modal';
import { SongList } from '@/components/songs/SongList';
import { Button } from '@/components/ui/button';
import { toast } from '@/stores/ui';
import { cn } from '@/lib/utils';
import type { Album } from '@/types/album';
import type { Song } from '@/types/song';

export default function AlbumDetailPage() {
  const { name: rawName } = useParams<{ name: string }>();
  const name = decodeURIComponent(rawName || '');
  const navigate = useNavigate();

  const [album, setAlbum] = useState<Album | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  useEffect(() => {
    if (!name) return;
    let cancelled = false;
    setLoading(true);
    albumsApi
      .get(name)
      .then((data) => {
        if (!cancelled) {
          setAlbum(data.album);
          setSongs(data.songs || []);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e?.message || '加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [name]);

  async function handleRename() {
    const newName = renameValue.trim();
    if (!newName || newName === name) {
      toast.error('请输入新专辑名');
      return;
    }
    setRenaming(true);
    try {
      const res = await albumsApi.rename(name, newName);
      toast.success(`已改名，影响 ${res.affected_songs} 首歌`);
      setRenameOpen(false);
      navigate(`/albums/${encodeURIComponent(newName)}`, { replace: true });
    } catch (e: any) {
      const msg = e?.message || '改名失败';
      if (msg.includes('409') || msg.includes('conflict')) {
        toast.error('已存在同名专辑');
      } else {
        toast.error(msg);
      }
    } finally {
      setRenaming(false);
    }
  }

  if (loading && !album) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !album) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => navigate('/albums')}>
          <ArrowLeft className="mr-2 h-4 w-4" /> 返回专辑列表
        </Button>
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-center text-sm text-destructive">
          {error || '专辑不存在'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => navigate('/albums')}>
        <ArrowLeft className="mr-2 h-4 w-4" /> 返回专辑列表
      </Button>

      <header className="flex flex-col gap-6 sm:flex-row sm:items-end">
        <div className="relative aspect-square w-48 shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-primary/20 to-pink-500/20 shadow-lg">
          {album.cover_url ? (
            <img
              src={coverUrl(album.cover_url)}
              alt={album.name}
              className="h-full w-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.opacity = '0';
              }}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center">
              <Disc3 className="h-20 w-20 text-muted-foreground opacity-50" />
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">专辑</p>
          <h1
            className={cn(
              'text-3xl font-bold leading-tight',
              'cursor-text select-text'
            )}
            title="双击改名"
            onDoubleClick={() => {
              setRenameValue(album.name);
              setRenameOpen(true);
            }}
          >
            {album.name}
          </h1>
          {album.artists.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {album.artists.map((a) => (
                <button
                  key={a}
                  onClick={() => navigate(`/artists`)}
                  className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground"
                  title={`查看歌手「${a}」`}
                >
                  {a}
                </button>
              ))}
            </div>
          )}
          <p className="text-sm text-muted-foreground">{album.song_count} 首</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setRenameValue(album.name);
              setRenameOpen(true);
            }}
          >
            <Edit2 className="mr-2 h-3.5 w-3.5" /> 重命名专辑
          </Button>
        </div>
      </header>

      <div>
        <h2 className="mb-3 text-sm font-medium text-muted-foreground">歌曲列表</h2>
        {songs.length === 0 ? (
          <p className="rounded-md border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
            呢张专辑入面冇歌
          </p>
        ) : (
          <SongList songs={songs} />
        )}
      </div>

      <Modal
        open={renameOpen}
        onClose={() => !renaming && setRenameOpen(false)}
        title={`重命名专辑「${album.name}」`}
        maxWidth="md"
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">新专辑名</label>
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRename();
                if (e.key === 'Escape') !renaming && setRenameOpen(false);
              }}
              autoFocus
              disabled={renaming}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none disabled:opacity-50"
              placeholder="输入新专辑名"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              改名会影响呢张专辑入面全部 {album.song_count} 首歌
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRenameOpen(false)} disabled={renaming}>
              取消
            </Button>
            <Button onClick={handleRename} disabled={renaming || !renameValue.trim() || renameValue.trim() === album.name}>
              {renaming ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {renaming ? '处理中…' : '保存'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}