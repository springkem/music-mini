/// <reference types="@songloft/plugin-sdk" />
// core/ranker.ts — Pairwise ranking 算法（§3.3）

import type { RecommendSong, Lang, UserPref } from './types';

const PLATFORM_WEIGHTS: Record<string, number> = {
  qqmusic: 1.0,
  netease: 0.95,
  kugou: 0.85,
  kuwo: 0.80,
};

interface RankedSong {
  song: RecommendSong;
  score: number;
  reasons: string[];
}

export function rankCandidates(
  songs: RecommendSong[],
  lang: Lang,
  userPref?: UserPref | null,
  selectedForLang: RecommendSong[] = [],
): RankedSong[] {
  return songs
    .map(song => {
      const reasons: string[] = [];
      const platformScore = scorePlatform(song);
      const freshness = scoreFreshness(song, reasons);
      const diversity = scoreDiversity(song, selectedForLang);
      const userFit = scoreUserFit(song, userPref, reasons);
      const random = Math.random() * 0.10;

      const score = platformScore * 0.30
        + freshness * 0.25
        + diversity * 0.20
        + userFit * 0.15
        + random;

      return { song, score, reasons };
    })
    .sort((a, b) => b.score - a.score);
}

function scorePlatform(song: RecommendSong): number {
  if (song.source === 'local') {
    // 本地：log(play_count + 1) 归一化（假设 max ~ 1000）
    return Math.min(1, Math.log((song.hot_score || 1) + 1) / Math.log(1001));
  }
  // 在线：平台权重
  return (PLATFORM_WEIGHTS[song.platform || ''] || 0.5);
}

function scoreFreshness(song: RecommendSong, reasons: string[]): number {
  if (!song._lastRecAt) {
    if (song._isNewRelease === 'brand_new') {
      reasons.push('新歌首发');
      return 1.0;
    }
    return 0.8;
  }
  const elapsed = (Date.now() - song._lastRecAt) / 86400000;
  // 指数衰减：30d ~0.5, 60d ~0.25, 90d ~0.12
  return Math.exp(-elapsed / (30 * 0.693));
}

function scoreDiversity(song: RecommendSong, selected: RecommendSong[]): number {
  const sameArtist = selected.filter(s => s.artist === song.artist).length;
  // 0 → 1.0, 1 → 0.5, 2 → 0.1
  return Math.max(0.1, 1.0 - sameArtist * 0.5);
}

function scoreUserFit(
  song: RecommendSong,
  userPref: UserPref | null | undefined,
  reasons: string[],
): number {
  if (!userPref) return 0.5;

  let fit = 0.5;

  // 语言适配
  if (userPref.lang_dist[song.language] > 0.2) {
    fit += 0.2;
    reasons.push(`常听${langLabel(song.language)}`);
  }

  // 歌手适配
  if (userPref.artist_dist[song.artist] > 0.15) {
    fit += 0.2;
    reasons.push(`喜欢 ${song.artist}`);
  }

  // 标签适配
  if (song.tags && userPref.tag_dist) {
    for (const tag of song.tags) {
      if (userPref.tag_dist[tag] > 0.1) {
        fit += 0.1;
        reasons.push(`${tag} 爱好者`);
        break;
      }
    }
  }

  return Math.min(1, fit);
}

function langLabel(lang: Lang): string {
  return { zh: '中文', en: '英文', ja: '日文', ko: '韩文', other: '小语种' }[lang];
}
