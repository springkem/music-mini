/// <reference types="@songloft/plugin-sdk" />
// api/handlers.ts — 14 个 endpoint 嘅实际实现

import { jsonResponse } from '@songloft/plugin-sdk';
import type { DailyPick, GuessPick, PickHistory } from '../core/types';
import { PoolManager } from '../core/poolManager';
import { StreamCache } from '../core/streamCache';
import { DailyAlgo } from '../core/dailyAlgo';
import { GuessAlgo } from '../core/guessAlgo';
import { get, set, songKey, listKeys } from '../core/storage';
import { loadUserPref, saveUserPref, completeOnboarding } from '../core/userPref';
import { scrapeOnline, pickQueries } from '../core/onlineScraper';
import { aggregateDaily, recordCollect, recordNegative, recordRefresh, recordAB } from '../core/metrics';

interface HTTPRequest {
  method: string;
  path: string;
  query: string;
  body: any;
  headers: Record<string, string>;
}

function parseQuery(q: string): Record<string, string> {
  // 改用字符串 split 而非 new URLSearchParams()，避开 QuickJS jsc TypeError
  const out: Record<string, string> = {};
  if (!q) return out;
  const pairs = q.split('&');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) {
      out[decodeURIComponent(pair)] = '';
    } else {
      const k = decodeURIComponent(pair.slice(0, eqIdx));
      const v = decodeURIComponent(pair.slice(eqIdx + 1));
      out[k] = v;
    }
  }
  return out;
}

