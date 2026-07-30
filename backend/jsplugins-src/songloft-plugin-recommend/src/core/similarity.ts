/// <reference types="@songloft/plugin-sdk" />
// core/similarity.ts — 协同过滤相似度（§7.7）

import type { RecommendSong, SongSimilarity } from './types';
import { get, set, songKey } from './storage';
import { listKeys } from './storage';

/**
 * 找同 artist 嘅歌
 */
export async function findSameArtist(
  artist: string,
  pool: RecommendSong[],
): Promise<RecommendSong[]> {
  return pool.filter(s => s.artist === artist);
}

/**
 * 计算两首歌嘅相似度（基于元数据）
 */
export function computeSimilarity(a: RecommendSong, b: RecommendSong): number {
  let score = 0;

  // 同 artist (+0.4)
  if (a.artist === b.artist) score += 0.4;

  // 同 album (+0.2)
  if (a.album && a.album === b.album) score += 0.2;

  // 同 language (+0.1)
  if (a.language === b.language) score += 0.1;

  // 同 tag overlap (+0.1 per tag, max 0.2)
  if (a.tags && b.tags) {
    const overlap = a.tags.filter(t => b.tags!.includes(t)).length;
    score += Math.min(0.2, overlap * 0.1);
  }

  // duration 接近 (+0.1)
  if (a.duration > 0 && b.duration > 0) {
    const diff = Math.abs(a.duration - b.duration);
    if (diff < 30) score += 0.1;
  }

  return Math.min(1, score);
}

/**
 * 写相似度到 KV
 */
export async function saveSimilarity(a: RecommendSong, b: RecommendSong, score: number): Promise<void> {
  if (score < 0.2) return;  // 唔保存太弱嘅相似度
  const keyA = songKey(a);
  const keyB = songKey(b);
  const k1 = `song_sim:${keyA}:${keyB}`;
  const k2 = `song_sim:${keyB}:${keyA}`;
  const entry: SongSimilarity = {
    keyA, keyB, score, reason: similarityReason(a, b), ts: Date.now(),
  };
  await Promise.all([
    set(k1, entry, 0),
    set(k2, entry, 0),
  ]);
}

function similarityReason(a: RecommendSong, b: RecommendSong): string {
  if (a.artist === b.artist) return `同歌手 ${a.artist}`;
  if (a.album && a.album === b.album) return `同专辑 ${a.album}`;
  if (a.language === b.language) return '同语种';
  return '元数据相似';
}

/**
 * 拉相似歌（top N）
 */
export async function loadSimilar(songKeyVal: string, topN = 5): Promise<RecommendSong[]> {
  const keys = await listKeys();
  const simKeys = keys.filter(k => k.startsWith(`song_sim:${songKeyVal}:`));

  const results: Array<{ key: string; entry: SongSimilarity }> = [];
  for (const k of simKeys) {
    const res = await get<SongSimilarity>(k);
    if (res) results.push({ key: k, entry: res.value });
  }

  return results
    .sort((a, b) => b.entry.score - a.entry.score)
    .slice(0, topN)
    .map(r => ({
      id: r.entry.keyB,
      title: r.entry.keyB.split('|')[0] || '',
      artist: r.entry.keyB.split('|')[1] || '',
      duration: 0,
      source: 'online' as const,
      language: 'other' as const,
    }));
}

/**
 * 批量重建相似度（24h 跑一次）
 */
export async function rebuildSimilarityIndex(pool: RecommendSong[]): Promise<number> {
  let count = 0;
  for (let i = 0; i < Math.min(pool.length, 200); i++) {
    for (let j = i + 1; j < Math.min(pool.length, 200); j++) {
      const sim = computeSimilarity(pool[i], pool[j]);
      if (sim >= 0.2) {
        await saveSimilarity(pool[i], pool[j], sim);
        count++;
      }
    }
  }
  songloft.log.info(`[recommend] similarity rebuilt: ${count} pairs`);
  return count;
}
