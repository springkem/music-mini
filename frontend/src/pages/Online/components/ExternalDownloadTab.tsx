import { useEffect, useState, useRef, useCallback } from 'react';
import { Loader2, Trash2, AlertCircle } from 'lucide-react';
import { externalDownloadApi } from '@/lib/api';
import type { DownloadTask } from '@/types/externalDownload';
import { DownloadTaskCard } from './DownloadTaskCard';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';

type FormType = 'playlist' | 'single';

const activeStatuses = ['pending', 'downloading', 'paused'];

export function ExternalDownloadTab() {
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [formType, setFormType] = useState<FormType>('playlist');

  // 外网下载表单
  const [playlistUrl, setPlaylistUrl] = useState('');
  const [playlistName, setPlaylistName] = useState('');

  // 单曲下载表单
  const [singleUrl, setSingleUrl] = useState('');
  const [singleName, setSingleName] = useState('');
  const [singlePlaylistName, setSinglePlaylistName] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // 清理确认弹窗
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  // 删除确认弹窗
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 拉取任务列表
  const fetchTasks = useCallback(async () => {
    try {
      const r = await externalDownloadApi.getProgress();
      setTasks(r.data || []);
      setError(null);
    } catch (e: any) {
      setError(e?.message || '获取任务列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  // 判断是否有活跃任务，调整 polling 频率
  useEffect(() => {
    const hasActive = tasks.some((t) => activeStatuses.includes(t.status));
    const interval = hasActive ? 2000 : 10000;

    pollRef.current = setTimeout(() => {
      fetchTasks();
    }, interval);

    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [tasks, fetchTasks]);

  // 首次加载
  useEffect(() => {
    setLoading(true);
    fetchTasks();
  }, [fetchTasks]);

  // 提交外网下载
  const handleSubmitPlaylist = async () => {
    if (!playlistUrl.trim() || !playlistName.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await externalDownloadApi.downloadPlaylist({
        url: playlistUrl.trim(),
        dirname: playlistName.trim(),
      });
      setPlaylistUrl('');
      setPlaylistName('');
      await fetchTasks();
    } catch (e: any) {
      setError(e?.message || '提交外网下载失败');
    } finally {
      setSubmitting(false);
    }
  };

  // 提交单曲下载
  const handleSubmitSingle = async () => {
    if (!singleUrl.trim() || !singleName.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await externalDownloadApi.downloadSingle({
        url: singleUrl.trim(),
        name: singleName.trim(),
        dirname: singlePlaylistName.trim() || undefined,
        playlist_name: singlePlaylistName.trim() || undefined,
      });
      setSingleUrl('');
      setSingleName('');
      setSinglePlaylistName('');
      await fetchTasks();
    } catch (e: any) {
      setError(e?.message || '提交单曲下载失败');
    } finally {
      setSubmitting(false);
    }
  };

  // 任务操作
  const handleAction = async (
    taskId: string,
    action: 'pause' | 'resume' | 'stop' | 'restart',
  ) => {
    try {
      await externalDownloadApi[action](taskId);
      await fetchTasks();
    } catch (e: any) {
      setError(e?.message || `操作失败: ${action}`);
    }
  };

  // 删除任务
  const handleDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await externalDownloadApi.delete(deleteId);
      setDeleteId(null);
      await fetchTasks();
    } catch (e: any) {
      setError(e?.message || '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  // 清理已完成
  const handleClearCompleted = async () => {
    setClearing(true);
    try {
      await externalDownloadApi.clearCompleted();
      setClearOpen(false);
      await fetchTasks();
    } catch (e: any) {
      setError(e?.message || '清理失败');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 表单类型切换 */}
      <div className="flex gap-2 border-b border-border">
        <button
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            formType === 'playlist'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
          onClick={() => setFormType('playlist')}
        >
          外网下载
        </button>
        <button
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            formType === 'single'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
          onClick={() => setFormType('single')}
        >
          单曲下载
        </button>
      </div>

      {/* 外网下载表单 */}
      {formType === 'playlist' && (
        <div className="space-y-3 p-4 border border-border rounded-lg bg-card">
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">歌单 URL</label>
            <input
              className="w-full px-3 py-2 rounded-md border bg-background text-sm"
              placeholder="粘贴 B站/YouTube 等视频链接"
              value={playlistUrl}
              onChange={(e) => setPlaylistUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSubmitPlaylist()}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">歌单名字</label>
            <input
              className="w-full px-3 py-2 rounded-md border bg-background text-sm"
              placeholder="给歌单起个名字（作为目录名）"
              value={playlistName}
              onChange={(e) => setPlaylistName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSubmitPlaylist()}
            />
          </div>
          <button
            className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50"
            onClick={handleSubmitPlaylist}
            disabled={submitting || !playlistUrl.trim() || !playlistName.trim()}
          >
            {submitting ? <Loader2 className="inline w-4 h-4 mr-1 animate-spin" /> : null}
            下载歌单
          </button>
        </div>
      )}

      {/* 单曲下载表单 */}
      {formType === 'single' && (
        <div className="space-y-3 p-4 border border-border rounded-lg bg-card">
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">歌曲 URL</label>
            <input
              className="w-full px-3 py-2 rounded-md border bg-background text-sm"
              placeholder="粘贴歌曲链接"
              value={singleUrl}
              onChange={(e) => setSingleUrl(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">歌曲名字</label>
            <input
              className="w-full px-3 py-2 rounded-md border bg-background text-sm"
              placeholder="歌曲名"
              value={singleName}
              onChange={(e) => setSingleName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-sm text-muted-foreground">归入歌单 (可选)</label>
            <input
              className="w-full px-3 py-2 rounded-md border bg-background text-sm"
              placeholder="留空则独立存储"
              value={singlePlaylistName}
              onChange={(e) => setSinglePlaylistName(e.target.value)}
            />
          </div>
          <button
            className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50"
            onClick={handleSubmitSingle}
            disabled={submitting || !singleUrl.trim() || !singleName.trim()}
          >
            {submitting ? <Loader2 className="inline w-4 h-4 mr-1 animate-spin" /> : null}
            下载单曲
          </button>
        </div>
      )}

      {/* 错误提示 */}
      {error && (
        <div className="flex items-center gap-2 text-destructive bg-destructive/10 p-3 rounded-md text-sm">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span className="flex-1">{error}</span>
          <button className="text-xs underline" onClick={() => setError(null)}>
            关闭
          </button>
        </div>
      )}

      {/* 任务列表 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">
            下载任务 ({tasks.length})
          </h3>
          {tasks.some((t) => ['completed', 'failed', 'stopped'].includes(t.status)) && (
            <button
              className="text-xs px-2 py-1 rounded border border-destructive text-destructive hover:bg-destructive/10 flex items-center gap-1"
              onClick={() => setClearOpen(true)}
            >
              <Trash2 className="w-3 h-3" />
              清理已完成
            </button>
          )}
        </div>

        {loading && tasks.length === 0 ? (
          <div className="text-center text-muted-foreground py-8">
            <Loader2 className="inline w-5 h-5 mr-2 animate-spin" />
            加载中…
          </div>
        ) : tasks.length === 0 ? (
          <div className="text-center text-muted-foreground py-12 text-sm">
            暂无下载任务，填写上方表单开始下载
          </div>
        ) : (
          <div className="space-y-2">
            {tasks.map((task) => (
              <DownloadTaskCard
                key={task.task_id}
                task={task}
                onPause={(id) => handleAction(id, 'pause')}
                onResume={(id) => handleAction(id, 'resume')}
                onStop={(id) => handleAction(id, 'stop')}
                onRestart={(id) => handleAction(id, 'restart')}
                onDelete={(id) => setDeleteId(id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* 清理已完成确认弹窗 */}
      <ConfirmDialog
        open={clearOpen}
        title="清理已完成任务"
        message="确定要清理所有已完成 / 失败 / 已停止的下载任务吗？"
        confirmText="清理"
        variant="destructive"
        loading={clearing}
        onConfirm={handleClearCompleted}
        onCancel={() => setClearOpen(false)}
      />

      {/* 删除任务确认弹窗 */}
      <ConfirmDialog
        open={deleteId !== null}
        title="删除任务"
        message="确定要删除这个下载任务吗？此操作不可撤销。"
        confirmText="删除"
        variant="destructive"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}