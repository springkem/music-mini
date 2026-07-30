import { Loader2, CheckCircle2, XCircle, Trash2, Music } from 'lucide-react';
import { useOnlineStore } from '@/stores/online';
import type { OnlineTask } from '@/types/online';
import { cn } from '@/lib/utils';

interface Props {
  task: OnlineTask;
}

const statusLabel: Record<string, string> = {
  pending: '等待中',
  searching_source: '解析来源中',
  downloading: '下载中',
  writing_id3: '写元数据中',
  scanning: '入库中',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

export function DownloadTaskRow({ task }: Props) {
  const removeTask = useOnlineStore(s => s.removeTask);
  const cancelTask = useOnlineStore(s => s.cancelTask);

  const handleCancel = async () => {
    try {
      await cancelTask(task.task_id);
      removeTask(task.task_id);
    } catch {
      // ignore
    }
  };

  const isFinal = ['done', 'failed', 'cancelled'].includes(task.status);
  const isDone = task.status === 'done';
  const isFailed = task.status === 'failed';

  return (
    <div className="border border-border rounded-md p-3 flex gap-3">
      <div className="w-12 h-12 rounded bg-muted flex-shrink-0 overflow-hidden">
        {task.item.artwork ? (
          <img
            src={task.item.artwork}
            referrerPolicy="no-referrer"
            alt={task.item.title}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Music className="w-6 h-6 text-muted-foreground" />
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="font-medium truncate text-sm">{task.item.title}</div>
        <div className="text-xs text-muted-foreground truncate">{task.item.artist}</div>
        <div className="flex items-center gap-2 mt-1">
          {isFinal ? (
            isDone ? (
              <CheckCircle2 className="w-4 h-4 text-green-500" />
            ) : (
              <XCircle className="w-4 h-4 text-destructive" />
            )
          ) : (
            <Loader2 className="w-4 h-4 animate-spin" />
          )}
          <span
            className={cn(
              'text-xs',
              isDone && 'text-green-500',
              isFailed && 'text-destructive',
            )}
          >
            {statusLabel[task.status] || task.status}
          </span>
          {task.status === 'downloading' && (
            <span className="text-xs text-muted-foreground">{task.progress}%</span>
          )}
          {task.error && (
            <span className="text-xs text-destructive truncate" title={task.error}>
              {task.error.slice(0, 30)}
            </span>
          )}
        </div>
        {task.status === 'downloading' && (
          <div className="mt-1 h-1 bg-muted rounded overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-200"
              style={{ width: `${task.progress}%` }}
            />
          </div>
        )}
      </div>
      {!isFinal && (
        <button
          onClick={handleCancel}
          className="text-destructive p-1 self-start"
          title="取消下载"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      )}
      {isDone && task.song_id && (
        <a
          href="/"
          className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground self-center whitespace-nowrap"
        >
          → Library
        </a>
      )}
    </div>
  );
}