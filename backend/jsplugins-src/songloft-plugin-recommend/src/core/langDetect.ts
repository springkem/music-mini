/// <reference types="@songloft/plugin-sdk" />
// core/langDetect.ts — 语言检测（基于字符范围 + 关键词）

import type { Lang } from './types';

// CJK 范围：中文 / 日文 / 韩文
// Hiragana + Katakana = 日文
// Hangul = 韩文
// Han (中文字符) = 可能是中文或日文
const RE_HIRAGANA = /[\u3040-\u309F]/;
const RE_KATAKANA = /[\u30A0-\u30FF]/;
const RE_HANGUL = /[\uAC00-\uD7AF\u1100-\u11FF]/;
const RE_HAN = /[\u4E00-\u9FFF]/;
const RE_LATIN = /[a-zA-Z]/;

// 英文歌手/歌曲名关键词（避免误判）
const EN_KEYWORDS = /\b(the|a|of|and|in|on|feat|ft|remix|version|edit|extended|radio|original|album|single|remaster|deluxe)\b/i;

// 韩文歌手名（部分）
const KO_ARTIST = /\b(BTS|BLACKPINK|TWICE|IVE|NewJeans|aespa|ITZY|NMIXX|LE SSERAFIM|Stray Kids|Seventeen|EXO|GOT7|DAY6|MONSTA X|2NE1|Wonder Girls|Red Velvet)\b/i;

// 日文歌手名（部分）
const JA_ARTIST = /\b(YOASOBI|Ado|Official髭男dism|King Gnu|米津玄師|ONE OK ROCK|凛として時雨|サカナクション|Aimer|YOASOBI|ずっと真夜中でいいのに|結束バンド)\b/i;

/**
 * 检测语言（基于字符范围 + 关键词）
 * 优先级：Hangul > Kana > Latin > Han
 */
export function detectLang(text: string): Lang {
  if (!text) return 'other';

  // 1. 韩文优先（Hangul 字符）
  if (RE_HANGUL.test(text) || KO_ARTIST.test(text)) return 'ko';

  // 2. 日文（Kana 字符，唔靠 Han）
  if (RE_HIRAGANA.test(text) || RE_KATAKANA.test(text) || JA_ARTIST.test(text)) return 'ja';

  // 3. 拉丁文
  if (RE_LATIN.test(text) && !RE_HAN.test(text)) {
    // 纯英文 / 拉丁文系
    return 'en';
  }

  // 4. Han 字符（中文 / 日文汉字）— 默认归 zh
  if (RE_HAN.test(text)) return 'zh';

  // 5. 其他（拉丁扩展、西里尔、阿拉伯、泰文等）
  return 'other';
}

/**
 * 批量检测并按语言分组
 */
export function groupByLang<T extends { title: string; artist: string }>(
  items: T[],
): Record<Lang, T[]> {
  const groups: Record<Lang, T[]> = { zh: [], en: [], ja: [], ko: [], other: [] };
  for (const item of items) {
    const lang = detectLang(item.title + ' ' + item.artist);
    groups[lang].push(item);
  }
  return groups;
}
