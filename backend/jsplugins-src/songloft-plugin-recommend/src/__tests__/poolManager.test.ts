/// <reference types="@songloft/plugin-sdk" />
// __tests__/poolManager.test.ts

declare const songloft: any;
declare const globalThis: any;

const memStore: Record<string, { value: any; expires_at?: number }> = {};

const mockSongloft = {
  storage: {
    get: async (k: string) => memStore[k] || null,
    set: async (k: string, v: any) => { memStore[k] = { value: v }; },
    delete: async (k: string) => { delete memStore[k]; },
    keys: async () => Object.keys(memStore),
  },
  songs: {
    list: async () => [{ id: 1, title: 'Local A', artist: 'X', duration: 200 }],
    getById: async (id: number) => ({ id, title: 'A', artist: 'X' }),
  },
  playlists: { list: async () => [] },
  log: { info: () => {}, warn: () => {}, error: () => {} },
};

(globalThis as any).songloft = mockSongloft;

// Mock fetch: online search results
(globalThis as any).fetch = async (url: string, opts?: any) => {
  if (url.includes('/online/search')) {
    return {
      ok: true,
      json: async () => ({
        data: [
          { Platform: 'qqmusic', Title: 'Test Online', Artist: 'Artist A', Album: 'A1', Duration: 200, Quality: '320kbps', Artwork: '', Source: {} },
          { Platform: 'netease', Title: 'Test Online 2', Artist: 'Artist B', Album: 'A2', Duration: 250, Quality: 'flac', Artwork: '', Source: {} },
        ],
        total: 2, page: 1, limit: 30,
      }),
    } as any;
  }
  if (url.includes('/online/platforms')) {
    return {
      ok: true,
      json: async () => ({ data: [{ key: 'qqmusic', label: 'QQ', enabled: true }, { key: 'netease', label: '网易云', enabled: true }] }),
    } as any;
  }
  return { ok: false, json: async () => ({ error: 'unknown' }) } as any;
};

import { PoolManager } from '../core/poolManager';

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;

  try {
    const pool = new PoolManager('http://test-host', 'test-token', ['qqmusic', 'netease']);

    // Test 1: getStatus returns initial state
    const status1 = await pool.getStatus();
    if (status1 && status1.total === 0) passed++;
    else { failed++; console.error('FAIL: pool initial status', status1); }

    // Test 2: refreshAll scrapes online
    const meta = await pool.refreshAll();
    if (meta && meta.total > 0) passed++;
    else { failed++; console.error('FAIL: refreshAll', meta); }

    // Test 3: getLangPool filters by language
    const zhPool = await pool.getLangPool('zh');
    if (Array.isArray(zhPool)) passed++;
    else { failed++; console.error('FAIL: getLangPool', zhPool); }
  } catch (err) {
    failed++;
    console.error('FAIL: pool manager exception:', err);
  }

  console.log(`[test:poolManager] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}