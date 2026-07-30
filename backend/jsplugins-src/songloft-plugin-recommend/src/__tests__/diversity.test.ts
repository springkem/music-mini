/// <reference types="@songloft/plugin-sdk" />
// __tests__/diversity.test.ts

import { pickWithDiversity, validateDiversity, DEFAULT_QUOTA } from '../core/diversity';
import type { RecommendSong } from '../core/types';

declare const songloft: any;

function makeSong(title: string, artist: string, lang: any = 'zh'): RecommendSong {
  return {
    id: `${title}-${artist}`,
    title, artist, duration: 180, source: 'online', language: lang,
  };
}

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  // Test 1: pick 8 with 3 different artists, each has 3 songs → should take 2 from each
  const songs = [
    makeSong('a1', 'A'),
    makeSong('a2', 'A'),
    makeSong('a3', 'A'),
    makeSong('b1', 'B'),
    makeSong('b2', 'B'),
    makeSong('b3', 'B'),
    makeSong('c1', 'C'),
    makeSong('c2', 'C'),
    makeSong('c3', 'C'),
  ];
  const picked = pickWithDiversity(songs, 6);
  const artistCount = new Map<string, number>();
  for (const s of picked) {
    artistCount.set(s.artist, (artistCount.get(s.artist) || 0) + 1);
  }
  let ok = picked.length === 6;
  for (const c of artistCount.values()) {
    if (c > 2) ok = false;
  }
  ok ? passed++ : (failed++, console.error('FAIL: pickWithDiversity basic'));

  // Test 2: validate diversity
  const valid = validateDiversity(picked);
  if (valid.ok) passed++;
  else { failed++; console.error('FAIL: validateDiversity', valid.violations); }

  // Test 3: DEFAULT_QUOTA sums to 16
  const sum = Object.values(DEFAULT_QUOTA).reduce((a, b) => a + b, 0);
  if (sum === 16) passed++;
  else { failed++; console.error(`FAIL: quota sum = ${sum}, expected 16`); }

  console.log(`[test:diversity] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}
