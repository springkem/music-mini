import { create } from 'zustand';
import api from '@/lib/api';
import {
  setTokens,
  setUsername,
  setRole,
  clearTokens,
  getAccessToken,
  getUsername,
  getRole,
} from '@/lib/auth';

interface AuthState {
  isAuthenticated: boolean;
  username: string | null;
  role: string | null;
  loading: boolean;
  error: string | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

interface LoginResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  token_type?: string;
}

export const useAuthStore = create<AuthState>((set) => ({
  isAuthenticated: !!getAccessToken(),
  username: getUsername(),
  role: getRole(),
  loading: false,
  error: null,

  login: async (username, password) => {
    set({ loading: true, error: null });
    try {
      const tokens = await api
        .post('auth/login', { json: { username, password } })
        .json<LoginResponse>();

      setTokens(tokens.access_token, tokens.refresh_token);
      setUsername(username);

      // 从 JWT 中解析 role
      try {
        const payload = JSON.parse(atob(tokens.access_token.split('.')[1]));
        const role = payload.role || '';
        setRole(role);
        set({
          isAuthenticated: true,
          username,
          role,
          loading: false,
          error: null,
        });
      } catch {
        set({
          isAuthenticated: true,
          username,
          role: null,
          loading: false,
          error: null,
        });
      }
    } catch (err: any) {
      let msg = '登录失败';
      try {
        const body = await err.response?.json?.();
        msg = body?.detail || body?.error || msg;
      } catch {
        /* ignore */
      }
      set({ loading: false, error: msg });
      throw err;
    }
  },

  logout: async () => {
    try {
      await api.post('auth/logout');
    } catch {
      /* token may already be revoked — ignore */
    }
    clearTokens();
    set({ isAuthenticated: false, username: null, role: null });
  },

  clearError: () => set({ error: null }),
}));
