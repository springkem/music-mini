import { create } from 'zustand';
import { recommendApi } from '@/lib/recommendApi';
import type {
  DailyPick,
  GuessPick,
  TopListGroup,
  RecommendSong,
  SheetGroup,
} from '@/types/recommend';

interface RecommendState {
  daily: DailyPick | null;
  guess: GuessPick | null;
  loading: boolean;

  // ── 排行榜 ──
  topLists: TopListGroup[];
  topListDetail: RecommendSong[];
  topListLoading: boolean;
  currentTopListId: string | null;

  // ── 热门歌单 ──
  sheetTags: SheetTagInfo[];
  sheetTagGroups: { plugin: string; data: SheetTagInfo[] }[];
  sheetsByTag: SheetGroup[];
  sheetsByTagLoading: boolean;
  currentSheetTag: string | null;

  fetchDaily: () => Promise<void>;
  fetchGuess: (uid: number) => Promise<void>;

  // ── 排行榜 actions ──
  fetchTopLists: () => Promise<void>;
  fetchTopListDetail: (pluginEntry: string, id: string, page?: number) => Promise<void>;

  // ── 热门歌单 actions ──
  fetchSheetTags: () => Promise<void>;
  fetchSheetsByTag: (tag: string) => Promise<void>;
}

/** Tag info 用嘅简单型 */
export interface SheetTagInfo {
  id: string;
  title: string;
  plugin: string;
}

export const useRecommend = create<RecommendState>((set) => ({
  daily: null,
  guess: null,
  loading: false,

  topLists: [],
  topListDetail: [],
  topListLoading: false,
  currentTopListId: null,

  sheetTags: [],
  sheetTagGroups: [],
  sheetsByTag: [],
  sheetsByTagLoading: false,
  currentSheetTag: null,

  fetchDaily: async () => {
    set({ loading: true });
    const daily = await recommendApi.getDaily();
    set({ daily, loading: false });
  },
  fetchGuess: async (uid) => {
    set({ loading: true });
    try {
      const guess = await recommendApi.getGuess(uid);
      set({ guess, loading: false });
    } catch (e) {
      console.warn('[recommend] fetchGuess failed, using empty:', e);
      set({ guess: null, loading: false });
    }
  },

  fetchTopLists: async () => {
    set({ topListLoading: true });
    try {
      const topLists = await recommendApi.getTopLists();
      // 正常情況 backend 返 [{plugin: '元力榜单', data: [...62]}, {plugin: '本地推荐', data: [...2]}]
      // 如果 backend fan-out 全部 plugin 都 invoke 失败, 会返 {data: []}
      if (topLists.length === 0) {
        console.info('[recommend] /toplists 返空 — 所有 plugin invoke 失败或注册为空');
      } else {
        console.info(`[recommend] /toplists 返 ${topLists.length} 个 plugin group:`, topLists.map(g => `${g.plugin}(${g.data.length})`).join(', '));
      }
      set({ topLists, topListLoading: false });
    } catch (e) {
      console.warn('[recommend] fetchTopLists failed:', e);
      set({ topLists: [], topListLoading: false });
    }
  },
  fetchTopListDetail: async (pluginEntry, id, page) => {
    set({ topListLoading: true, currentTopListId: id });
    try {
      const { musicList } = await recommendApi.getTopListDetail(pluginEntry, id, page);
      set({ topListDetail: musicList, topListLoading: false });
    } catch (e) {
      console.warn('[recommend] fetchTopListDetail failed:', e);
      set({ topListDetail: [], topListLoading: false });
    }
  },

  fetchSheetTags: async () => {
    try {
      const result = await recommendApi.getSheetTags();
      const groups = result.data;
      // 展平 all tags 用于快速查询
      const tags: SheetTagInfo[] = [];
      for (const g of groups) {
        for (const t of g.data) {
          tags.push(t);
        }
      }
      set({ sheetTagGroups: groups, sheetTags: tags });
    } catch (e) {
      console.warn('[recommend] fetchSheetTags failed:', e);
      set({ sheetTagGroups: [], sheetTags: [] });
    }
  },
  fetchSheetsByTag: async (tag) => {
    set({ sheetsByTagLoading: true, currentSheetTag: tag });
    try {
      const result = await recommendApi.getSheetsByTag(tag);
      set({ sheetsByTag: result.data, sheetsByTagLoading: false });
    } catch (e) {
      console.warn('[recommend] fetchSheetsByTag failed:', e);
      set({ sheetsByTag: [], sheetsByTagLoading: false });
    }
  },
}));
