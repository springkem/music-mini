/// <reference types="@songloft/plugin-sdk" />
// core/localScraper.ts — 本地歌库拉取
// 从后端 /api/v1/songs?type=local 拉本地歌曲
// v0.3.7: 用字符串拼接 query 而非 new URL()，避开 QuickJS jsc bytecode TypeError

import type { RecommendSong } from './types';
import { detectLang } from './langDetect';

interface LocalSongsResponse {
  songs: Array<{
    id: string;
    title: string;
    artist: string;
    album?: string;
    duration: number;
    artwork?: string;
    play_count?: number;
    tags?: string[];
  }>;
  total: number;
  limit: number;
  offset: number;
}

/**
 * 拉本地歌库
 */
export async function scrapeLocal(
  host: string,
  token: string,
  limit = 100,
  offset = 0,
): Promise<RecommendSong[]> {
  try {
    // 用字符串拼接 query 而非 new URL()，避免 QuickJS jsc throw TypeError
    const url = `${host}/api/v1/songs?type=local&limit=${limit}&offset=${offset}`;
    songloft.log.info(`[recommend] scrapeLocal: ${url}`);

    const resp = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const status = (resp as any).status || 0;
    if (status < 200 || status >= 300) {
      songloft.log.warn(`[recommend] localScraper HTTP ${status}`);
      return [];
    }

    let data: any;
    try {
      const text = await (resp as any).text();
      data = JSON.parse(text);
    } catch (e) {
      songloft.log.warn(`[recommend] localScraper parse error: ${e}`);
      return [];
    }

    if (!data || !data.songs || !Array.isArray(data.songs)) {
      songloft.log.warn(`[recommend] localScraper: no songs in response`);
      return [];
    }

    return data.songs.map((s: any) => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      album: s.album,
      duration: s.duration,
      artwork: s.artwork,
      source: 'local' as const,
      language: detectLang(s.title + ' ' + s.artist),
      tags: s.tags,
      hot_score: s.play_count || 0,
    }));
  } catch (err) {
    songloft.log.warn(`[recommend] localScraper error: ${err}`);
    return [];
  }
}
