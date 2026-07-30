// core/guessAlgo.ts — 猜你喜欢算法（§4）
// v0.3.7: 改用 class 而非 function，esbuild 才会正确 export

import type { GuessPick } from './types';
import type { PoolManager } from './poolManager';
import type { StreamCache } from './streamCache';

export class GuessAlgo {
  pool: PoolManager;
  cache: StreamCache;

  constructor(pool: PoolManager, cache: StreamCache) {
    this.pool = pool;
    this.cache = cache;
  }

  async generate(uid: number, abGroup?: string): Promise<GuessPick> {
    return {
      songs: [],
      total: 0,
      cold_start_level: 1,
      generated_at: Date.now(),
      ab_group: abGroup,
    };
  }
}
