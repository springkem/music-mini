/// <reference types="@songloft/plugin-sdk" />
// __tests__/explainer.test.ts

import { explain } from '../core/explainer';
import type { RecommendSong, UserPref } from '../core/types';

declare const songloft: any;

function makeSong(opts: Partial<RecommendSong> = {}): RecommendSong {
  return {
    id: 'test', title: 'Test', artist: 'Test Artist',
    duration: 180, source: 'online', language: 'zh',
    ...opts,
  };
}

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  // Test 1: New release explanation
  const reasons1 = explain(makeSong({ _isNewRelease: 'brand_new' }));
  if (reasons1.some(r => r.includes('新歌'))) passed++;
  else { failed++; console.error('FAIL: new release explain', reasons1); }

  // Test 2: Artist preference
  const pref: UserPref = {
    uid: 1, tag_dist: {}, artist_dist: { '周杰伦': 0.3 },
    lang_dist: { zh: 0.5, en: 0, ja: 0, ko: 0, other: 0 },
    last_updated: 0, total_plays: 100, onboarding_done: true,
    preferred_langs: ['zh'], preferred_scenes: [],
  };
  const reasons2 = explain(makeSong({ artist: '周杰伦' }), pref);
  if (reasons2.some(r => r.includes('周杰伦'))) passed++;
  else { failed++; console.error('FAIL: artist pref explain', reasons2); }

  // Test 3: Tag match
  const pref2 = { ...pref, tag_dist: { 'pop': 0.2 } };
  const reasons3 = explain(makeSong({ tags: ['pop'] }), pref2);
  if (reasons3.some(r => r.includes('pop') || r.includes('喜欢'))) passed++;
  else { failed++; console.error('FAIL: tag explain', reasons3); }

  // Test 4: Fallback
  const reasons4 = explain(makeSong());
  if (reasons4.length > 0) passed++;
  else { failed++; console.error('FAIL: explain fallback'); }

  console.log(`[test:explainer] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}
