/// <reference types="@songloft/plugin-sdk" />
// core/warmup.ts — 启动时预热（init 时调用）

import { getContext } from '../api/handlers';
import { get, set } from './storage';

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

/**
 * 启动时预热：
 * 1. 检查池状态，唔够 200 首就刷新
 * 2. 检查今日推荐，唔存在就预生成
 */
export async function warmupOnInit(): Promise<void> {
  try {
    const ctx = await getContext();
    const today = todayStr();

    // 1. 池状态
    const meta = await ctx.pool.getStatus();
    if (!meta || meta.total < 200) {
      songloft.log.info('[recommend] warmup: refreshing pool...');
      await ctx.pool.refreshAll();
    } else {
      songloft.log.info(`[recommend] warmup: pool ok (${meta.total} songs)`);
    }

    // 2. 今日推荐
    const dailyRes = await get<any>(`daily_pick:${today}`);
    if (!dailyRes) {
      songloft.log.info('[recommend] warmup: pre-generating daily pick...');
      const result = await ctx.daily.generate(today);
      await set(`daily_pick:${today}`, result, 24 * 60 * 60 * 1000);
      songloft.log.info(`[recommend] warmup: daily pick ready (${result.total} songs)`);
    } else {
      songloft.log.info('[recommend] warmup: daily pick already cached');
    }
  } catch (err) {
    songloft.log.warn(`[recommend] warmup error: ${err}`);
  }
}
