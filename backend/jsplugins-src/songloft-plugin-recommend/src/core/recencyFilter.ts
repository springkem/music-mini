/// <reference types="@songloft/plugin-sdk" />
// core/recencyFilter.ts — 新歌过滤（§3.6.3）
// 三级新歌定义 + 70% 配额保证

import type { TrendingSong, RecencyLevel } from './types';

const RECENCY_CONFIG = {
  BRAND_NEW: 7,    // 过去 7 日
  FRESH: 30,       // 过去 30 日
  RECENT: 90,      // 过去 90 日
  DAILY_NEW_RATIO: 0.7,  // 每日 16 首中至少 70% 系新歌
};

/**
 * 判断新歌等级
 */
export function isNewRelease(song: TrendingSong): RecencyLevel {
  if (!song.release_date) return 'unknown';
  const ageDays = (Date.now() - song.release_date) / 86400000;
  if (ageDays <= RECENCY_CONFIG.BRAND_NEW)  return 'brand_new';
  if (ageDays <= RECENCY_CONFIG.FRESH)     return 'fresh';
  if (ageDays <= RECENCY_CONFIG.RECENT)    return 'recent';
  return 'old';
}

/**
 * 每日推荐专用 filter — 70% 配额保证过去 30 日新歌
 */
export function filterForDailyPick(songs: TrendingSong[]): TrendingSong[] {
  // 排序：newness 优先
  const sorted = [...songs].sort((a, b) => {
    return newnessWeight(isNewRelease(b)) - newnessWeight(isNewRelease(a));
  });

  // 至少 11 首新歌（16 × 70%）
  const newOnes = sorted.filter(s => {
    const n = isNewRelease(s);
    return n === 'brand_new' || n === 'fresh';
  });
  const otherOnes = sorted.filter(s => {
    const n = isNewRelease(s);
    return n !== 'brand_new' && n !== 'fresh';
  });

  return [...newOnes.slice(0, 11), ...otherOnes.slice(0, 5)];
}

function newnessWeight(level: RecencyLevel): number {
  return { brand_new: 4, fresh: 3, recent: 2, unknown: 1, old: 0 }[level];
}

/**
 * 检查新歌配额是否达标
 */
export function checkNewRatio(songs: TrendingSong[]): {
  ratio: number;
  pass: boolean;
  required: number;
} {
  const newCount = songs.filter(s => {
    const n = isNewRelease(s);
    return n === 'brand_new' || n === 'fresh';
  }).length;
  const ratio = songs.length > 0 ? newCount / songs.length : 0;
  return {
    ratio,
    pass: ratio >= RECENCY_CONFIG.DAILY_NEW_RATIO,
    required: RECENCY_CONFIG.DAILY_NEW_RATIO,
  };
}
