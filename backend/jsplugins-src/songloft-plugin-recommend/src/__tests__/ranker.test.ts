/// <reference types="@songloft/plugin-sdk" />
// __tests__/ranker.test.ts

import { rankCandidates } from '../core/ranker';
import type { RecommendSong, UserPref } from '../core/types';

declare const songloft: any;

function makeSong(title: string, artist: string, opts: Partial<RecommendSong> = {}): RecommendSong {
  return {
    id: `${title}-${artist}`,
    title, artist,
    duration: 180,
    source: 'online',
    platform: 'qqmusic',
    language: 'zh',
    _lastRecAt: undefined,
    _isNewRelease: undefined,
    ...opts,
  };
}

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  // Test 1: Pairwise ranking
  const songs = [
    makeSong('A1', 'A', { platform: 'qqmusic', _isNewRelease: 'brand_new' }),
    makeSong('A2', 'B', { platform: 'netease', _isNewRelease: 'old' }),
    makeSong('A3', 'A', { platform: 'kugou', _isNewRelease: 'fresh' }),
  ];
  const ranked = rankCandidates(songs, 'zh');
  if (ranked.length === 3) passed++;
  else { failed++; console.error('FAIL: ranker basic'); }

  // Test 2: User fit boost
  const pref: UserPref = {
    uid: 1,
    tag_dist: { pop: 0.3 },
    artist_dist: { 'A': 0.3 },
    lang_dist: { zh: 0.5, en: 0, ja: 0, ko: 0, other: 0 },
    last_updated: 0,
    total_plays: 100,
    onboarding_done: true,
    preferred_langs: ['zh'],
    preferred_scenes: [],
  };
  const rankedWithPref = rankCandidates(songs, 'zh', pref);
  if (rankedWithPref[0].song.artist === 'A') passed++;
  else { failed++; console.error(`FAIL: user fit boost, top: ${rankedWithPref[0].song.artist}`); }

  // Test 3: Diversity penalty
  const songs2 = [
    makeSong('A1', 'A'),
    makeSong('A2', 'A'),
    makeSong('A3', 'A'),
    makeSong('B1', 'B'),
  ];
  const selected = [makeSong('A1', 'A'), makeSong('A2', 'A')];
  const ranked2 = rankCandidates(songs2, 'zh', null, selected);
  // A3 should be demoted because A already has 2 songs
  const a3Rank = ranked2.findIndex(r => r.song.title === 'A3');
  const b1Rank = ranked2.findIndex(r => r.song.title === 'B1');
  if (b1Rank < a3Rank) passed++;
  else { failed++; console.error(`FAIL: diversity penalty, A3=${a3Rank}, B1=${b1Rank}`); }

  console.log(`[test:ranker] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}
