import { create } from 'zustand';
import { onlineApi } from '@/lib/api';
import type { OnlineTask, OnlineSong } from '@/types/online';

interface OnlineStore {
  tasks: OnlineTask[];
  loading: boolean;
  pollTimer: ReturnType<typeof setInterval> | null;

  fetchTasks: () => Promise<void>;
  enqueueDownload: (item: OnlineSong) => Promise<string>;
  cancelTask: (id: string) => Promise<void>;
  addTask: (t: OnlineTask) => void;
  removeTask: (id: string) => void;
  startPolling: () => void;
  stopPolling: () => void;
}

export const useOnlineStore = create<OnlineStore>((set, get) => ({
  tasks: [],
  loading: false,
  pollTimer: null,

  fetchTasks: async () => {
    set({ loading: true });
    try {
      const r = await onlineApi.getTasks();
      set({ tasks: r.data, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  enqueueDownload: async (item) => {
    const { task_id } = await onlineApi.download(item);
    const newTask: OnlineTask = {
      task_id,
      item,
      status: 'pending',
      progress: 0,
      retry_count: 0,
      created_at: new Date().toISOString(),
    };
    set(s => ({ tasks: [newTask, ...s.tasks] }));
    return task_id;
  },

  cancelTask: async (id) => {
    await onlineApi.cancelTask(id);
    await get().fetchTasks();
  },

  addTask: (t) => set(s => ({ tasks: [t, ...s.tasks] })),

  removeTask: (id) => set(s => ({ tasks: s.tasks.filter(t => t.task_id !== id) })),

  startPolling: () => {
    if (get().pollTimer) return;
    const tick = async () => {
      const tasks = get().tasks;
      const active = tasks.filter(
        t => !['done', 'failed', 'cancelled'].includes(t.status),
      );
      if (active.length === 0) return;
      const updates = await Promise.allSettled(
        active.map(async t => {
          const updated = await onlineApi.getTask(t.task_id);
          return { id: t.task_id, task: updated };
        }),
      );
      for (const r of updates) {
        if (r.status === 'fulfilled') {
          const updated = r.value.task;
          set(s => ({
            tasks: s.tasks.map(t => (t.task_id === updated.task_id ? updated : t)),
          }));
          if (['done', 'failed', 'cancelled'].includes(updated.status)) {
            // Schedule removal after 30s grace period
            setTimeout(() => get().removeTask(updated.task_id), 30_000);
          }
        }
      }
    };
    tick(); // immediate first run
    const timer = setInterval(tick, 2_000);
    set({ pollTimer: timer });
  },

  stopPolling: () => {
    const t = get().pollTimer;
    if (t) clearInterval(t);
    set({ pollTimer: null });
  },
}));