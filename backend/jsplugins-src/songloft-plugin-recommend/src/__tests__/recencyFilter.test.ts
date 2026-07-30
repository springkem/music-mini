/// <reference types="@songloft/plugin-sdk" />
// __tests__/recencyFilter.test.ts

import { isNewRelease, filterForDailyPick, checkNewRatio } from '../core/recencyFilter';
import type { TrendingSong } from '../core/types';

declare const songloft: any;

function makeSong(ageDays: number, withDate = true): TrendingSong {
  return {
    id: `s${ageDays}`,
    title: `Song ${ageDays}`,
    artist: 'A',
    duration: 180,
    source: 'online',
    language: 'zh',
    release_date: withDate ? Date.now() - ageDays * 86400_000 : undefined,
    source_platform: 'test',
    source_chart: 'test',
    discovered_at: Date.now(),
  };
}

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  // isNewRelease
  if (isNewRelease(makeSong(3)) === 'brand_new') passed++;
  else failed++;
  if (isNewRelease(makeSong(15)) === 'fresh') passed++;
  else failed++;
  if (isNewRelease(makeSong(60)) === 'recent') passed++;
  else failed++;
  if (isNewRelease(makeSong(120)) === 'old') passed++;
  else failed++;
  if (isNewRelease(makeSong(0, false)) === 'unknown') passed++;
  else failed++;

  // filterForDailyPick: 20 首中 12 过去 30 日新歌 + 8 旧歌 → 11 新 + 5 旧 = 16
  const songs = [
    ...Array(12).fill(null).map((_, i) => makeSong(15 + i)),  // 12 fresh
    ...Array(8).fill(null).map((_, i) => makeSong(100 + i)),  // 8 old
  ];
  const filtered = filterForDailyPick(songs);
  if (filtered.length === 16) passed++;
  else { failed++; console.error(`FAIL: filterForDailyPick length = ${filtered.length}, expected 16`); }

  // checkNewRatio
  const ratio = checkNewRatio(filtered);
  if (ratio.pass) passed++;
  else { failed++; console.error('FAIL: checkNewRatio not pass'); }

  console.log(`[test:recencyFilter] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}