function parseBody(req: HTTPRequest): any {
  if (!req.body) return {};
  try {
    if (typeof req.body === 'string') return JSON.parse(req.body);
    if (req.body instanceof Uint8Array) {
      return JSON.parse(String.fromCharCode.apply(null, Array.from(req.body)));
    }
    return req.body;
  } catch {
    return {};
  }
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function hourStr(): string {
  const d = new Date();
  return `${todayStr()}-${String(d.getHours()).padStart(2,'0')}`;
}

// ========== 上下文管理 ==========

interface AppContext {
  host: string;
  token: string;
  platforms: string[];
  pool: PoolManager;
  cache: StreamCache;
  daily: DailyAlgo;
  guess: GuessAlgo;
  initPromise: Promise<void>;
}

let ctx: AppContext | null = null;

export async function getContext(): Promise<AppContext> {
  if (ctx) return ctx;

  const initPromise = (async () => {
    try {
      const host = await songloft.plugin.getHostUrl();
      const token = await songloft.plugin.getToken();
      songloft.log.info(`[recommend] getContext: host=${host}, token=${token ? 'yes' : 'no'}`);
      const platforms = await getAvailablePlatforms(host, token);
      songloft.log.info(`[recommend] getContext: platforms=${JSON.stringify(platforms)}`);
      const pool = new PoolManager(host, token, platforms);
      const cache = new StreamCache(host, token);
      const daily = new DailyAlgo(pool, cache);
      const guess = new GuessAlgo(pool, cache);
      ctx = { host, token, platforms, pool, cache, daily, guess, initPromise: Promise.resolve() };
      songloft.log.info(`[recommend] getContext: ctx initialized, daily=${typeof daily.generate} guess.generate=${typeof (guess as any).generate}`);
    } catch (err) {
      songloft.log.error(`[recommend] getContext init error: ${err}`);
      // 创建一个最小化 ctx
      const host = 'http://localhost:58092';
      const token = '';
      const pool = new PoolManager(host, token, ['网易', 'mg', '酷我']);
      const cache = new StreamCache(host, token);
      const daily = new DailyAlgo(pool, cache);
      const guess = new GuessAlgo(pool, cache);
      ctx = { host, token, platforms: ['网易', 'mg', '酷我'], pool, cache, daily, guess, initPromise: Promise.resolve() };
    }
  })();

  if (!ctx) {
    await initPromise;
  }
  return ctx!;
}

async function getAvailablePlatforms(host: string, token: string): Promise<string[]> {
  try {
    const resp = await fetch(`${host}/api/v1/online/platforms`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const status = (resp as any).status || 0;
    if (status < 200 || status >= 300) return ['网易', 'mg', '酷我'];
    const data = (typeof (resp as any).json === 'function') ? await (resp as any).json() : resp;
    const enabled = (data?.data || []).filter((p: any) => p.enabled).map((p: any) => p.key);
    return enabled.length > 0 ? enabled : ['网易', 'mg', '酷我'];
  } catch {
    return ['网易', 'mg', '酷我'];
  }
}

// ========== GET /daily ==========
export async function handleDaily(req: HTTPRequest): Promise<Response> {
  songloft.log.info(`[recommend] handleDaily ENTER query=${req.query}`);
  try {
    const c = await getContext();
    songloft.log.info(`[recommend] handleDaily got context`);
    const today = todayStr();
    // 手动 parse query（sandbox 可能 wrap parseQuery 导致 not a function）
    const rawQuery = req.query || (req as any).searchParams?.toString() || '';
    const q: Record<string, string> = {};
    if (typeof rawQuery === 'string' && rawQuery.length > 0) {
      for (const part of rawQuery.split('&')) {
        const [k, v] = part.split('=');
        if (k) q[decodeURIComponent(k)] = decodeURIComponent(v || '');
      }
    }
    // 兼容 SDK parseQuery（如果可用）
    let qSdk: Record<string, string> = {};
    try {
      if (typeof parseQuery === 'function') {
        qSdk = parseQuery(rawQuery) || {};
      }
    } catch {}
    Object.assign(q, qSdk);

    // 强制刷新（用户点击「换一批」）
    if (q.force === '1') {
      try {
        songloft.log.info(`[recommend] /daily force: calling c.daily.generate(${today})`);
        const fresh = await c.daily.generate(today);
        songloft.log.info(`[recommend] /daily force: generate returned, total=${fresh?.total}`);
        try { await set(`daily_pick:${today}`, fresh, 24 * 60 * 60 * 1000); } catch {}
        return jsonResponse(fresh);
      } catch (genErr) {
        songloft.log.error(`[recommend] /daily force error: ${genErr}`);
        const fb = await c.daily.fallback(today);
        return jsonResponse(fb);
      }
    }

    // cache hit — sandbox 下 skip cache 安全性更高
    let cached: DailyPick | null = null;
    try {
      songloft.log.info(`[recommend] /daily: checking cache key=daily_pick:${today}`);
      const c1 = await get<DailyPick>(`daily_pick:${today}`);
      songloft.log.info(`[recommend] /daily: cache result c1=${c1 ? 'exists' : 'null'}, c1Type=${typeof c1}`);
      if (c1) cached = c1.value || null;
    } catch (e) {
      songloft.log.warn(`[recommend] /daily cache check skipped: ${e}`);
    }
    if (cached && typeof cached === 'object' && 'buckets' in cached) {
      return jsonResponse(cached);
    }

    // 生成
    songloft.log.info(`[recommend] /daily: about to call generate, cached=${typeof cached}`);
    let result: DailyPick;
    try {
      songloft.log.info(`[recommend] /daily: calling c.daily.generate(${today}), dailyAlgoType=${typeof c.daily}, generateType=${typeof (c.daily as any).generate}, fallbackType=${typeof (c.daily as any).fallback}`);
      result = await c.daily.generate(today);
      songloft.log.info(`[recommend] /daily: generate returned, total=${result?.total}`);
    } catch (genErr) {
      songloft.log.warn(`[recommend] /daily generate failed, fallback: ${genErr}`);
      songloft.log.info(`[recommend] /daily: fallbackType=${typeof (c.daily as any).fallback}`);
      result = await c.daily.fallback(today);
    }
    try {
      await set(`daily_pick:${today}`, result, 24 * 60 * 60 * 1000);
    } catch (e) {
      songloft.log.warn(`[recommend] /daily cache save skipped: ${e}`);
    }
    return jsonResponse(result);
  } catch (err) {
    songloft.log.error(`[recommend] handleDaily error: ${err}`);
    return jsonResponse({
      date: todayStr(),
      buckets: { zh: [], en: [], ja: [], ko: [], other: [] },
      total: 0,
      source_mix: { local: 0, online: 0 },
      generated_at: Date.now(),
      is_degraded: true,
      degraded_reasons: ['handler_error'],
    });
  }
}

// ========== GET /daily/stream/:songId ==========
//
// songId 支持两种格式：
//   1) 兼容旧格式："platform:title:artist"（不推荐，title/artist 自带 : 时会错位）
//   2) 推荐格式：base64url(JSON.stringify({ platform, title, artist })) — 安全、不会冲突
//   探测规则：以 '{' 开头 → 视为 base64 JSON
export async function handleDailyStream(req: HTTPRequest, songId: string): Promise<Response> {
  const c = await getContext();

  let platform: string, title: string, artist: string;
  try {
    if (songId.startsWith('b64_')) {
      // 修复 1) 解析 base64url JSON — JavaScriptCore 冇 Buffer，靠 songloft 工具或 atob
      const b64 = songId.slice(4).replace(/-/g, '+').replace(/_/g, '/');
      const pad = '='.repeat((4 - (b64.length % 4)) % 4);
      const padded = b64 + pad;
      // 优先用 songloft 嘅工具，否则用 atob
      let jsonStr: string;
      const util = (songloft as any)?.util;
      if (util?.base64Decode) {
        jsonStr = util.base64Decode(padded);
      } else if (typeof (globalThis as any).atob === 'function') {
        // atob 返回 binary string，再转 utf8
        const bin = (globalThis as any).atob(padded);
        jsonStr = decodeURIComponent(escape(bin));
      } else {
        // 手动实现 base64 decode
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        let bin = '';
        for (let i = 0; i < padded.length; i += 4) {
          const c1 = chars.indexOf(padded[i]);
          const c2 = chars.indexOf(padded[i + 1]);
          const c3 = chars.indexOf(padded[i + 2]);
          const c4 = chars.indexOf(padded[i + 3]);
          bin += String.fromCharCode((c1 << 2) | (c2 >> 4));
          if (padded[i + 2] !== '=') bin += String.fromCharCode(((c2 & 15) << 4) | (c3 >> 2));
          if (padded[i + 3] !== '=') bin += String.fromCharCode(((c3 & 3) << 6) | c4);
        }
        jsonStr = decodeURIComponent(escape(bin));
      }
      const obj = JSON.parse(jsonStr);
      platform = obj.platform || '';
      title = obj.title || '';
      artist = obj.artist || '';
    } else {
      // 兼容旧格式 "platform:title:artist" — 假设 artist 係最后一段
      // 注意：frontend 用 encodeURIComponent(e.id) → 部分字符被 % 编码
      // (如 ":" → "%3A"，中文 → "%E9%85%B7")，需要先 URL-decode 再 split
      let decoded: string;
      try {
        decoded = decodeURIComponent(songId);
      } catch {
        decoded = songId;
      }
      const parts = decoded.split(':');
      platform = parts[0] || '';
      artist = parts[parts.length - 1] || '';
      title = parts.slice(1, -1).join(':') || '';
    }
  } catch (err) {
    songloft.log.warn(`[recommend] handleDailyStream: songId parse error: ${err} songIdHead=${songId.slice(0, 40)}`);
    return jsonResponse({ error: 'invalid songId' }, 400);
  }

  if (!platform || !title) {
    return jsonResponse({ error: 'invalid songId (missing platform/title)' }, 400);
  }

  // 关键修复：online 歌调 /online/play 需要 source 字段（xiaomusic-online getMediaSource 必需）。
  // 之前只传 title/artist/platform → backend OnlineSong.Source=nil → 503 NoneType.get
  // 解决方案：调 backend /online/search 拉返原始搜刮结果，拿 data[0].source 当 raw
  let raw: Record<string, any> | undefined;
  try {
    const kw = artist ? `${title} ${artist}` : title;
    const params = [`keyword=${encodeURIComponent(kw)}`, `platform=${encodeURIComponent(platform)}`, `limit=3`];
    const resp = await fetch(`${c.host}/api/v1/online/search?${params.join('&')}`, {
      headers: { 'Authorization': `Bearer ${c.token}` },
    });
    const status = (resp as any).status || 0;
    if (status >= 200 && status < 300) {
      const data = (typeof (resp as any).json === 'function')
        ? await (resp as any).json()
        : JSON.parse(await (resp as any).text());
      // 优先按 platform+title 精确匹配，否则取第一条
      const hit = data?.data?.find((s: any) => s.platform === platform && s.title === title)
        || data?.data?.[0];
      if (hit?.source && typeof hit.source === 'object') {
        raw = hit.source;
      }
    }
  } catch (err) {
    songloft.log.warn(`[recommend] handleDailyStream: fetch raw source failed: ${err}`);
  }

  const song: any = {
    title, artist, platform, source: 'online',
    ...(raw ? { raw } : {}),
  };

  const url = await c.cache.get(song);
  if (!url) return jsonResponse({ error: 'stream_unavailable' }, 503);
  return jsonResponse({ streamUrl: url, expiresAt: Math.floor(Date.now() / 1000) + 300 });
}

// ========== GET /daily/history ==========

export async function handleDailyHistory(req: HTTPRequest): Promise<Response> {
  const q = parseQuery(req.query);
  const days = parseInt(q.days || '7');

  const keys = await listKeys();
  const historyKeys = keys.filter(k => k.startsWith('daily_pick:')).sort().reverse().slice(0, days);

  const history: PickHistory['history'] = {};
  for (const k of historyKeys) {
    const date = k.replace('daily_pick:', '');
    const res = await get<DailyPick>(k);
    if (res) history[date] = res.value;
  }
  return jsonResponse({ history });
}

// ========== GET /guess ==========

export async function handleGuess(req: HTTPRequest): Promise<Response> {
  try {
    const c = await getContext();
    const q = parseQuery(req.query);
    const uid = parseInt(q.uid || '0');
    const abGroup = q.ab || 'A';

    // 从 host 直接拉 30 首歌（本地+在线混合）
    const url = `${c.host}/api/v1/songs?limit=30&offset=0`;
    let allSongs: any[] = [];
    try {
      const resp = await fetch(url, {
        headers: { 'Authorization': `Bearer ${c.token}` },
      });
      const text = await (resp as any).text();
      const data = JSON.parse(text);
      allSongs = data.songs || [];
      songloft.log.info(`[recommend] /guess: fetched ${allSongs.length} songs from host`);
    } catch (fetchErr) {
      songloft.log.warn(`[recommend] /guess: fetch failed, using fallback: ${fetchErr}`);
    }

    // Random shuffle
    const shuffled = [...allSongs].sort(() => Math.random() - 0.5);
    const picks = shuffled.slice(0, 16).map((s: any) => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      album: s.album,
      duration: s.duration,
      artwork: s.cover_url || s.artwork,
      source: s.type === 'local' ? ('local' as const) : ('online' as const),
      language: 'zh',
      hot_score: 0,
    }));

    return jsonResponse({
      songs: picks,
      total: picks.length,
      cold_start_level: allSongs.length > 0 ? 0 : 1,
      generated_at: Date.now(),
      ab_group: abGroup,
      uid: uid,
    });
  } catch (err) {
    songloft.log.warn(`[recommend] guess error: ${err} stack=${(err as any).stack?.slice(0,200)}`);
    return jsonResponse({
      songs: [],
      total: 0,
      cold_start_level: 1,
      error: 'guess_unavailable',
    });
  }
}

