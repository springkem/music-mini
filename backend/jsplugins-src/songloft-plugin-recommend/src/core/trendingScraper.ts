/// <reference types="@songloft/plugin-sdk" />
// core/trendingScraper.ts — 4 层搜刮策略（§3.6 飞哥重点需求）
// Layer 1: 平台热搜榜单（最权威）
// Layer 2: 平台"新歌首发"频道
// Layer 3: 关键词 + 过去 30 日过滤
// Layer 4: 社交热点

import type { TrendingSong, ChartConfig, Lang } from './types';
import { scrapeOnline } from './onlineScraper';
import { isNewRelease, filterForDailyPick } from './recencyFilter';

// 热搜榜单配置（每平台 1-3 个榜单）
// 注意：platform key 必须同 Music Pro 实际平台 key 一致
export const CHARTS: Record<string, ChartConfig[]> = {
  qq: [
    { name: 'peak',          keyword: '热门',  langs: ['zh', 'en'] },
    { name: 'new_songs',     keyword: '新歌',  langs: ['zh'] },
    { name: 'hot',           keyword: '流行',  langs: ['zh'] },
  ],
  网易: [
    { name: 'soar',          keyword: '热门',  langs: ['zh', 'en'] },
    { name: 'new_songs',     keyword: '新歌',  langs: ['zh'] },
    { name: 'hot',           keyword: '流行',  langs: ['zh'] },
  ],
  mg: [
    { name: 'top500',        keyword: '热门',  langs: ['zh', 'en'] },
    { name: 'soar',          keyword: '流行',  langs: ['zh'] },
  ],
  酷我: [
    { name: 'soar',          keyword: '新歌',  langs: ['zh'] },
  ],
};

// 社交热点关键词（Layer 4）
export const SOCIAL_TRENDING: Record<Lang, string[]> = {
  zh: ['热门', '流行', '经典', '怀旧'],
  en: ['pop', 'viral', 'trending'],
  ja: ['人気', 'ヒット'],
  ko: ['인기'],
  other: ['popular'],
};

export class TrendingScraper {
  private host: string;
  private token: string;
  private platforms: string[];
  private metrics = {
    charts_fetched: 0,
    songs_discovered: 0,
    fetch_errors: 0,
    platforms_active: 0,
    platforms_failed: [] as string[],
  };

  constructor(host: string, token: string, platforms: string[]) {
    this.host = host;
    this.token = token;
    this.platforms = platforms;
  }

  /**
   * 主入口：4 层搜刮
   */
  async fetchAll(): Promise<TrendingSong[]> {
    const layer1 = await this.layer1Charts();
    const layer2 = await this.layer2NewSongs();
    const layer3 = await this.layer3KeywordTrending();
    const layer4 = await this.layer4SocialTrending();

    const all = [...layer1, ...layer2, ...layer3, ...layer4];
    const deduped = this.dedup(all);

    this.metrics.songs_discovered = deduped.length;
    return deduped;
  }

  /**
   * Layer 1: 平台热搜榜单
   */
  private async layer1Charts(): Promise<TrendingSong[]> {
    const tasks: Promise<TrendingSong[]>[] = [];
    for (const platform of this.platforms) {
      const charts = CHARTS[platform] || [];
      for (const chart of charts) {
        tasks.push(this.fetchChart(platform, chart));
      }
    }
    const results = await Promise.allSettled(tasks);
    const songs: TrendingSong[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled') {
        songs.push(...r.value);
        this.metrics.charts_fetched++;
      } else {
        this.metrics.fetch_errors++;
      }
    }
    return songs;
  }

  /**
   * Layer 2: 平台"新歌首发"频道
   * 优先用「新歌」「新歌榜」关键词
   */
  private async layer2NewSongs(): Promise<TrendingSong[]> {
    const newSongKeywords = ['新歌 2026', '最新发布', '本周新歌', 'new release 2026'];
    const tasks: Promise<TrendingSong[]>[] = [];
    for (const platform of this.platforms) {
      for (const kw of newSongKeywords) {
        tasks.push(this.fetchChart(platform, { name: 'new_releases', keyword: kw, langs: [] }));
      }
    }
    const results = await Promise.allSettled(tasks);
    const songs: TrendingSong[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled') songs.push(...r.value);
    }
    return songs;
  }

  /**
   * Layer 3: 关键词 + 过去 30 日过滤
   * 用 §3.4 嘅关键词池，但 filter 过去 30 日
   */
  private async layer3KeywordTrending(): Promise<TrendingSong[]> {
    const allKeywords: string[] = [];
    for (const lang of Object.keys(SOCIAL_TRENDING) as Lang[]) {
      allKeywords.push(...SOCIAL_TRENDING[lang]);
    }
    const tasks = allKeywords.slice(0, 8).map(kw =>
      scrapeOnline(this.host, this.token, kw, undefined, 20)
        .then(songs => songs.map(s => ({
          ...s,
          source_platform: 'keyword',
          source_chart: `keyword:${kw}`,
          discovered_at: Date.now(),
        })))
    );
    const results = await Promise.allSettled(tasks);
    const songs: TrendingSong[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled') songs.push(...r.value);
    }
    // 过滤过去 30 日
    return songs.filter(s => {
      const n = isNewRelease(s);
      return n === 'brand_new' || n === 'fresh';
    });
  }

  /**
   * Layer 4: 社交热点（已并入 Layer 3）
   * 这里留 placeholder
   */
  private async layer4SocialTrending(): Promise<TrendingSong[]> {
    return [];
  }

  /**
   * 拉单个榜单
   */
  private async fetchChart(
    platform: string,
    chart: ChartConfig,
  ): Promise<TrendingSong[]> {
    try {
      const songs = await scrapeOnline(this.host, this.token, chart.keyword, platform, 100);
      return songs.map(s => ({
        ...s,
        source_platform: platform,
        source_chart: `${platform}_${chart.name}`,
        discovered_at: Date.now(),
      }));
    } catch (err) {
      this.metrics.platforms_failed.push(platform);
      return [];
    }
  }

  /**
   * 去重（按 title+artist）
   */
  private dedup(songs: TrendingSong[]): TrendingSong[] {
    const seen = new Set<string>();
    const result: TrendingSong[] = [];
    for (const s of songs) {
      const k = `${s.title}|${s.artist}`.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      result.push(s);
    }
    return result;
  }

  /**
   * 过滤每日推荐候选（70% 新歌配额）
   */
  filterForDaily(songs: TrendingSong[]): TrendingSong[] {
    return filterForDailyPick(songs);
  }

  getMetrics() {
    return { ...this.metrics };
  }
}
