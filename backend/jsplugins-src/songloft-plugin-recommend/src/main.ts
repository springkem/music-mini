/// <reference types="@songloft/plugin-sdk" />
// main.ts — 插件入口（v0.2.0 完整 endpoint）

import { createRouter, jsonResponse } from '@songloft/plugin-sdk';
import { onInit, onUnload } from './lifecycle/init';
import {
  handleDaily,
  handleDailyStream,
  handleDailyHistory,
  handleGuess,
  handleRefresh,
  handleNegative,
  handleCollect,
  handleOnboarding,
  handlePoolStatus,
  handlePoolRefresh,
  handleMetrics,
  handleHealth,
  handleGetPreferences,
  handlePutPreferences,
  handleExplain,
  getContext,
} from './api/handlers';

const router = createRouter();

// ========== P0 验证端点 ==========

router.get('/health', handleHealth);

router.get('/info', async () => {
  return jsonResponse({
    name: '智能推荐',
    version: '0.2.0',
    phase: 'P1+P2+P3 完成，等待 P4-P7',
  });
});

// ========== 14 个 endpoint（实装）==========

router.get('/daily', handleDaily);

// /daily/stream/:songId — 使用 SDK 原生 path param
router.get('/daily/stream/:songId', async (req, params) => {
  return handleDailyStream(req, params.songId || '');
});

router.get('/daily/history', handleDailyHistory);

router.get('/guess', handleGuess);

router.post('/refresh', handleRefresh);

router.post('/negative', handleNegative);

router.post('/collect', handleCollect);

router.post('/onboarding', handleOnboarding);

router.get('/pool/status', handlePoolStatus);

router.post('/pool/refresh', handlePoolRefresh);

router.get('/metrics', handleMetrics);

router.get('/preferences', handleGetPreferences);

router.put('/preferences', handlePutPreferences);

router.get('/explain/:songId', async (req, params) => {
  return handleExplain(req, params.songId || '');
});

// ========== 生命周期 ==========

declare global {
  // eslint-disable-next-line no-var
  var __recommend_initialized: boolean;
  // eslint-disable-next-line no-var
  var onHTTPRequest: (req: any) => any;
  // eslint-disable-next-line no-var
  var onInit: () => Promise<void>;
  // eslint-disable-next-line no-var
  var onUnload: () => void;
}

globalThis.__recommend_initialized = false;

// ========== 关键：注册 globalThis hooks ==========
// Music Pro 通过 globalThis.onHTTPRequest dispatch HTTP 请求到 plugin
globalThis.onHTTPRequest = (req: any) => router.handle(req);

globalThis.onInit = async () => {
  if (globalThis.__recommend_initialized) return;
  await onInit();
  // 预热 context
  await getContext();
  globalThis.__recommend_initialized = true;
  songloft.log.info('[recommend] context initialized');
};

globalThis.onUnload = () => {
  onUnload();
  globalThis.__recommend_initialized = false;
};
