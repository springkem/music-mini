/// <reference types="@songloft/plugin-sdk" />
// lifecycle/init.ts — 插件初始化 + 定时任务（v0.2 完整版）

import { cleanupExpired } from '../core/storage';
import { onPlayEvent } from './onPlayHandler';
import { warmupOnInit } from '../core/warmup';

let intervals: ReturnType<typeof setInterval>[] = [];
let lastRefreshDate = '';

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

/**
 * 主入口：插件初始化
 */
export async function onInit(): Promise<void> {
  songloft.log.info('[recommend] 插件初始化开始 (v0.2.0)');

  // 1. 注册播放事件订阅
  songloft.events.onPlayEvent(onPlayEvent);

  // 2. 启动 6 个定时器
  intervals = [
    setInterval(checkDailyRefresh, 60 * 60 * 1000),
    setInterval(refreshPoolTick, 6 * 60 * 60 * 1000),
    setInterval(cleanupTick, 10 * 60 * 1000),
    setInterval(collectMetricsTick, 60 * 60 * 1000),
    setInterval(rebuildSimilarityTick, 24 * 60 * 60 * 1000),
    setInterval(prunePlayLogsTick, 24 * 60 * 60 * 1000),
  ];

  // 3. Background warmup（不 await，避免 10s wall-clock timeout）
  warmupOnInit()
    .then(() => songloft.log.info('[recommend] background warmup done'))
    .catch(err => songloft.log.warn(`[recommend] background warmup failed: ${err}`));
  lastRefreshDate = todayStr();

  songloft.log.info(`[recommend] 插件初始化完成 (${intervals.length} 个定时器，warmup 后台跑)`);
}

/**
 * 清理：插件卸载时调用
 */
export function onUnload(): void {
  songloft.events.offPlayEvent();
  for (const t of intervals) clearInterval(t);
  intervals = [];
  songloft.log.info('[recommend] 插件已卸载');
}

// ========== 定时任务实现 ==========

async function checkDailyRefresh(): Promise<void> {
  try {
    const today = todayStr();
    if (today === lastRefreshDate) return;  // 同日，唔做嘢
    lastRefreshDate = today;

    songloft.log.info(`[recommend] 跨日检测: ${today}，重新生成每日推荐`);
    const { getContext } = await import('../api/handlers');
    const { set } = await import('../core/storage');
    const ctx = await getContext();
    const result = await ctx.daily.generate(today);
    await set(`daily_pick:${today}`, result, 24 * 60 * 60 * 1000);
    songloft.log.info(`[recommend] 每日推荐已更新 (${result.total} 首)`);
  } catch (err) {
    songloft.log.warn(`[recommend] checkDailyRefresh error: ${err}`);
  }
}

async function refreshPoolTick(): Promise<void> {
  try {
    songloft.log.info('[recommend] refreshPoolTick start');
    const { getContext } = await import('../api/handlers');
    const ctx = await getContext();
    const meta = await ctx.pool.refreshAll();
    songloft.log.info(`[recommend] 池已刷新: ${meta.total} songs`);
  } catch (err) {
    songloft.log.warn(`[recommend] refreshPoolTick error: ${err}`);
  }
}

async function cleanupTick(): Promise<void> {
  try {
    const cleaned = await cleanupExpired();
    if (cleaned > 0) {
      songloft.log.info(`[recommend] cleanup: 清理 ${cleaned} 条过期 KV`);
    }
  } catch (err) {
    songloft.log.warn(`[recommend] cleanup error: ${err}`);
  }
}

async function collectMetricsTick(): Promise<void> {
  // KPI 已喺 event handler 记录，呢度做汇总
  songloft.log.info('[recommend] metrics tick (实时记录中)');
}

async function rebuildSimilarityTick(): Promise<void> {
  try {
    songloft.log.info('[recommend] rebuildSimilarity start');
    const { getContext } = await import('../api/handlers');
    const { rebuildSimilarityIndex } = await import('../core/similarity');
    const ctx = await getContext();
    const status = await ctx.pool.getStatus();
    if (!status) return;
    // 拉所有语言池
    const all: any[] = [];
    for (const lang of ['zh', 'en', 'ja', 'ko', 'other']) {
      const pool = await ctx.pool.getLangPool(lang as any);
      all.push(...pool.slice(0, 100));
    }
    await rebuildSimilarityIndex(all);
  } catch (err) {
    songloft.log.warn(`[recommend] rebuildSimilarity error: ${err}`);
  }
}

async function prunePlayLogsTick(): Promise<void> {
  try {
    const { listKeys, del } = await import('../core/storage');
    const keys = await listKeys();
    const playLogKeys = keys.filter(k => k.startsWith('play_log:'));
    let pruned = 0;
    const cutoff = Date.now() - 90 * 86400 * 1000;

    for (const k of playLogKeys) {
      // 提取 timestamp（key 格式：play_log:uid:songKey:timestamp）
      const parts = k.split(':');
      const ts = parseInt(parts[parts.length - 1]);
      if (!isNaN(ts) && ts < cutoff) {
        await del(k);
        pruned++;
      }
    }
    if (pruned > 0) {
      songloft.log.info(`[recommend] pruned ${pruned} old play_logs`);
    }
  } catch (err) {
    songloft.log.warn(`[recommend] prunePlayLogs error: ${err}`);
  }
}
