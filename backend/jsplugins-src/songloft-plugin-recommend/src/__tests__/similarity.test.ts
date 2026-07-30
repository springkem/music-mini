/// <reference types="@songloft/plugin-sdk" />
// __tests__/similarity.test.ts

import { computeSimilarity, findSameArtist } from '../core/similarity';
import type { RecommendSong } from '../core/types';

declare const songloft: any;

function makeSong(title: string, artist: string, album = '', lang: any = 'zh', tags: string[] = []): RecommendSong {
  return {
    id: `${title}-${artist}`,
    title, artist, album, duration: 180, source: 'online', language: lang, tags,
  };
}

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  // Test 1: Same artist
  const a = makeSong('A1', '周杰伦', 'A1-album', 'zh', ['pop']);
  const b = makeSong('A2', '周杰伦', 'A1-album', 'zh', ['pop']);
  const sim = computeSimilarity(a, b);
  if (sim >= 0.5) passed++;
  else { failed++; console.error(`FAIL: same artist sim = ${sim}`); }

  // Test 2: Different everything
  const c = makeSong('C1', 'Taylor', 'C1-album', 'en', ['country']);
  const sim2 = computeSimilarity(a, c);
  if (sim2 < 0.3) passed++;
  else { failed++; console.error(`FAIL: different sim = ${sim2}`); }

  // Test 3: findSameArtist
  const pool = [a, b, c, makeSong('A3', '周杰伦', '', 'zh')];
  const sameArtist = await findSameArtist('周杰伦', pool);
  if (sameArtist.length === 3) passed++;
  else { failed++; console.error(`FAIL: findSameArtist = ${sameArtist.length}`); }

  console.log(`[test:similarity] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}