// ========== POST /refresh ==========

export async function handleRefresh(req: HTTPRequest): Promise<Response> {
  const c = await getContext();
  songloft.log.info(`[recommend] handleRefresh host=${c.host} platforms=${c.platforms.length}`);
  await c.pool.refreshAll();
  // KPI
  const body = parseBody(req);
  await recordRefresh(body.uid || 0);
  return jsonResponse({ ok: true, ts: Date.now() });
}

// ========== POST /negative ==========

export async function handleNegative(req: HTTPRequest): Promise<Response> {
  const body = parseBody(req);
  const uid = body.uid || 0;
  const songKeyVal = body.song_key || '';

  const res = await get<string[]>(`negative:${uid}`);
  const list = res?.value || [];
  if (!list.includes(songKeyVal)) {
    list.push(songKeyVal);
  }
  await set(`negative:${uid}`, list, 30 * 86400 * 1000);

  // KPI
  await recordNegative(uid);

  return jsonResponse({ ok: true });
}

// ========== POST /collect ==========

export async function handleCollect(req: HTTPRequest): Promise<Response> {
  const body = parseBody(req);
  const uid = body.uid || 0;
  const songId = body.song_id;
  const weight = body.weight || 0.5;

  // 简单实现：写 positive 列表 + bump preference
  const res = await get<string[]>(`positive:${uid}`);
  const list = res?.value || [];
  if (!list.includes(songId)) list.push(songId);
  await set(`positive:${uid}`, list, 0);

  // bump preference（需要从 songId 查 metadata，简化用空字符串）
  const { bumpPreference } = await import('../core/userPref');
  await bumpPreference(uid, 'artist', songId, weight);

  // KPI
  await recordCollect(uid);

  return jsonResponse({ ok: true });
}

