import { useEffect, useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/ui/button';
import { virtualArtistsApi } from '@/lib/api';
import type { VirtualArtist } from '@/types/virtualArtist';

// Must stay in sync with backend services.PlaceholderArtists and
// frontend pages/Artists.tsx PLACEHOLDER_ARTISTS.
const PLACEHOLDER_NAMES = ['歌曲', 'Unknown Artist', '未知歌手', '未知艺术家'];

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (va: VirtualArtist) => void;
}

export function CreateVirtualArtistModal({ open, onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName('');
      setError(null);
    }
  }, [open]);

  const trimmed = name.trim();
  const isPlaceholder = PLACEHOLDER_NAMES.includes(trimmed);
  const isValid = trimmed.length > 0 && trimmed.length <= 100 && !isPlaceholder;

  const handleSubmit = async () => {
    if (!isValid || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const va = await virtualArtistsApi.create(trimmed);
      onCreated(va);
    } catch (e: any) {
      const status = e?.response?.status;
      const code = e?.response?.data?.code;
      if (status === 409) setError('该歌手名已存在');
      else if (status === 422 && code === 'name_reserved') setError('该名字是占位符，请使用其他名字');
      else if (status === 422) setError('名字无效（须 1-100 字符）');
      else setError(e?.message || '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="创建虚拟歌手" maxWidth="md">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          虚拟歌手不依赖任何歌曲。创建后您可上传封面；后续在音乐库中为歌曲 ID3 tag
          artist =「{trimmed || '新歌手名'}」时，该歌手将自动关联歌曲。
        </p>
        <div>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isValid && !submitting) handleSubmit();
            }}
            placeholder="新歌手名"
            maxLength={100}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {trimmed.length}/100 字符
          </p>
          {isPlaceholder && trimmed.length > 0 && (
            <p className="mt-1 text-xs text-destructive">该名字是占位符，请使用其他名字</p>
          )}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={!isValid || submitting}>
            {submitting ? '创建中…' : '创建'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
