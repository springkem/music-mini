import { useState } from 'react';
import { Music2, Upload, Link2 } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { coverUrl } from '@/lib/cover';
import { artistCoversApi } from '@/lib/api';
import { toast } from '@/stores/ui';
import type { Song } from '@/types/song';

type TabKey = 'pick' | 'upload' | 'url';

interface Props {
  open: boolean;
  artistName: string;
  songs: Song[];
  currentCoverUrl?: string;
  hasCustomCover?: boolean;
  onClose: () => void;
  onSaved: (coverUrl: string) => void;
  onDeleted: () => void;
}

export function ArtistCoverModal({
  open,
  artistName,
  songs,
  currentCoverUrl,
  hasCustomCover,
  onClose,
  onSaved,
  onDeleted,
}: Props) {
  const [tab, setTab] = useState<TabKey>('pick');
  const [loading, setLoading] = useState(false);

  const candidates = songs.filter((s) => s.cover_url && s.cover_url.trim());

  return (
    <Modal open={open} onClose={onClose} title={`修改「${artistName}」封面`} maxWidth="2xl">
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/40 p-3">
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-md bg-gradient-to-br from-primary/20 to-pink-500/20">
            {currentCoverUrl ? (
              <img src={coverUrl(currentCoverUrl)} alt={artistName} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Music2 className="h-6 w-6 text-muted-foreground" />
              </div>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">当前封面</p>
            <p className="text-xs text-muted-foreground">
              {hasCustomCover ? '自定义封面' : '使用默认图标'}
            </p>
          </div>
          {hasCustomCover && (
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={async () => {
                if (!confirm(`确定删除「${artistName}」的自定义封面？`)) return;
                setLoading(true);
                try {
                  await artistCoversApi.delete(artistName);
                  toast.success('已删除');
                  onDeleted();
                  onClose();
                } catch (e: any) {
                  toast.error('删除失败: ' + (e.message || '未知错误'));
                } finally {
                  setLoading(false);
                }
              }}
            >
              恢复默认
            </Button>
          )}
        </div>

        <div className="flex border-b border-border">
          {(['pick', 'upload', 'url'] as TabKey[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                'flex-1 px-3 py-2 text-sm font-medium transition-colors',
                tab === t
                  ? 'border-b-2 border-primary text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t === 'pick' && '选用现有歌'}
              {t === 'upload' && '上传图片'}
              {t === 'url' && '输入 URL'}
            </button>
          ))}
        </div>

        {tab === 'pick' && (
          <PickTab
            songs={candidates}
            loading={loading}
            onPick={async (id) => {
              setLoading(true);
              try {
                const r = await artistCoversApi.setPick(artistName, id);
                toast.success('已选用封面');
                onSaved(r.cover_url);
                onClose();
              } catch (e: any) {
                toast.error('保存失败: ' + (e.message || '未知错误'));
              } finally {
                setLoading(false);
              }
            }}
          />
        )}

        {tab === 'upload' && (
          <UploadTab
            loading={loading}
            onUpload={async (file) => {
              setLoading(true);
              try {
                const r = await artistCoversApi.upload(artistName, file);
                toast.success('已上传');
                onSaved(r.cover_url);
                onClose();
              } catch (e: any) {
                toast.error('上传失败: ' + (e.message || '未知错误'));
              } finally {
                setLoading(false);
              }
            }}
          />
        )}

        {tab === 'url' && (
          <UrlTab
            loading={loading}
            onSubmit={async (url) => {
              setLoading(true);
              try {
                const r = await artistCoversApi.setUrl(artistName, url);
                toast.success('已设置');
                onSaved(r.cover_url);
                onClose();
              } catch (e: any) {
                toast.error('设置失败: ' + (e.message || '未知错误'));
              } finally {
                setLoading(false);
              }
            }}
          />
        )}
      </div>
    </Modal>
  );
}

function PickTab({
  songs,
  loading,
  onPick,
}: {
  songs: Song[];
  loading: boolean;
  onPick: (songId: number) => void;
}) {
  if (songs.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
        <Music2 className="mx-auto mb-2 h-8 w-8 opacity-50" />
        <p>呢位歌手嘅歌都冇封面</p>
        <p className="mt-1 text-xs">请用「上传图片」或「输入 URL」</p>
      </div>
    );
  }
  return (
    <div className="grid max-h-80 grid-cols-4 gap-2 overflow-y-auto p-1 sm:grid-cols-5 md:grid-cols-6">
      {songs.map((s) => (
        <button
          key={s.id}
          disabled={loading}
          onClick={() => onPick(s.id)}
          className="group flex flex-col items-center gap-1 rounded-md p-1 hover:bg-accent disabled:opacity-50"
          title={`选用《${s.title}》嘅封面`}
        >
          <div className="aspect-square w-full overflow-hidden rounded bg-gradient-to-br from-primary/20 to-pink-500/20">
            <img
              src={coverUrl(s.cover_url)}
              alt={s.title}
              className="h-full w-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.opacity = '0.3';
              }}
            />
          </div>
          <p className="line-clamp-1 w-full text-center text-xs">{s.title}</p>
        </button>
      ))}
    </div>
  );
}

function UploadTab({
  loading,
  onUpload,
}: {
  loading: boolean;
  onUpload: (file: File) => void;
}) {
  const [preview, setPreview] = useState<string>('');
  const [file, setFile] = useState<File | null>(null);

  return (
    <div className="space-y-3">
      <input
        type="file"
        accept="image/*"
        disabled={loading}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > 5 * 1024 * 1024) {
            toast.error('文件过大（最多 5MB）');
            return;
          }
          setFile(f);
          const reader = new FileReader();
          reader.onload = (ev) => setPreview(ev.target?.result as string);
          reader.readAsDataURL(f);
        }}
        className="block w-full text-sm text-foreground file:mr-3 file:rounded file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-sm"
      />
      {preview && (
        <div className="flex items-center gap-3 rounded-md border border-border p-2">
          <img src={preview} alt="预览" className="h-20 w-20 rounded object-cover" />
          <div className="flex-1 text-xs text-muted-foreground">
            <p>{file?.name}</p>
            <p>{file && (file.size / 1024).toFixed(1)} KB</p>
          </div>
        </div>
      )}
      <Button
        disabled={!file || loading}
        onClick={() => file && onUpload(file)}
        className="w-full"
      >
        <Upload className="mr-2 h-4 w-4" />
        上传并应用
      </Button>
    </div>
  );
}

function UrlTab({
  loading,
  onSubmit,
}: {
  loading: boolean;
  onSubmit: (url: string) => void;
}) {
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<string>('');

  return (
    <div className="space-y-3">
      <input
        type="url"
        value={url}
        disabled={loading}
        onChange={(e) => {
          setUrl(e.target.value);
          setPreview(e.target.value);
        }}
        placeholder="https://example.com/cover.jpg"
        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
      />
      {preview && (
        <div className="flex items-center gap-3 rounded-md border border-border p-2">
          <img
            src={preview}
            alt="预览"
            className="h-20 w-20 rounded object-cover"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.opacity = '0.3';
            }}
          />
          <div className="flex-1 text-xs text-muted-foreground">
            <Link2 className="mb-1 inline h-3 w-3" /> URL 预览（仅前端验证可见性）
          </div>
        </div>
      )}
      <Button
        disabled={!url.trim() || loading}
        onClick={() => onSubmit(url.trim())}
        className="w-full"
      >
        <Link2 className="mr-2 h-4 w-4" />
        应用 URL
      </Button>
    </div>
  );
}