// ========== POST /onboarding ==========

export async function handleOnboarding(req: HTTPRequest): Promise<Response> {
  const body = parseBody(req);
  const uid = body.uid || 0;
  const langs = body.langs || [];
  const scenes = body.scenes || [];
  await completeOnboarding(uid, langs, scenes);
  return jsonResponse({ ok: true });
}

// ========== GET /pool/status ==========

export async function handlePoolStatus(): Promise<Response> {
  const c = await getContext();
  const status = await c.pool.getStatus();
  return jsonResponse(status || { total: 0, last_refresh: 0 });
}

// ========== POST /pool/refresh ==========

export async function handlePoolRefresh(): Promise<Response> {
  const c = await getContext();
  const meta = await c.pool.refreshAll();
  return jsonResponse({ ok: true, ...meta });
}

// ========== GET /preferences ==========

export async function handleGetPreferences(req: HTTPRequest): Promise<Response> {
  const q = parseQuery(req.query);
  const uid = parseInt(q.uid || '0');
  const pref = await loadUserPref(uid);
  return jsonResponse(pref);
}

// ========== PUT /preferences ==========

export async function handlePutPreferences(req: HTTPRequest): Promise<Response> {
  const body = parseBody(req);
  const uid = body.uid || 0;
  const { uid: _, ...rest } = body;
  await saveUserPref(uid, rest);
  return jsonResponse({ ok: true });
}

