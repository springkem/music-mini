export type Lang = 'zh' | 'en' | 'ja' | 'ko' | 'other';

export interface RecommendSong {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  artwork?: string;
  source: 'local' | 'online';
  url?: string;
  platform?: string;
  language: Lang;
  tags?: string[];
  release_date?: number;
  hot_score?: number;
  _streamUrl?: string;
  _streamExpiresAt?: number;
  _reasons?: string[];
  _isNewRelease?: 'brand_new' | 'fresh' | 'recent' | 'old' | 'unknown';
}

/** 排行榜项 */
export interface TopListItem {
  id: string;
  title: string;
  cover?: string;
  description?: string;
  /** backend 实际返嘅字段名: desc（即「数据来源」） */
  desc?: string;
  /** 来源标记（如 netease/itunes-hk） */
  source?: string;
  /** 插件 entry path (UI 显示用，对应 backend p.EntryPath) */
  plugin?: string;
}

/** 排行榜分组 */
export interface TopListGroup {
  /** backend plugin name (e.g. 碳酸氢钠, 本地推荐) */
  plugin: string;
  /** 旧字段名，向后兼容 */
  title?: string;
  data: TopListItem[];
}

/** 歌单标签（热门歌单) */
export interface SheetTag {
  id: string;
  title: string;
  plugin: string;
}

/** 歌单项 (热门歌单) */
export interface SheetItem {
  id: string;
  title: string;
  desc?: string;
  pic?: string;
  artist?: string;
  source?: string;
  plugin: string;
}

/** 歌单分组（按 plugin) */
export interface SheetGroup {
  plugin: string;
  /** backend 喺 aggregated handler 加嘅 entry_path (用于 /sheet/{entry}/{id} detail)。
   *  老 fallback / sheetTags 数据可能冇呢个字段，onClick 时 fallback 用 plugin 名字。 */
  pluginEntry?: string;
  data: SheetItem[];
}

export interface DailyPick {
  date: string;
  buckets: { zh: RecommendSong[]; en: RecommendSong[]; ja: RecommendSong[]; ko: RecommendSong[]; other: RecommendSong[] };
  total: number;
  source_mix: { local: number; online: number };
  is_degraded: boolean;
}

export interface GuessPick {
  songs: RecommendSong[];
  total: number;
  cold_start_level: 1 | 2 | 3;
}
