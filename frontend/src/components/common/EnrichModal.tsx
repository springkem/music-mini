import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/button";
import { Loader2, X, CheckCircle2, XCircle } from "lucide-react";
import { enrichApi } from "@/lib/api";

interface EnrichModalProps {
  taskId: string | null;
  open: boolean;
  onClose: () => void;
  onComplete?: () => void;
}

export function EnrichModal({ taskId, open, onClose, onComplete }: EnrichModalProps) {
  const [task, setTask] = useState<any>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open || !taskId) return;

    const poll = async () => {
      try {
        const data = await enrichApi.getTask(taskId);
        setTask(data);
        if (data.status !== "running" && data.status !== "pending") {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          if (onComplete) onComplete();
        }
      } catch (err) {
        console.error("Enrich poll error", err);
      }
    };

    poll();
    pollRef.current = window.setInterval(poll, 1000);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [open, taskId]);

  const handleCancel = async () => {
    if (!taskId) return;
    try {
      await enrichApi.cancelTask(taskId);
      onClose();
    } catch (err) {
      console.error("Cancel failed", err);
    }
  };

  const total = task?.total ?? 0;
  const completed = task?.completed ?? 0;
  const failed = task?.failed ?? 0;
  const progress = total > 0 ? Math.round(((completed + failed) / total) * 100) : 0;
  const isRunning = task?.status === "running" || task?.status === "pending";

  return (
    <Modal
      open={open}
      onClose={isRunning ? () => {} : onClose}
      title="补全封面/歌词"
    >
      <div className="space-y-4">
        {/* 进度条 */}
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">进度</span>
            <span className="font-medium">{progress}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-muted">
            <div
              className="h-2 rounded-full bg-primary transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {/* 当前处理歌曲 */}
        {task?.current_song && isRunning && (
          <p className="truncate text-sm text-muted-foreground">
            <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
            正在处理: {task.current_song}
          </p>
        )}

        {/* 统计 */}
        <div className="flex gap-4 text-xs">
          <span className="flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 text-green-500" />
            成功: {completed}
          </span>
          <span className="flex items-center gap-1">
            <XCircle className="h-3 w-3 text-red-500" />
            失败: {failed}
          </span>
          <span>总数: {total}</span>
        </div>

        {/* 状态提示 */}
        {task?.status === "completed" && (
          <p className="text-sm text-green-600">✅ 补全完成！</p>
        )}
        {task?.status === "cancelled" && (
          <p className="text-sm text-yellow-600">已取消</p>
        )}
        {task?.status === "failed" && (
          <p className="text-sm text-red-500">任务失败</p>
        )}
      </div>

      {/* 按钮 */}
      <div className="mt-4 flex justify-end gap-2">
        {isRunning ? (
          <Button variant="outline" onClick={handleCancel}>
            <X className="mr-2 h-4 w-4" />
            取消任务
          </Button>
        ) : (
          <Button onClick={onClose}>
            关闭
          </Button>
        )}
      </div>
    </Modal>
  );
}
