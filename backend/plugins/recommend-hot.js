// Music Pro — 网易云音乐排行榜插件 (MusicFree 协议兼容)
// 从网易云音乐官方 API 拉取排行榜数据
// 版本: 1.0.0

// ============================================================
// 常量定义
// ============================================================

const BASE_URL = "https://music.163.com";
const API_BASE = BASE_URL + "/api";

// 默认请求头
const DEFAULT_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Referer": "https://music.163.com/",
};

// 排行榜定义（名称 + 网易云歌单 ID）
const TOPLISTS = [
  {
    id: "hot",
    name: "热歌榜",
    description: "云音乐用户一周内收听所有线上歌曲官方TOP排行榜，每日更新。",
    cover: "https://p2.music.126.net/0SUEG8yDACfx0Bw2MYFv4Q==/109951170048519512.jpg",
    playlistId: 3778678,
  },
  {
    id: "rising",
    name: "飙升榜",
    description: "云音乐中每天热度上升最快的100首单曲，每日更新。",
    cover: "https://p2.music.126.net/rIi7Qzy2i2Y_1QD7cd0MYA==/109951170048506929.jpg",
    playlistId: 19723756,
  },
  {
    id: "new",
    name: "新歌榜",
    description: "云音乐用户一周内收听所有新歌（一月内最新发行）官方TOP排行榜，每天更新。",
    cover: "https://p2.music.126.net/5guhqPBTcIrrhLBotgaT6w==/109951170048511751.jpg",
    playlistId: 3779629,
  },
  {
    id: "original",
    name: "原创榜",
    description: "云音乐独立原创音乐人作品官方榜单，以推荐优秀原创作品为目的。每周四更新。",
    cover: "https://p2.music.126.net/BaP9nrocNTL3gGThysv4eQ==/109951170091896587.jpg",
    playlistId: 2884035,
  },
];

// ============================================================
// 工具函数
// ============================================================

/**
 * 安全地发 HTTP 请求（使用 songloft.fetch / 全局 fetch）
 * 返回 Response 对象
 */
async function request(url, options) {
  const opts = options || {};
  const method = opts.method || "GET";
  const headers = { ...DEFAULT_HEADERS, ...(opts.headers || {}) };

  // 优先使用 songloft.fetch（Songloft 沙箱内），降级到全局 fetch
  const fetcher = (typeof songloft !== "undefined" && songloft.fetch) || fetch;

  return fetcher(url, {
    method: method,
    headers: headers,
    body: opts.body,
  });
}

/**
 * 请求并获取 JSON 响应
 */
async function requestJSON(url, options) {
  const resp = await request(url, options);
  if (!resp.ok) {
    throw new Error("HTTP " + resp.status + " for " + url);
  }
  return resp.json();
}

/**
 * 格式化歌曲时长（毫秒 → mm:ss）
 */
function formatDuration(ms) {
  if (!ms || ms <= 0) return 0;
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return (minutes * 60 + seconds) * 1000; // return in ms
}

/**
 * 安全日志
 */
function log(level, msg) {
  try {
    if (typeof songloft !== "undefined" && songloft.logger && songloft.logger[level]) {
      songloft.logger[level]("[recommend-hot] " + msg);
    } else {
      console[level === "error" ? "error" : "log"]("[recommend-hot] " + msg);
    }
  } catch (e) {
    // 忽略日志错误
  }
}

// ============================================================
// 核心 API：MusicFree 协议方法
// ============================================================

/**
 * getTopLists() — 返回排行榜列表
 * 格式: [
 *   { title: "分类名", data: [{ id, title, cover, description }] },
 *   ...
 * ]
 */
async function getTopLists() {
  log("info", "getTopLists called");

  // 只返回一个分类「网易云官方榜」
  return [
    {
      title: "网易云官方榜",
      data: TOPLISTS.map(function (t) {
        return {
          id: t.id,
          title: t.name,
          cover: t.cover,
          description: t.description,
        };
      }),
    },
  ];
}

