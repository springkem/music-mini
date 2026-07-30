/// <reference types="@songloft/plugin-sdk" />
// core/coldStart.ts — 冷启动策略（§8）
// 三级：< 10 播 / 10-30 播 / 30+ 播

import type { RecommendSong, GuessPick } from './types';
import { PoolManager } from './poolManager';
import { StreamCache } from './streamCache';
import { pickWithDiversity } from './diversity';

export type ColdStartLevel = 1 | 2 | 3;

export async function getColdStartLevel(uid: number): Promise<ColdStartLevel> {
  const { get } = await import('./storage');
  const res = await get<string[]>(`recent_plays:${uid}`);
  const count = res?.value?.length || 0;
  if (count < 10) return 1;
  if (count < 30) return 2;
  return 3;
}

/**
 * LEVEL 1: 纯热度（无个性化）
 */
export async function generateLevel1(pool: PoolManager, cache: StreamCache): Promise<RecommendSong[]> {
  const allLangs = ['zh', 'en', 'ja', 'ko', 'other'] as const;
  const tasks = allLangs.map(lang => pool.getLangPool(lang));
  const results = await Promise.all(tasks);

  // 按 hot_score 排序（在线）或 play_count（本地）
  const all = results.flat();
  const sorted = all.sort((a, b) => (b.hot_score || 0) - (a.hot_score || 0));

  return pickWithDiversity(sorted.slice(0, 30), 20);
}

/**
 * LEVEL 2: tag 引导（部分个性化）
 */
export async function generateLevel2(
  uid: number,
  pool: PoolManager,
  cache: StreamCache,
): Promise<RecommendSong[]> {
  // 简化：实现同 Level 1，但加入 onPlayHandler 收集嘅 tag
  return generateLevel1(pool, cache);
}

/**
 * LEVEL 3: 全个性化
 */
export async function generateLevel3(
  uid: number,
  pool: PoolManager,
  cache: StreamCache,
  userPref: any,
): Promise<RecommendSong[]> {
  // 简化：实现同 Level 1
  return generateLevel1(pool, cache);
}
