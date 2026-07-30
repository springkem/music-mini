import type { DownloadTask } from '@/types/externalDownload';
import { cn } from '@/lib/utils';

interface Props {
  task: DownloadTask;
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onStop: (taskId: string) => void;
  onRestart: (taskId: string) => void;
  onDelete: (taskId: string) => void;
}

const statusLabel: Record<string, string> = {
  pending: '等待中',
  downloading: '下载中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
  stopped: '已停止',
};

const statusColor: Record<string, string> = {
  pending: 'text-muted-foreground',
  downloading: 'text-blue-500',
  paused: 'text-amber-500',
  completed: 'text-green-500',
  failed: 'text-destructive',
  stopped: 'text-muted-foreground',
};

const statusIcon: Record<string, string> = {
  pending: '⏳',
  downloading: '⬇️',
  paused: '⏸️',
  completed: '✅',
  failed: '❌',
  stopped: '⏹️',
};

export function DownloadTaskCard({
  task,
  onPause,
  onResume,
  onStop,
  onRestart,
  onDelete,
}: Props) {
  const icon = task.task_type === 'playlist' ? '📂' : '🎵';

  return (
    <div className="border border-border rounded-lg p-3 space-y-2">
      {/* 第一行：图标 + 名称 + 状态 */}
      <div className="flex items-center gap-2">
        <span className="text-lg">{icon}</span>
        <span className="flex-1 font-medium text-sm truncate">{task.name}</span>
        <span className={cn('text-xs font-medium', statusColor[task.status] || 'text-muted-foreground')}>
          {statusIcon[task.status] || ''} {statusLabel[task.status] || task.status}
        </span>
      </div>

      {/* 进度条 */}
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div
          className={cn(
            'h-full rounded-full transition-all duration-300',
            task.status === 'failed' ? 'bg-destructive' : 'bg-primary',
          )}
          style={{ width: `${task.progress}%` }}
        />
      </div>

      {/* 第三行：进度数字 + 当前歌曲 */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>{task.completed}/{task.total} · {task.progress}%</span>
        {task.current_song && (
          <span className="truncate">正在下载: {task.current_song}</span>
        )}
      </div>

      {/* 错误信息 */}
      {task.error && (
        <div className="text-xs text-destructive truncate">{task.error}</div>
      )}

      {/* 操作按钮 */}
      <div className="flex gap-2">
        {(task.status === 'pending' || task.status === 'downloading') && (
          <>
            <button
              className="text-xs px-2 py-1 rounded border hover:bg-muted"
              onClick={() => onPause(task.task_id)}
            >
              暂停
            </button>
            <button
              className="text-xs px-2 py-1 rounded border border-destructive text-destructive hover:bg-destructive/10"
              onClick={() => onStop(task.task_id)}
            >
              停止
            </button>
          </>
        )}
        {task.status === 'paused' && (
          <>
            <button
              className="text-xs px-2 py-1 rounded border hover:bg-muted"
              onClick={() => onResume(task.task_id)}
            >
              恢复
            </button>
            <button
              className="text-xs px-2 py-1 rounded border border-destructive text-destructive hover:bg-destructive/10"
              onClick={() => onStop(task.task_id)}
            >
              停止
            </button>
          </>
        )}
        {(task.status === 'completed' || task.status === 'failed' || task.status === 'stopped') && (
          <>
            <button
              className="text-xs px-2 py-1 rounded border hover:bg-muted"
              onClick={() => onRestart(task.task_id)}
            >
              重试
            </button>
            <button
              className="text-xs px-2 py-1 rounded border border-destructive text-destructive hover:bg-destructive/10"
              onClick={() => onDelete(task.task_id)}
            >
              删除
            </button>
          </>
        )}
      </div>
    </div>
  );
}