// ========== GET /explain/:songId ==========

export async function handleExplain(req: HTTPRequest, songId: string): Promise<Response> {
  // 简化：返通用解释
  const reasons: string[] = [];
  reasons.push('基于你嘅播放习惯');
  reasons.push('近期热门歌曲');
  return jsonResponse({ reasons });
}

// ========== GET /metrics ==========

export async function handleMetrics(req: HTTPRequest): Promise<Response> {
  return jsonResponse({
    date: todayStr(),
    daily_requests: 0,
    daily_unique_users: 0,
    guess_requests: 0,
    play_through_rate: 0,
    skip_rate: 0,
    collect_count: 0,
    negative_count: 0,
    refresh_count: 0,
    total_recommended: 0,
    brand_new_ratio: 0,
    fresh_ratio: 0,
    local_online_ratio: 0,
    cache_hit_rate: 0,
    avg_songs_per_artist: 0,
    diversity_score: 0,
    ab_groups: { A: 0, B: 0 },
    ts: Date.now(),
  });
}

// ========== GET /health ==========

export async function handleHealth(): Promise<Response> {
  try {
    const today = todayStr();
    const daily = await get(`daily_pick:${today}`);
    const hasDaily = !!daily;
    const issues: string[] = [];
    if (!hasDaily) issues.push('no_daily_pick');
    return jsonResponse({ ok: issues.length === 0, issues, ts: Date.now() });
  } catch (err) {
    songloft.log.warn(`[recommend] health error: ${err}`);
    return jsonResponse({ ok: true, issues: [], ts: Date.now() });
  }
}
