/**
 * 本地测试脚本 — 验证 recommend-hot.js 插件逻辑
 * 独立运行，不依赖后端引擎
 */

// 加载插件代码
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const pluginSrc = fs.readFileSync(
  path.join(__dirname, 'recommend-hot.js'),
  'utf-8'
);

// 模拟 songloft 环境
globalThis.songloft = {
  logger: {
    info: function(msg) { console.log('[INFO]', msg); },
    warn: function(msg) { console.warn('[WARN]', msg); },
    error: function(msg) { console.error('[ERROR]', msg); },
  },
};

// 注入全局 fetch（Node.js 18+ 原生支持）
globalThis.fetch = fetch;

const sandbox = {
  globalThis: globalThis,
  console: console,
  fetch: globalThis.fetch,
  songloft: globalThis.songloft,
  module: { exports: {} },
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
};

const ctx = vm.createContext(sandbox);
vm.runInContext(pluginSrc, ctx);

const { getTopLists, getTopListDetail } = sandbox.globalThis;

function sleep(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

async function main() {
  console.log('========================================');
  console.log('  recommend-hot 插件本地测试');
  console.log('========================================\n');

  // 测试 1: getTopLists
  console.log('--- 测试 1: getTopLists() ---');
  const topLists = await getTopLists();
  console.log('分类数:', topLists.length);
  console.log('排行榜数:', topLists[0].data.length);
  topLists[0].data.forEach(function(t) {
    console.log('  -', t.id, ':', t.title);
  });
  console.log();

  // 测试 2: 热歌榜
  console.log('--- 测试 2: getTopListDetail({id:"hot"}, 1) ---');
  await sleep(2000); // 避免限流
  try {
    const result = await getTopListDetail({ id: "hot" }, 1);
    console.log('isEnd:', result.isEnd);
    console.log('歌曲数:', result.musicList.length);
    if (result.musicList.length > 0) {
      console.log('\n前 3 首歌:');
      result.musicList.slice(0, 3).forEach(function(m, i) {
        console.log('  ' + (i+1) + '. ' + m.title + ' - ' + m.artist);
        console.log('     album:', m.album);
        console.log('     artwork:', m.artwork ? m.artwork.substring(0, 60) + '...' : '(空)');
        console.log('     duration:', m.duration, 'ms');
        console.log('     url:', m.url);
      });
    }
  } catch (err) {
    console.error('测试 2 失败:', err.message);
  }
  console.log();

  // 测试 3: 飙升榜
  console.log('--- 测试 3: getTopListDetail({id:"rising"}, 1) ---');
  await sleep(2000);
  try {
    const result = await getTopListDetail({ id: "rising" }, 1);
    console.log('isEnd:', result.isEnd);
    console.log('歌曲数:', result.musicList.length);
    if (result.musicList.length > 0) {
      console.log('第一首:', result.musicList[0].title, '-', result.musicList[0].artist);
    }
  } catch (err) {
    console.error('测试 3 失败:', err.message);
  }
  console.log();

  // 测试 4: 新歌榜
  console.log('--- 测试 4: getTopListDetail({id:"new"}, 1) ---');
  await sleep(2000);
  try {
    const result = await getTopListDetail({ id: "new" }, 1);
    console.log('isEnd:', result.isEnd);
    console.log('歌曲数:', result.musicList.length);
    if (result.musicList.length > 0) {
      console.log('第一首:', result.musicList[0].title, '-', result.musicList[0].artist);
    }
  } catch (err) {
    console.error('测试 4 失败:', err.message);
  }
  console.log();

  // 测试 5: 验证必填字段
  console.log('--- 测试 5: 验证 IMusicItem 必填字段 ---');
  await sleep(2000);
  try {
    const result = await getTopListDetail({ id: "hot" }, 1);
    if (result.musicList.length > 0) {
      const allValid = result.musicList.every(function(item) {
        return item.id && item.title && item.artist;
      });
      console.log('所有歌曲都有 id/title/artist:', allValid);
      const hasUrl = result.musicList.every(function(item) { return !!item.url; });
      console.log('所有歌曲都有 url:', hasUrl);
      const hasArtwork = result.musicList.every(function(item) { return !!item.artwork; });
      console.log('所有歌曲都有 artwork:', hasArtwork);
      const hasAlbum = result.musicList.every(function(item) { return !!item.album; });
      console.log('所有歌曲都有 album:', hasAlbum);
    } else {
      console.log('（限流导致无数据，跳过验证）');
    }
  } catch (err) {
    console.error('测试 5 失败:', err.message);
  }
  console.log();

  // 测试 6: 分页 — 第二页
  console.log('--- 测试 6: 分页 (page 2) ---');
  await sleep(2000);
  try {
    const result = await getTopListDetail({ id: "hot" }, 2);
    console.log('isEnd:', result.isEnd);
    console.log('歌曲数:', result.musicList.length);
    if (result.musicList.length > 0) {
      console.log('第二页第一首:', result.musicList[0].title, '-', result.musicList[0].artist);
    }
  } catch (err) {
    console.error('测试 6 失败:', err.message);
  }

  console.log('\n========================================');
  console.log('  测试完成');
  console.log('========================================');
}

main().catch(function(err) {
  console.error('测试脚本异常:', err);
  process.exit(1);
});