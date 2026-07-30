/// <reference types="@songloft/plugin-sdk" />
// __tests__/userPref.test.ts

import {
  loadUserPref,
  saveUserPref,
  bumpPreference,
  completeOnboarding,
  isOnboardingDone,
  DEFAULT_PREF,
} from '../core/userPref';

declare const songloft: any;
declare const globalThis: any;

// Mock storage 用 in-memory map
const memStore: Record<string, { value: any; expires_at?: number }> = {};

const mockSongloft = {
  storage: {
    get: async (k: string) => memStore[k] || null,
    set: async (k: string, v: any) => { memStore[k] = { value: v }; },
    delete: async (k: string) => { delete memStore[k]; },
    keys: async () => Object.keys(memStore),
  },
  log: { info: () => {}, warn: () => {}, error: () => {} },
};

(globalThis as any).songloft = mockSongloft;

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  // Test 1: loadUserPref returns default for new user
  const p1 = await loadUserPref(999);
  if (p1.total_plays === 0 && p1.onboarding_done === false) passed++;
  else { failed++; console.error('FAIL: default pref'); }

  // Test 2: saveUserPref merges correctly
  await saveUserPref(999, { tag_dist: { pop: 0.5 } });
  const p2 = await loadUserPref(999);
  if (p2.tag_dist.pop === 0.5) passed++;
  else { failed++; console.error('FAIL: saveUserPref', p2); }

  // Test 3: bumpPreference increments
  await bumpPreference(999, 'artist', '周杰伦', 0.3);
  const p3 = await loadUserPref(999);
  if (p3.artist_dist['周杰伦'] === 0.3 && p3.total_plays === 1) passed++;
  else { failed++; console.error('FAIL: bumpPreference', p3); }

  // Test 4: bumpPreference accumulates
  await bumpPreference(999, 'artist', '周杰伦', 0.2);
  const p4 = await loadUserPref(999);
  if (Math.abs(p4.artist_dist['周杰伦'] - 0.5) < 0.001) passed++;
  else { failed++; console.error('FAIL: bumpPreference accumulate', p4.artist_dist['周杰伦']); }

  // Test 5: completeOnboarding
  await completeOnboarding(999, ['zh', 'en'], ['work', 'relax']);
  const p5 = await loadUserPref(999);
  if (p5.onboarding_done && p5.preferred_langs.includes('zh')) passed++;
  else { failed++; console.error('FAIL: completeOnboarding', p5); }

  // Test 6: isOnboardingDone
  const isDone = await isOnboardingDone(999);
  if (isDone === true) passed++;
  else { failed++; console.error('FAIL: isOnboardingDone'); }

  // Cleanup
  delete memStore['user_pref:999'];

  console.log(`[test:userPref] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}