import { useState } from 'react';
import { X } from 'lucide-react';
import type { OnlinePlatform } from '@/types/online';
import { getDisabledPlatforms, togglePlatform } from '@/lib/onlinePlatforms';

interface Props {
  open: boolean;
  platforms: OnlinePlatform[];
  onClose: () => void;
}

/**
 * 管理平台 Modal - 用户可以勾选/取消勾选要喺搜索结果中隐藏嘅平台
 * 设置保存喺 localStorage, 跨 session 持久化
 */
export function DisablePlatformsModal({ open, platforms, onClose }: Props) {
  const [disabled, setDisabled] = useState<string[]>(() => getDisabledPlatforms());

  if (!open) return null;

  const handleToggle = (key: string) => {
    togglePlatform(key);
    setDisabled(getDisabledPlatforms()); // re-read after mutation
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-50"
      onClick={onClose}
    >
      <div
        className="bg-card rounded-lg p-6 w-full max-w-md space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">管理平台</h2>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
            aria-label="关闭"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-sm text-muted-foreground">
          取消勾选后，来自该平台的歌曲将不再出现在搜索结果中。
        </p>
        <div className="space-y-1 max-h-80 overflow-y-auto">
          {platforms.length === 0 && (
            <div className="text-sm text-muted-foreground text-center py-4">
              暂无可管理的平台
            </div>
          )}
          {platforms.map(p => (
            <label
              key={p.key}
              className="flex items-center gap-2 cursor-pointer p-2 hover:bg-muted/50 rounded"
            >
              <input
                type="checkbox"
                checked={!disabled.includes(p.key)}
                onChange={() => handleToggle(p.key)}
                className="w-4 h-4"
              />
              <span className="flex-1">{p.label}</span>
              {!p.enabled && (
                <span className="text-xs text-muted-foreground">（暂不可用）</span>
              )}
            </label>
          ))}
        </div>
        <button
          onClick={onClose}
          className="w-full px-4 py-2 rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
        >
          完成
        </button>
      </div>
    </div>
  );
}