/**
 * getTopListDetail(topListItem, page) — 返回排行榜内歌曲列表
 * @param {Object} topListItem — 排行榜条目，含 id 字段
 * @param {number} page — 页码，从 1 开始
 * @returns {Object} { isEnd: boolean, musicList: IMusicItem[] }
 *
 * IMusicItem 格式: { id, title, artist, album, artwork, duration, url }
 */
async function getTopListDetail(topListItem, page) {
  const topId = topListItem && topListItem.id;
  const pageNum = page || 1;

  log("info", "getTopListDetail called: id=" + topId + " page=" + pageNum);

  // 找到对应的歌单 ID
  const topDef = findTopList(topId);
  if (!topDef) {
    log("error", "Unknown topList id: " + topId);
    return { isEnd: true, musicList: [] };
  }

  try {
    // 网易云排行榜 API：获取歌单详情
    // 歌单数据包含所有歌曲，一次性返回；page 参数仅在分页场景使用
    const url = API_BASE + "/playlist/detail?id=" + topDef.playlistId;
    const data = await requestJSON(url);

    if (!data || data.code !== 200) {
      log("error", "API returned error: " + JSON.stringify(data));
      return { isEnd: true, musicList: [] };
    }

    const playlist = data.result;
    if (!playlist || !playlist.tracks) {
      log("error", "No tracks in playlist response");
      return { isEnd: true, musicList: [] };
    }

    // 网易云 API 一次性返回所有歌曲（通常 100 首），所以只支持第一页
    const allTracks = playlist.tracks;

    // 分页：每页 50 首
    const PAGE_SIZE = 50;
    const startIndex = (pageNum - 1) * PAGE_SIZE;
    const endIndex = startIndex + PAGE_SIZE;
    const pageTracks = allTracks.slice(startIndex, endIndex);
    const isEnd = endIndex >= allTracks.length;

    // 转换为 IMusicItem 格式
    const musicList = pageTracks.map(function (track) {
      return convertTrackToMusicItem(track);
    });

    log("info", "getTopListDetail result: " + musicList.length + " songs, isEnd=" + isEnd);
    return {
      isEnd: isEnd,
      musicList: musicList,
    };
  } catch (err) {
    log("error", "getTopListDetail failed: " + (err.message || err));
    return { isEnd: true, musicList: [] };
  }
}

/**
 * 根据 id 查找排行榜定义
 */
function findTopList(id) {
  for (var i = 0; i < TOPLISTS.length; i++) {
    if (TOPLISTS[i].id === id) {
      return TOPLISTS[i];
    }
  }
  return null;
}

/**
 * 将网易云 track 对象转换为 IMusicItem 格式
 * 兼容两种字段命名：
 *   - 新版 API (/api/playlist/detail): artists, album, duration
 *   - 旧版/内部 API (ar, al, dt)
 */
function convertTrackToMusicItem(track) {
  // 歌曲 ID
  var id = String(track.id);

  // 歌曲名
  var title = track.name || "";

  // 艺术家（多个用 / 分隔）
  // 兼容 artists（新版）和 ar（内部版）
  var artistsArr = track.artists || track.ar || [];
  var artist = "";
  if (artistsArr && artistsArr.length > 0) {
    artist = artistsArr.map(function (a) { return a.name; }).filter(Boolean).join(" / ");
  }

  // 专辑名
  // 兼容 album（新版）和 al（内部版）
  var albumObj = track.album || track.al || {};
  var album = albumObj.name || "";

  // 封面图
  var artwork = albumObj.picUrl || "";

  // 时长（毫秒）
  // 兼容 duration（新版）和 dt（内部版）
  var duration = track.duration || track.dt || 0;

  // 播放 URL（使用网易云外链播放地址）
  var url = "https://music.163.com/song/media/outer/url?id=" + id + ".mp3";

  return {
    id: id,
    title: title,
    artist: artist,
    album: album,
    artwork: artwork,
    duration: duration,
    url: url,
  };
}

