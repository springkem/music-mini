/// <reference types="@songloft/plugin-sdk" />
// core/poolManager.ts — 推荐池管理
// 维护本地 + 在线 + trending 池，提供查询接口

import type { RecommendSong, Lang, TrendingSong } from './types';
import { get, set } from './storage';
import { scrapeOnline, pickScrapQueries } from './onlineScraper';
import { scrapeLocal } from './localScraper';
import { TrendingScraper } from './trendingScraper';
import { groupByLang } from './langDetect';

interface PoolMeta {
  total: number;
  by_lang: Record<Lang, number>;
  by_source: { local: number; online: number };
  last_refresh: number;
  last_error?: string;
}

export class PoolManager {
  private host: string;
  private token: string;
  private platforms: string[];

  constructor(host: string, token: string, platforms: string[]) {
    this.host = host;
    this.token = token;
    this.platforms = platforms;
  }

  /**
   * 刷新整个池：本地 + 在线 + trending
   */
  async refreshAll(): Promise<PoolMeta> {
    songloft.log.info('[recommend] poolManager.refreshAll() start');

    // 1. 拉本地
    const localSongs = await scrapeLocal(this.host, this.token, 200, 0);
    await set('pool:local', localSongs, 24 * 60 * 60 * 1000);

    // 2. 搜刮 trending（每个平台搜刮几个关键词，但 limit 避免 init 超时）
    const dailyFiltered: TrendingSong[] = [];
    const trending: TrendingSong[] = [];
    const queries = pickScrapQueries(this.platforms, 2).slice(0, 6);  // 最多 6 个 query (避免 10s wall-clock timeout)
    for (const q of queries) {
      try {
        // 加 timeout 避免单 query hang 死整个 init
        const songs = await Promise.race([
          scrapeOnline(this.host, this.token, q.keyword, q.platform, 5),
          new Promise<RecommendSong[]>((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
        ]);
        for (const s of songs) {
          dailyFiltered.push({
            ...s,
            trending_at: Date.now(),
          });
        }
      } catch (err) {
        songloft.log.warn(`[recommend] scrape fail keyword=${q.keyword}: ${err}`);
      }
    }

    // 3. 按语言分组本地
    const localByLang = groupByLang(localSongs);
    for (const lang of Object.keys(localByLang) as Lang[]) {
      await set(`pool:local:${lang}`, localByLang[lang], 24 * 60 * 60 * 1000);
    }

    // 4. 按语言分组 trending
    const trendingByLang = groupByLang(dailyFiltered);
    for (const lang of Object.keys(trendingByLang) as Lang[]) {
      await set(`pool:trending:${lang}`, trendingByLang[lang], 24 * 60 * 60 * 1000);
    }

    // 5. 写 meta
    const meta: PoolMeta = {
      total: localSongs.length + dailyFiltered.length,
      by_lang: {
        zh: localByLang.zh.length + trendingByLang.zh.length,
        en: localByLang.en.length + trendingByLang.en.length,
        ja: localByLang.ja.length + trendingByLang.ja.length,
        ko: localByLang.ko.length + trendingByLang.ko.length,
        other: localByLang.other.length + trendingByLang.other.length,
      },
      by_source: { local: localSongs.length, online: dailyFiltered.length },
      last_refresh: Date.now(),
    };
    await set('pool:meta', meta, 0);  // 永久

    songloft.log.info(`[recommend] pool refreshed: ${meta.total} songs (${localSongs.length} local + ${dailyFiltered.length} trending)`);
    return meta;
  }

  /**
   * 拉单个语言池
   */
  async getLangPool(lang: Lang): Promise<RecommendSong[]> {
    const [localRes, trendingRes] = await Promise.all([
      get<RecommendSong[]>(`pool:local:${lang}`),
      get<TrendingSong[]>(`pool:trending:${lang}`),
    ]);
    const local = localRes?.value || [];
    const trending = trendingRes?.value || [];
    songloft.log.info(`[recommend] getLangPool ${lang}: local=${local.length} trending=${trending.length}`);
    return [...local, ...trending];
  }

  /**
   * 池状态
   */
  async getStatus(): Promise<PoolMeta | null> {
    const res = await get<PoolMeta>('pool:meta');
    return res?.value || null;
  }

  /**
   * 补刀：某个语言池唔够，临时去搜关键词
   */
  async fillLang(lang: Lang, needCount: number): Promise<RecommendSong[]> {
    const pool = await this.getLangPool(lang);
    if (pool.length >= needCount) return pool;

    // 唔够就返现有 pool（online 搜刮暂时唔可用，留俾后续 debug）
    return pool;
  }
}
