/// <reference types="@songloft/plugin-sdk" />
// core/dailyAlgo.ts — 每日推荐算法（§3）
// v0.3.2: 最简版，无 storage 访问，纯内存

import type { RecommendSong, DailyPick, Lang } from './types';
import { PoolManager } from './poolManager';
import { StreamCache } from './streamCache';

const TOTAL = 16;

const QUOTA: Record<Lang, number> = {
  zh: 4, en: 4, ja: 3, ko: 3, other: 2,
};

export class DailyAlgo {
  private pool: PoolManager;
  private cache: StreamCache;

  constructor(pool: PoolManager, cache: StreamCache) {
    this.pool = pool;
    this.cache = cache;
  }

  async generate(today: string, uid = 0): Promise<DailyPick> {
    const startTime = Date.now();
    const buckets: DailyPick['buckets'] = { zh: [], en: [], ja: [], ko: [], other: [] };

    try {
      for (const lang of Object.keys(QUOTA) as Lang[]) {
        const quota = QUOTA[lang];
        const pool = await this.pool.getLangPool(lang);
        const shuffled = [...pool].sort(() => Math.random() - 0.5);
        buckets[lang] = shuffled.slice(0, Math.min(quota, pool.length));
      }

      const allPicked = Object.values(buckets).flat();
      if (allPicked.length < TOTAL) {
        // 从 zh 桶借
        const zhPool = await this.pool.getLangPool('zh');
        const alreadyInZh = new Set(buckets.zh.map(s => s.id));
        const extras = zhPool
          .filter(s => !alreadyInZh.has(s.id))
          .sort(() => Math.random() - 0.5)
          .slice(0, TOTAL - allPicked.length);
        buckets.zh.push(...extras);
      }

      const finalPicked = Object.values(buckets).flat();
      const sourceMix = {
        local: finalPicked.filter(s => s.source === 'local').length,
        online: finalPicked.filter(s => s.source === 'online').length,
      };

      const elapsed = Date.now() - startTime;
      songloft.log.info(`[recommend] dailyAlgo: ${finalPicked.length} songs in ${elapsed}ms`);

      return {
        date: today,
        buckets,
        total: finalPicked.length,
        source_mix: sourceMix,
        generated_at: Date.now(),
        is_degraded: finalPicked.length < TOTAL,
        degraded_reasons: finalPicked.length < TOTAL ? ['pool_low'] : undefined,
      };
    } catch (err) {
      songloft.log.error(`[recommend] dailyAlgo generate error: ${err}`);
      return {
        date: today,
        buckets: { zh: [], en: [], ja: [], ko: [], other: [] },
        total: 0,
        source_mix: { local: 0, online: 0 },
        generated_at: Date.now(),
        is_degraded: true,
        degraded_reasons: ['generate_error'],
      };
    }
  }

  async fallback(today: string): Promise<DailyPick> {
    try {
      const buckets: DailyPick['buckets'] = { zh: [], en: [], ja: [], ko: [], other: [] };
      const zhPool = await this.pool.getLangPool('zh');
      const shuffled = [...zhPool].sort(() => Math.random() - 0.5);
      buckets.zh = shuffled.slice(0, Math.min(16, zhPool.length));

      const finalPicked = Object.values(buckets).flat();
      return {
        date: today,
        buckets,
        total: finalPicked.length,
        source_mix: { local: finalPicked.filter(s => s.source === 'local').length, online: 0 },
        generated_at: Date.now(),
        is_degraded: finalPicked.length < 16,
        degraded_reasons: finalPicked.length < 16 ? ['fallback_partial'] : undefined,
      };
    } catch (err) {
      songloft.log.error(`[recommend] dailyAlgo fallback error: ${err}`);
      return {
        date: today,
        buckets: { zh: [], en: [], ja: [], ko: [], other: [] },
        total: 0,
        source_mix: { local: 0, online: 0 },
        generated_at: Date.now(),
        is_degraded: true,
        degraded_reasons: ['fallback_error'],
      };
    }
  }
}