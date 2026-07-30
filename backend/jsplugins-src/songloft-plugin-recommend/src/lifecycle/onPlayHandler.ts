/// <reference types="@songloft/plugin-sdk" />
// lifecycle/onPlayHandler.ts — 播放事件处理（v0.2 完整版）

import { get, set, songKey } from '../core/storage';
import { bumpPreference, loadUserPref } from '../core/userPref';
import { recordPlay, recordSkip } from '../core/metrics';

interface PlayEvent {
  type: 'play' | 'finish' | 'skip';
  song: { id: string; title: string; artist: string };
  source: string;
  timestamp: number;
}

/**
 * 播放事件回调（P0 默认 uid=0，后续 P4 接 user context）
 */
export async function onPlayEvent(event: PlayEvent): Promise<void> {
  const uid = await getUidFromContext();
  if (uid === null) return;  // 未登录，跳过

  const k = songKey(event.song);
  const logKey = `play_log:${uid}:${k}:${event.timestamp}`;

  try {
    // 1. 写 play_log (90 天过期)
    await set(logKey, {
      event: event.type,
      song_id: event.song.id,
      played_at: event.timestamp,
      completed: event.type === 'finish',
    }, 90 * 86400 * 1000);

    // 2. 更新偏好权重
    if (event.type === 'play') {
      await bumpPreference(uid, 'artist', event.song.artist, 0.1);
    } else if (event.type === 'finish') {
      await bumpPreference(uid, 'artist', event.song.artist, 0.2);
    } else if (event.type === 'skip') {
      await bumpPreference(uid, 'artist', event.song.artist, -0.05);
    }

    // 3. 维护 recent_plays (最多 50 首)
    await updateRecentPlays(uid, k);

    // 4. 记录 KPI
    if (event.type === 'finish') {
      await recordPlay('daily', true);
    } else if (event.type === 'skip') {
      await recordSkip('daily');
    } else {
      await recordPlay('daily', false);
    }

    // 5. 更新 last_played
    await set(`last_played:${uid}`, k);
  } catch (err) {
    songloft.log.warn(`[recommend] onPlayEvent error: ${err}`);
  }
}

async function getUidFromContext(): Promise<number | null> {
  // 简化：从 KV 读当前登录用户（前端会更新呢个值）
  const res = await get<number>('current_uid');
  return res?.value ?? 0;
}

async function updateRecentPlays(uid: number, k: string): Promise<void> {
  const res = await get<string[]>(`recent_plays:${uid}`);
  const list = res?.value || [];
  const filtered = list.filter(x => x !== k);
  filtered.unshift(k);
  await set(`recent_plays:${uid}`, filtered.slice(0, 50), 0);
}
