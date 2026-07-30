/// <reference types="@songloft/plugin-sdk" />
// core/userPref.ts — 用户偏好管理
// 标签 / 歌手 / 语言分布

import type { UserPref, Lang } from './types';
import { get, set } from './storage';

const PREF_KEY = (uid: number) => `user_pref:${uid}`;

export const DEFAULT_PREF: Omit<UserPref, 'uid'> = {
  tag_dist: {},
  artist_dist: {},
  lang_dist: { zh: 0, en: 0, ja: 0, ko: 0, other: 0 },
  last_updated: 0,
  total_plays: 0,
  onboarding_done: false,
  preferred_langs: [],
  preferred_scenes: [],
};

export async function loadUserPref(uid: number): Promise<UserPref> {
  const res = await get<UserPref>(PREF_KEY(uid));
  if (!res) return { uid, ...DEFAULT_PREF };
  return { ...DEFAULT_PREF, ...res.value, uid };
}

export async function saveUserPref(uid: number, pref: Partial<UserPref>): Promise<void> {
  const current = await loadUserPref(uid);
  const merged = {
    ...current,
    ...pref,
    uid,
    last_updated: Date.now(),
  };
  await set(PREF_KEY(uid), merged, 0);
}

export async function bumpPreference(
  uid: number,
  field: 'tag' | 'artist' | 'lang',
  key: string,
  weight: number,
): Promise<void> {
  const pref = await loadUserPref(uid);
  if (field === 'tag') {
    pref.tag_dist[key] = (pref.tag_dist[key] || 0) + weight;
  } else if (field === 'artist') {
    pref.artist_dist[key] = (pref.artist_dist[key] || 0) + weight;
  } else if (field === 'lang') {
    const lang = key as Lang;
    pref.lang_dist[lang] = (pref.lang_dist[lang] || 0) + weight;
  }
  pref.total_plays++;
  pref.last_updated = Date.now();
  await saveUserPref(uid, pref);
}

export async function isOnboardingDone(uid: number): Promise<boolean> {
  const pref = await loadUserPref(uid);
  return pref.onboarding_done;
}

export async function completeOnboarding(
  uid: number,
  langs: Lang[],
  scenes: string[],
): Promise<void> {
  await saveUserPref(uid, {
    onboarding_done: true,
    preferred_langs: langs,
    preferred_scenes: scenes,
  });
}
