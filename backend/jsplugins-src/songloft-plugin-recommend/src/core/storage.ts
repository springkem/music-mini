/// <reference types="@songloft/plugin-sdk" />
// core/storage.ts — KV 存储封装（带 TTL）
// plugin_storage 冇 TTL，所以用 JSON 包 {v, expires_at}

import type { StoredValue } from './types';

const SCOPE = 'recommend:';

/**
 * 读取带过期管理的 KV
 * 返回 null = 唔存在 / 已过期
 */
export async function get<T>(key: string): Promise<{ value: T; fresh: boolean } | null> {
  const raw = await songloft.storage.get(SCOPE + key);
  if (!raw) return null;

  // 兼容旧版本：可能係裸值，亦可能係 StoredValue
  let sv: StoredValue<T>;
  if (typeof raw === 'object' && raw !== null && 'v' in raw && 'expires_at' in raw) {
    sv = raw as StoredValue<T>;
  } else {
    sv = { v: raw as T, expires_at: 0 };
  }

  if (sv.expires_at && sv.expires_at < Date.now()) {
    return null;  // 已过期
  }

  return { value: sv.v, fresh: sv.expires_at === 0 };
}

/**
 * 写入 KV（可选 TTL）
 */
export async function set<T>(key: string, value: T, ttlMs?: number): Promise<void> {
  const sv: StoredValue<T> = {
    v: value,
    expires_at: ttlMs ? Date.now() + ttlMs : 0,
  };
  await songloft.storage.set(SCOPE + key, sv);
}

/**
 * 删除 KV
 */
export async function del(key: string): Promise<void> {
  await songloft.storage.delete(SCOPE + key);
}

/**
 * 列出所有 scope=recommend: 嘅 key（去掉 scope 前缀）
 */
export async function listKeys(): Promise<string[]> {
  const all = await songloft.storage.keys();
  return all
    .filter(k => k.startsWith(SCOPE))
    .map(k => k.slice(SCOPE.length));
}

/**
 * 清理已过期嘅 KV（每 10 分钟跑一次）
 */
export async function cleanupExpired(): Promise<number> {
  const keys = await listKeys();
  let cleaned = 0;
  for (const k of keys) {
    const result = await get(k);  // 过期会返 null
    if (result === null) {
      // 再确认下系真嘅过期咗先删
      const raw = await songloft.storage.get(SCOPE + k);
      if (raw && typeof raw === 'object' && 'expires_at' in raw) {
        const sv = raw as StoredValue<any>;
        if (sv.expires_at && sv.expires_at < Date.now()) {
          await del(k);
          cleaned++;
        }
      }
    }
  }
  return cleaned;
}

/**
 * 通用工具：歌嘅唯一 key
 */
export function songKey(song: { title: string; artist: string }): string {
  return `${song.title}|${song.artist}`.toLowerCase().replace(/\s+/g, ' ').trim();
}
