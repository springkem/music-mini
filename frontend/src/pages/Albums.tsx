import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Disc3, Loader2 } from 'lucide-react';
import { albumsApi } from '@/lib/api';
import { coverUrl } from '@/lib/cover';
import { Spinner } from '@/components/common/Spinner';
import { cn } from '@/lib/utils';
import type { Album } from '@/types/album';

export default function AlbumsPage() {
  const navigate = useNavigate();
  const [albums, setAlbums] = useState<Album[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    albumsApi
      .list()
      .then((data) => {
        if (!cancelled) setAlbums(data || []);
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
  }, []);

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold">专辑</h1>
        <p className="text-sm text-muted-foreground">
          音乐库中的所有专辑{albums.length > 0 ? ` · 共 ${albums.length} 张` : ''}
        </p>
      </header>

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <Spinner size={28} text="加载中…" />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-center text-sm text-destructive">
          {error}
        </div>
      ) : albums.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center text-sm text-muted-foreground">
          <Disc3 className="mb-3 h-10 w-10 opacity-50" />
          <p>暂无专辑</p>
          <p className="mt-1 text-xs">喺「音乐库」入面 enrich 歌曲之后会显示专辑</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {albums.map((a) => (
            <button
              key={a.name}
              onClick={() => navigate(`/albums/${encodeURIComponent(a.name)}`)}
              className={cn(
                'group flex flex-col gap-3 rounded-xl border border-border bg-card p-3 text-left transition hover:border-primary/40 hover:bg-card-hover'
              )}
            >
              <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-gradient-to-br from-primary/20 to-pink-500/20">
                {a.cover_url ? (
                  <img
                    src={coverUrl(a.cover_url)}
                    alt={a.name}
                    className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    loading="lazy"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.opacity = '0';
                    }}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Disc3 className="h-12 w-12 text-muted-foreground opacity-50" />
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold" title={a.name}>
                  {a.name || '未知专辑'}
                </p>
                {a.artists.length > 0 && (
                  <p className="mt-0.5 truncate text-xs text-muted-foreground" title={a.artists.join('、')}>
                    {a.artists.join('、')}
                  </p>
                )}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {a.song_count} 首
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {loading && albums.length > 0 && (
        <div className="flex items-center justify-center text-xs text-muted-foreground">
          <Loader2 className="mr-1 h-3 w-3 animate-spin" /> 刷新中
        </div>
      )}
    </div>
  );
}