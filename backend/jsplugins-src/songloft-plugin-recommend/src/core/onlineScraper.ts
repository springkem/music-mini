/// <reference types="@songloft/plugin-sdk" />
// core/onlineScraper.ts — 关键词搜刮（Layer 3）
// 从后端 /api/v1/online/search 拉歌曲，附语言检测

import type { RecommendSong, Lang } from './types';
import { detectLang } from './langDetect';

interface OnlineSearchResponse {
  data: Array<{
    platform: string;
    title: string;
    artist: string;
    album?: string;
    duration: number;
    quality?: string;
    artwork?: string;
    source?: Record<string, any>;
  }>;
  total: number;
  page: number;
  limit: number;
}

// 关键词池（20+ 词 / 语种）
// 注意：keyword 必须系 Music Pro online search 能搜到嘅词
export const QUERY_POOL: Record<Lang, string[]> = {
  zh: [
    '热门', '新歌', '流行', '周杰伦', '邓紫棋', '陈奕迅', '林俊杰', '五月天',
    '薛之谦', '粤语', '民谣', '摇滚', '国语', '经典', '怀旧',
  ],
  en: [
    'Taylor Swift', 'Ed Sheeran', 'Billie Eilish', 'The Weeknd',
    'pop', 'rock', 'indie', 'r&b', 'grammy', 'billboard',
  ],
  ja: [
    'YOASOBI', 'Ado', '米津玄師', 'J-POP',
    'anime', 'ヒット', '人気',
  ],
  ko: [
    'BTS', 'BLACKPINK', 'TWICE', 'NewJeans', 'aespa',
    'K-POP', '인기',
  ],
  other: [
    'latin', 'bollywood', 'shakira', 'bad bunny',
    'world music', 'afrobeat',
  ],
};

/**
 * 每日轮换关键词：dayOfYear % poolSize → 取 4 个
 */
export function pickQueries(lang: Lang): string[] {
  const pool = QUERY_POOL[lang];
  const day = dayOfYear();
  const start = (day % (pool.length - 3)) * 4 % pool.length;
  return [
    ...pool.slice(start, start + 4),
    ...pool.slice(0, Math.max(0, start + 4 - pool.length)),
  ];
}

/**
 * 返回 [{keyword, platform}, ...] 用嚟配 poolManager.refreshAll
 */
export function pickScrapQueries(platforms: string[], perPlatform = 4): Array<{keyword: string; platform?: string}> {
  const langs: Lang[] = ['zh', 'en', 'ja', 'ko', 'other'];
  const day = dayOfYear();
  const out: Array<{keyword: string; platform?: string}> = [];

  // 优先用 platforms 传入嘅（中文 key），fallback '网易'
  const pl = platforms && platforms.length > 0 ? platforms : ['网易'];

  langs.forEach((lang, idx) => {
    const pool = QUERY_POOL[lang];
    const start = ((day + idx) % (pool.length - perPlatform + 1)) % pool.length;
    const kws = pool.slice(start, start + perPlatform);
    const platform = pl[idx % pl.length];  // 轮换分配 platform
    kws.forEach(kw => out.push({ keyword: kw, platform }));
  });
  return out;
}

function dayOfYear(): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  return Math.floor((now.getTime() - start.getTime()) / 86400000);
}

/**
 * 调后端 API 搜刮
 */
export async function scrapeOnline(
  host: string,
  token: string,
  keyword: string,
  platform?: string,
  limit = 30,
): Promise<RecommendSong[]> {
  try {
    // 直接字符串拼接，避免 JavaScriptCore URL/URLSearchParams 兼容性问题
    const params: string[] = [];
    params.push(`keyword=${encodeURIComponent(keyword)}`);
    if (platform) params.push(`platform=${encodeURIComponent(platform)}`);
    params.push(`limit=${limit}`);
    const urlStr = `${host}/api/v1/online/search?${params.join('&')}`;

    songloft.log.info(`[recommend] scrapeOnline: ${urlStr}`);

    const resp = await fetch(urlStr, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
      },
    });

    // 兼容 sandbox fetch：status 可能是 property 也可能是 wrapper
    const status = (typeof resp === 'object' && resp !== null && 'status' in resp)
      ? (resp as any).status
      : 0;
    if (status < 200 || status >= 300) {
      songloft.log.warn(`[recommend] onlineScraper HTTP ${status} for "${keyword}" url=${urlStr}`);
      return [];
    }

    // 兼容 sandbox fetch：尝试多种方式解析 JSON
    let data: any;
    try {
      if (resp && typeof (resp as any).json === 'function') {
        data = await (resp as any).json();
      } else if (resp && typeof (resp as any).text === 'function') {
        const text = await (resp as any).text();
        data = JSON.parse(text);
      } else if (typeof resp === 'string') {
        data = JSON.parse(resp);
      } else {
        data = resp;
      }
    } catch (e) {
      songloft.log.warn(`[recommend] onlineScraper JSON parse failed for "${keyword}": ${e}`);
      return [];
    }

    if (!data?.data || !Array.isArray(data.data)) {
      songloft.log.warn(`[recommend] onlineScraper empty data for "${keyword}", got: ${JSON.stringify(data).slice(0, 200)}`);
      return [];
    }

    return data.data.map((s: any) => ({
      id: `${s.platform}:${s.title}:${s.artist}`,
      title: s.title,
      artist: s.artist,
      album: s.album,
      duration: s.duration,
      artwork: s.artwork,
      source: 'online' as const,
      platform: s.platform,
      // 保留原始搜刮结果（xiaomusic-online 需要 source 字段入 getMediaSource）
      // 注意：s.source 可能係 undefined（旧版 backend），呢度容错
      raw: (s.source && typeof s.source === 'object') ? s.source : undefined,
      language: detectLang(s.title + ' ' + s.artist),
      discovered_at: Date.now(),
    }));
  } catch (err) {
    songloft.log.warn(`[recommend] onlineScraper error for "${keyword}": ${err}`);
    return [];
  }
}
