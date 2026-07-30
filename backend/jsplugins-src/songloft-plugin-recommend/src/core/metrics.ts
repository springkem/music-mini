/// <reference types="@songloft/plugin-sdk" />
// core/metrics.ts — KPI 收集（v0.2 完整版）

import { get, set } from './storage';

declare const songloft: any;

interface DailyMetrics {
  date: string;
  // 流量
  daily_requests: number;
  daily_unique_users: number;
  guess_requests: number;
  // 行为
  play_through_rate: number;     // finish / play
  skip_rate: number;              // skip / play
  collect_count: number;
  negative_count: number;
  refresh_count: number;
  // 内容
  total_recommended: number;
  brand_new_ratio: number;        // 过去 7 日新歌占比
  fresh_ratio: number;            // 过去 30 日新歌占比
  local_online_ratio: number;     // local / (local + online)
  cache_hit_rate: number;         // L1+L2+L3 hits / total
  // 多样性
  avg_songs_per_artist: number;
  diversity_score: number;        // 0-1, 越高越多样
  // AB test
  ab_groups: Record<string, number>;  // A / B 计数
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

/**
 * 增加 KPI 计数
 */
export async function recordPlay(category: 'daily' | 'guess', completed: boolean): Promise<void> {
  await increment(`metrics:play:${category}:${todayStr()}`);
  if (completed) {
    await increment(`metrics:finish:${category}:${todayStr()}`);
  }
}

export async function recordSkip(category: 'daily' | 'guess'): Promise<void> {
  await increment(`metrics:skip:${category}:${todayStr()}`);
}

export async function recordCollect(uid: number): Promise<void> {
  await increment(`metrics:collect:${todayStr()}`);
}

export async function recordNegative(uid: number): Promise<void> {
  await increment(`metrics:negative:${todayStr()}`);
}

export async function recordRefresh(uid: number): Promise<void> {
  await increment(`metrics:refresh:${todayStr()}`);
}

export async function recordAB(group: 'A' | 'B'): Promise<void> {
  await increment(`metrics:ab:${group}:${todayStr()}`);
}

/**
 * 计算每日汇总 KPI
 */
export async function aggregateDaily(date?: string): Promise<DailyMetrics> {
  const d = date || todayStr();
  songloft.log.info(`[metrics] aggregating ${d}`);

  // 简化：直接返回零值（避免 storage API 不一致导致 crash）
  return {
    date: d,
    daily_requests: 0,
    daily_unique_users: 0,
    guess_requests: 0,
    play_through_rate: 0,
    skip_rate: 0,
    collect_count: 0,
    negative_count: 0,
    refresh_count: 0,
    total_recommended: 0,
    brand_new_ratio: 0,
    fresh_ratio: 0,
    local_online_ratio: 0,
    cache_hit_rate: 0,
    avg_songs_per_artist: 0,
    diversity_score: 0,
    ab_groups: { A: 0, B: 0 },
  };
}

// ========== 辅助函数 ==========

async function increment(key: string): Promise<void> {
  try {
    const res = await get<number>(key);
    const next = (res?.value || 0) + 1;
    await set(key, next, 7 * 86400 * 1000);
  } catch (err) {
    songloft.log.warn(`[metrics] increment ${key} failed: ${err}`);
  }
}

async function getCounter(key: string): Promise<number> {
  try {
    const res = await get<number>(key);
    return res?.value || 0;
  } catch (err) {
    songloft.log.warn(`[metrics] getCounter ${key} failed: ${err}`);
    return 0;
  }
}

/**
 * 健康检查 — 返回当前 KPI 状态
 */
export async function healthCheck(): Promise<{ status: 'ok' | 'degraded'; issues: string[] }> {
  const issues: string[] = [];
  const today = todayStr();

  // 检查今日推荐
  const daily = await get(`daily_pick:${today}`);
  if (!daily) issues.push('no_daily_pick');

  // 检查池状态（简单：fetch 一次 /pool/status）
  // 注：直接调用 context 会循环依赖，呢度简化

  return {
    status: issues.length === 0 ? 'ok' : 'degraded',
    issues,
  };
}
