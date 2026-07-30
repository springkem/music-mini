/// <reference types="@songloft/plugin-sdk" />
// core/diversity.ts — 多样性选择（同歌手 ≤ 2）

import type { RecommendSong } from './types';

export interface QuotaConfig {
  zh: number;     // 4
  en: number;     // 4
  ja: number;     // 3
  ko: number;     // 3
  other: number;  // 2
}

export const DEFAULT_QUOTA: QuotaConfig = { zh: 4, en: 4, ja: 3, ko: 3, other: 2 };

/**
 * 多样性选择：同歌手不超过 2 首
 */
export function pickWithDiversity(
  candidates: RecommendSong[],
  count: number,
  artistLimit = 2,
): RecommendSong[] {
  const picked: RecommendSong[] = [];
  const artistCount = new Map<string, number>();

  for (const song of candidates) {
    if (picked.length >= count) break;
    const count = artistCount.get(song.artist) || 0;
    if (count >= artistLimit) continue;
    picked.push(song);
    artistCount.set(song.artist, count + 1);
  }

  return picked;
}

/**
 * 检查多样性规则
 */
export function validateDiversity(songs: RecommendSong[]): {
  ok: boolean;
  violations: string[];
} {
  const violations: string[] = [];
  const artistCount = new Map<string, number>();

  for (const s of songs) {
    const c = (artistCount.get(s.artist) || 0) + 1;
    artistCount.set(s.artist, c);
    if (c > 2) {
      violations.push(`歌手 ${s.artist} 出现 ${c} 次 (>2)`);
    }
  }

  return { ok: violations.length === 0, violations };
}
