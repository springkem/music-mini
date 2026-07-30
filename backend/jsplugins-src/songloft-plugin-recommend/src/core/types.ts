/// <reference types="@songloft/plugin-sdk" />
// core/types.ts — 全局类型定义
// 详细设计见 recommend 插件内部设计文档 §三

export type Lang = 'zh' | 'en' | 'ja' | 'ko' | 'other';
export type RecencyLevel = 'brand_new' | 'fresh' | 'recent' | 'old' | 'unknown';

// 单首歌（推荐系统统一格式）
export interface RecommendSong {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;           // 秒
  artwork?: string;

  // 来源
  source: 'local' | 'online';
  platform?: string;          // online: qqmusic/netease/kugou/kuwo
  source_chart?: string;      // trending: 'qq_peak' | 'netease_soar' | ...
  raw?: Record<string, any>;  // online: 原始 search 响应项 (含 url 等 xiaomusic 需要嘅字段)；调 /online/play 时必备

  // 语言 + 标签
  language: Lang;
  tags?: string[];

  // 时间
  release_date?: number;      // unix ms
  discovered_at?: number;     // 搜刮时间

  // 评分
  hot_score?: number;         // 0-100
  trend_rank?: number;        // 榜单排名

  // 推荐系统专用（运行时）
  _streamUrl?: string;        // 已 prefetch
  _streamExpiresAt?: number;
  _reasons?: string[];        // 推荐解释
  _isNewRelease?: RecencyLevel;
  _lastRecAt?: number;        // 上次推荐时间（冷却用）
}

// 每日推荐返回结构
export interface DailyPick {
  date: string;                // YYYY-MM-DD
  buckets: {
    zh: RecommendSong[];       // 4 首
    en: RecommendSong[];       // 4 首
    ja: RecommendSong[];       // 3 首
    ko: RecommendSong[];       // 3 首
    other: RecommendSong[];    // 2 首
  };
  total: number;               // 16
  source_mix: { local: number; online: number };
  generated_at: number;
  is_degraded: boolean;
  degraded_reasons?: string[];
}

// 猜你喜欢返回结构
export interface GuessPick {
  songs: RecommendSong[];
  total: number;               // 20
  cold_start_level: 1 | 2 | 3;
  generated_at: number;
  ab_group?: string;
}

// 7 日推荐历史
export interface PickHistory {
  history: Record<string, DailyPick>;
}

// 用户偏好
export interface UserPref {
  uid: number;
  tag_dist: Record<string, number>;
  artist_dist: Record<string, number>;
  lang_dist: Record<Lang, number>;
  last_updated: number;
  total_plays: number;
  onboarding_done: boolean;
  preferred_langs: Lang[];
  preferred_scenes: string[];
}

// 协同过滤相似度记录
export interface SongSimilarity {
  keyA: string;
  keyB: string;
  score: number;              // 0-1
  reason: string;
  ts: number;
}

// KV 存储值（带过期）
export interface StoredValue<T> {
  v: T;
  expires_at: number;          // unix ms，0 = 永不过期
}

// 平台热搜榜单配置
export interface ChartConfig {
  name: string;                // 'peak' | 'new_songs' | 'hot' | 'soar' | 'billboard' | ...
  keyword: string;             // 搜刮关键词
  langs: Lang[];
}

// Trending 搜刮结果（附加元数据嘅 RecommendSong）
export interface TrendingSong extends RecommendSong {
  source_platform: string;
  source_chart: string;
  discovered_at: number;
}

// 监控指标
export interface TrendingMetrics {
  charts_fetched: number;
  songs_discovered: number;
  avg_chart_size: number;
  fetch_errors: number;
  brand_new_ratio: number;
  fresh_ratio: number;
  avg_release_age_days: number;
  platforms_active: number;
  platforms_failed: string[];
}

export interface DailyMetrics {
  date: string;
  daily_views: number;
  daily_plays: number;
  daily_completions: number;
  daily_skips: number;
  guess_views: number;
  guess_plays: number;
  guess_completions: number;
  guess_skips: number;
  collect_count: number;
  negative_count: number;
  cache_hit_rate: number;
  avg_generation_time: number;
  pool_size: { by_lang: Record<Lang, number> };
  degraded: boolean;
}
