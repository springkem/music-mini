/// <reference types="@songloft/plugin-sdk" />
// core/explainer.ts — 推荐解释生成（§4.4）

import type { RecommendSong, UserPref, Lang } from './types';

export function explain(song: RecommendSong, userPref?: UserPref | null): string[] {
  if (song._reasons && song._reasons.length > 0) {
    return song._reasons.slice(0, 2);
  }

  const reasons: string[] = [];

  // 标签匹配
  if (song.tags && userPref?.tag_dist) {
    const matched = song.tags.filter(t => userPref.tag_dist[t] > 0.1);
    if (matched.length > 0) {
      reasons.push(`因为你喜欢 ${matched.slice(0, 2).join('、')}`);
    }
  }

  // 歌手偏好
  if (userPref?.artist_dist && userPref.artist_dist[song.artist] > 0.15) {
    reasons.push(`常听 ${song.artist}`);
  }

  // 语言偏好
  if (userPref?.lang_dist && userPref.lang_dist[song.language] > 0.2) {
    reasons.push(`${langLabel(song.language)}热曲`);
  }

  // 时段匹配
  const hour = new Date().getHours();
  if (hour < 10 && song.tags?.includes('calm')) {
    reasons.push('清晨推荐');
  } else if (hour >= 22 && song.tags?.includes('slow')) {
    reasons.push('深夜推荐');
  }

  // 新歌
  if (song._isNewRelease === 'brand_new') {
    reasons.push('新歌首发');
  } else if (song._isNewRelease === 'fresh') {
    reasons.push('近期热门');
  }

  // 兜底
  if (reasons.length === 0) {
    if (song.source === 'online') {
      reasons.push('在线流行');
    } else {
      reasons.push('本地推荐');
    }
  }

  return reasons.slice(0, 2);
}

function langLabel(lang: Lang): string {
  return { zh: '中文', en: '英文', ja: '日文', ko: '韩文', other: '小语种' }[lang];
}
