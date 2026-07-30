import { create } from 'zustand';

export interface Toast {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export type ThemeMode = 'dark' | 'light' | 'system';

interface UiState {
  toasts: Toast[];
  theme: ThemeMode;
  addToast: (type: Toast['type'], message: string) => void;
  removeToast: (id: number) => void;
  setTheme: (t: ThemeMode) => void;
  applyTheme: () => void;
}

let nextId = 1;

const STORAGE_KEY = 'mp_theme';

function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (raw === 'dark' || raw === 'light' || raw === 'system') return raw;
  return 'dark';
}

function effectiveMode(t: ThemeMode): 'dark' | 'light' {
  if (t === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'dark';
  }
  return t;
}

function applyToDOM(t: ThemeMode) {
  if (typeof document === 'undefined') return;
  const eff = effectiveMode(t);
  const root = document.documentElement;
  if (eff === 'light') {
    root.classList.add('light');
    root.classList.remove('dark');
  } else {
    root.classList.add('dark');
    root.classList.remove('light');
  }
  root.dataset.theme = eff;
}

export const useUiStore = create<UiState>((set, get) => ({
  toasts: [],
  theme: readStoredTheme(),

  addToast: (type, message) => {
    const id = nextId++;
    set((s) => ({ toasts: [...s.toasts, { id, type, message }] }));
  },

  removeToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setTheme: (t) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, t);
    }
    set({ theme: t });
    applyToDOM(t);
  },

  applyTheme: () => {
    applyToDOM(get().theme);
  },
}));

// 启动时立刻应用一次（同步 DOM 与 store）
if (typeof window !== 'undefined') {
  applyToDOM(readStoredTheme());
  // 监听系统主题变化
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (useUiStore.getState().theme === 'system') {
      applyToDOM('system');
    }
  };
  if (mq.addEventListener) {
    mq.addEventListener('change', onChange);
  } else if ((mq as any).addListener) {
    (mq as any).addListener(onChange);
  }
}

export const toast = {
  success: (msg: string) => useUiStore.getState().addToast('success', msg),
  error: (msg: string) => useUiStore.getState().addToast('error', msg),
  info: (msg: string) => useUiStore.getState().addToast('info', msg),
};