// ============================================================
// 频率限制 / 缓存（Step 4）
// ============================================================

// 简单内存缓存
var cache = {};
var CACHE_TTL = 5 * 60 * 1000; // 5 分钟

/**
 * 带缓存 + 请求间隔 + 重试的 fetch 包装。
 * - 命中缓存直接返回
 * - 发请求前强制等待 1 秒（避免触发网易云 -447 频率限制）
 * - 遇到 -447 错误时退避 2 秒再重试，最多 3 次
 */
async function getCachedOrFetch(key, fetcher) {
  var now = Date.now();
  if (cache[key] && now - cache[key].ts < CACHE_TTL) {
    return cache[key].data;
  }

  // 请求间隔 1 秒
  await new Promise(function (resolve) { setTimeout(resolve, 1000); });

  var lastError;
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      var data = await fetcher();
      cache[key] = { data: data, ts: Date.now() };
      return data;
    } catch (e) {
      lastError = e;
      var msg = (e && e.message) || String(e);
      // 网易云频率限制（-447）→ 退避 2 秒再重试
      if (msg.indexOf("-447") !== -1) {
        await new Promise(function (resolve) { setTimeout(resolve, 2000); });
        continue;
      }
      throw e;
    }
  }
  throw lastError;
}

// ============================================================
// HTTP 路由包装（供 songloft 后端 InvokeHTTP 调用）
// ============================================================

/**
 * onHTTPRequest — 将插件能力暴露为类 HTTP 路由，供 songloft 后端
 * 通过 pluginManager.InvokeHTTP(ctx, "recommend-hot", method, path, query, body) 调用。
 *
 * 路由：
 *   GET /toplists          → 返回排行榜列表
 *   GET /toplist/:id?page=1 → 返回某榜歌曲
 */
async function onHTTPRequest(req) {
  try {
    // req.path 可能带或不带前导斜杠，统一处理
    var rawPath = (req && req.path) || "/";
    if (rawPath[0] !== "/") rawPath = "/" + rawPath;
    // 去掉尾部斜杠
    var pathname = rawPath.replace(/\/+$/, "");
    var method = (req && req.method) || "GET";

    // GET /toplists → 返回排行榜列表
    if (pathname === "/toplists" && method === "GET") {
      var result = await getTopLists();
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(result),
      };
    }

    // GET /toplist/:id?page=1 → 返回某榜歌曲
    var toplistMatch = pathname.match(/^\/toplist\/(.+)$/);
    if (toplistMatch && method === "GET") {
      var id = toplistMatch[1];
      var searchParams = new URLSearchParams((req && req.query) || "");
      var page = parseInt(searchParams.get("page") || "1", 10);
      var detail = await getTopListDetail({ id: id }, page);
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(detail),
      };
    }

    return { statusCode: 404, headers: {}, body: "Not found" };
  } catch (e) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: (e && e.message) || String(e) }),
    };
  }
}

// 注册为全局 handler（songloft 沙箱通过 globalThis 取 onHTTPRequest）
if (typeof globalThis !== "undefined") {
  globalThis.onHTTPRequest = onHTTPRequest;
}

// ============================================================
// 模块导出（MusicFree 协议要求）
// ============================================================

// 使用 globalThis 确保在沙箱中可访问
if (typeof globalThis !== "undefined") {
  globalThis.getTopLists = getTopLists;
  globalThis.getTopListDetail = getTopListDetail;
}

// 同时支持 module.exports（如果沙箱支持 CommonJS-like）
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    platform: "网易云排行榜",
    author: "music-mini team",
    getTopLists: getTopLists,
    getTopListDetail: getTopListDetail,
    onHTTPRequest: onHTTPRequest,
    getCachedOrFetch: getCachedOrFetch,
  };
}