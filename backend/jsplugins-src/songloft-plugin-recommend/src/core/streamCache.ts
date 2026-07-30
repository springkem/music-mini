/// <reference types="@songloft/plugin-sdk" />
// core/streamCache.ts — 3 层 Stream URL 缓存
// L1: in-memory Map (5min 提前 60s 刷)
// L2: plugin_storage KV
// L3: 历史播放记录

import type { RecommendSong } from './types';
import { get, set, songKey as makeKey } from './storage';

interface CacheEntry {
  url: string;
  exp: number;  // unix ms
}

interface PlayResponse {
  streamUrl: string;
  expiresAt: number;
}

export class StreamCache {
  private mem = new Map<string, CacheEntry>();
  private host: string;
  private token: string;
  private metrics = { l1: 0, l2: 0, l3: 0, miss: 0 };

  constructor(host: string, token: string) {
    this.host = host;
    this.token = token;
  }

  /**
   * 获取 stream URL（按 L1 → L2 → L3 → miss 顺序）
   */
  async get(song: RecommendSong): Promise<string> {
    const k = makeKey(song);

    // L1: memory
    const m = this.mem.get(k);
    if (m && m.exp > Date.now() + 60_000) {
      this.metrics.l1++;
      return m.url;
    }

    // L2: KV
    const kv = await get<CacheEntry>(`stream:${k}`);
    if (kv && kv.value.exp > Date.now() + 60_000) {
      this.mem.set(k, kv.value);
      this.metrics.l2++;
      return kv.value.url;
    }

    // L3: 历史播放记录（最近 30 分钟）
    const recent = await this.findRecentPlay(k);
    if (recent) {
      this.metrics.l3++;
      return recent;
    }

    // miss: 拉新
    return this.fetchFresh(song);
  }

  /**
   * 拉新 stream URL
   */
  private async fetchFresh(song: RecommendSong): Promise<string> {
    try {
      // 构建 OnlineSong：必须包含 source 字段（xiaomusic-online getMediaSource 必需）
      // local 歌冇 raw，直接送 song 本体（backend 会判 source=local）
      // online 歌必须有 raw，否则 backend 调 xmo 会 NoneType.get 崩 → 503
      const item = (song.source === 'online' && song.raw)
        ? {
            platform: song.platform || '',
            title: song.title,
            artist: song.artist,
            album: song.album || '',
            duration: song.duration || 0,
            artwork: song.artwork || '',
            source: song.raw,
          }
        : song;

      const resp = await fetch(`${this.host}/api/v1/online/play`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.token}`,
        },
        body: JSON.stringify({ item }),
      });
      const status = (resp as any).status || 0;
      if (status < 200 || status >= 300) {
        songloft.log.warn(`[recommend] streamCache fetch HTTP ${status} for "${song.title}"`);
        return '';
      }
      const data = (typeof (resp as any).json === 'function')
        ? await (resp as any).json()
        : resp;
      const entry: CacheEntry = { url: data.streamUrl, exp: data.expiresAt * 1000 };

      this.mem.set(makeKey(song), entry);
      await set(`stream:${makeKey(song)}`, entry, 5 * 60 * 1000);
      this.metrics.miss++;
      return data.streamUrl;
    } catch (err) {
      songloft.log.warn(`[recommend] streamCache fetch error: ${err}`);
      return '';
    }
  }

  /**
   * 查找最近 30 分钟内拉过嘅 stream URL
   */
  private async findRecentPlay(k: string): Promise<string | null> {
    // 简化实现：直接返 null
    // 完整实现需要扫 play_log 找 30 分钟内嘅记录
    return null;
  }

  /**
   * 并行预取一批歌嘅 stream URL
   */
  async prefetchAll(songs: RecommendSong[]): Promise<void> {
    const chunks: RecommendSong[][] = [];
    for (let i = 0; i < songs.length; i += 8) {
      chunks.push(songs.slice(i, i + 8));
    }
    for (const chunk of chunks) {
      await Promise.allSettled(chunk.map(s => this.get(s)));
    }
  }

  /**
   * 命中率
   */
  getMetrics() {
    const total = this.metrics.l1 + this.metrics.l2 + this.metrics.l3 + this.metrics.miss;
    return {
      ...this.metrics,
      total,
      hit_rate: total > 0 ? (this.metrics.l1 + this.metrics.l2 + this.metrics.l3) / total : 0,
    };
  }
}
