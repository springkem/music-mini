import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { jspluginsApi } from '@/lib/api';
import { toast } from '@/stores/ui';

interface PluginGridInstallModalProps {
  open: boolean;
  onClose: () => void;
  onInstalled?: () => void;
}

export function PluginGridInstallModal({ open, onClose, onInstalled }: PluginGridInstallModalProps) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleInstall = async () => {
    if (!url.trim()) {
      setError('请输入插件 URL');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await jspluginsApi.install(url.trim());
      toast.success('安装成功');
      onClose();
      setUrl('');
      onInstalled?.();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '安装失败';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (!loading) {
      onClose();
      setUrl('');
      setError(null);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="录入音源插件" maxWidth="md">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          安装后可在「排行榜」「热门歌单」查看该插件内容
        </p>

        <div className="space-y-2">
          <label htmlFor="plugin-url" className="text-sm font-medium">
            插件 URL
          </label>
          <input
            id="plugin-url"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://xxx/plugin.js"
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            disabled={loading}
            onKeyDown={(e) => e.key === 'Enter' && handleInstall()}
          />
        </div>

        {error && (
          <p className="text-sm text-red-500">{error}</p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={handleClose}
            disabled={loading}
            className="rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleInstall}
            disabled={loading || !url.trim()}
            className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading ? '安装中...' : '安装'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
