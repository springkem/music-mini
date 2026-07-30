/// <reference types="@songloft/plugin-sdk" />
// __tests__/streamCache.test.ts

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
  log: { info: () => {}, warn: () => {}, error: () => {} },
};

(globalThis as any).songloft = mockSongloft;

// Mock fetch
let mockFetchResponse: { ok: boolean; data: any } = { ok: true, data: { streamUrl: 'http://test/stream', expiresAt: Date.now() + 300000 } };

(globalThis as any).fetch = async (url: string, opts?: any) => {
  if (mockFetchResponse.ok) {
    return {
      ok: true,
      json: async () => mockFetchResponse.data,
    } as any;
  }
  return { ok: false, json: async () => ({ error: 'mock fail' }) } as any;
};

import { StreamCache } from '../core/streamCache';

export async function runTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0, failed = 0;
  const cache = new StreamCache('http://test-host', 'test-token');

  // Test 1: First call hits backend
  const song = { title: 'A', artist: 'B', platform: 'qqmusic', source: 'online' };
  const url1 = await cache.get(song);
  if (url1 === 'http://test/stream') passed++;
  else { failed++; console.error('FAIL: cache get first', url1); }

  // Test 2: Second call hits L1 cache (no fetch needed)
  mockFetchResponse = { ok: false, data: null };  // simulate fetch failure
  const url2 = await cache.get(song);
  if (url2 === 'http://test/stream') passed++;
  else { failed++; console.error('FAIL: cache get second', url2); }

  // Test 3: Cache miss returns null
  const song2 = { title: 'C', artist: 'D', platform: 'netease', source: 'online' };
  const url3 = await cache.get(song2);
  if (url3 === null) passed++;
  else { failed++; console.error('FAIL: cache miss', url3); }

  console.log(`[test:streamCache] ${passed} passed, ${failed} failed`);
  return { passed, failed };
}