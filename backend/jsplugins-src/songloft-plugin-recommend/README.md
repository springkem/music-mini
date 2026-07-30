# Songloft Plugin: 智能推荐 (Recommend)

> 每日推荐（4 层搜刮策略）+ 猜你喜欢（3 级冷启动 + 协同过滤）+ 完整反馈闭环（markNegative/collect/metrics）+ AB test。
> 纯插件实现，0 后端改动。

## 功能特性

- 🎯 **每日推荐** — 自动搜刮最新流行歌曲（4 层策略），16 首配额
- 🎲 **猜你喜欢** — 3 级冷启动（热度 / tag 引导 / 全个性化）
- 📊 **反馈闭环** — `markNegative` / `collect` / `metrics` 完整记录
- 🔥 **新歌配额** — 每日 16 首中至少 11 首为过去 30 日新歌
- 💾 **3 层缓存** — in-memory + plugin_storage + 历史播放

## 文件结构

```
songloft-plugin-recommend/
├── package.json              (依赖：@songloft/plugin-sdk v2.6.0)
├── plugin.json               (智能推荐 v0.3.0)
├── tsconfig.json             (ES2020 + strict)
├── README.md                 (本文件)
├── src/
│   ├── main.ts               (入口 + Router + 生命周期)
│   ├── api/
│   │   └── handlers.ts       (14 个 endpoint 实际实现)
│   ├── core/
│   │   ├── types.ts
│   │   ├── storage.ts        (KV 封装 + TTL)
│   │   ├── onlineScraper.ts
│   │   ├── localScraper.ts
│   │   ├── trendingScraper.ts (4 层搜刮策略)
│   │   ├── recencyFilter.ts
│   │   ├── langDetect.ts
│   │   ├── poolManager.ts
│   │   ├── streamCache.ts    (3 层 URL 缓存)
│   │   ├── ranker.ts         (Pairwise ranking)
│   │   ├── diversity.ts
│   │   ├── dailyAlgo.ts      (每日 16 首)
│   │   ├── guessAlgo.ts      (猜你喜欢 20 首)
│   │   ├── coldStart.ts      (3 级冷启动)
│   │   ├── userPref.ts
│   │   ├── similarity.ts     (协同过滤)
│   │   ├── explainer.ts
│   │   └── metrics.ts        (KPI 收集)
│   ├── lifecycle/
│   │   ├── init.ts
│   │   └── onPlayHandler.ts
│   └── __tests__/
│       ├── langDetect.test.ts
│       ├── diversity.test.ts
│       ├── recencyFilter.test.ts
│       └── similarity.test.ts
└── scripts/
    └── smoke_test.sh         (部署后 smoke test)
```

## Endpoints（16 个）

| Method | Path | 状态 |
|---|---|---|
| GET | `/health` | ✅ |
| GET | `/info` | ✅ |
| GET | `/daily` | ✅ |
| GET | `/daily/stream/:songId` | ✅ |
| GET | `/daily/history` | ✅ |
| GET | `/guess` | ✅ |
| POST | `/refresh` | ✅ |
| POST | `/negative` | ✅ |
| POST | `/collect` | ✅ |
| POST | `/onboarding` | ✅ |
| GET | `/pool/status` | ✅ |
| POST | `/pool/refresh` | ✅ |
| GET | `/metrics` | ✅ |
| GET | `/preferences` | ✅ |
| PUT | `/preferences` | ✅ |
| GET | `/explain/:songId` | ✅ |

## 构建

```bash
cd songloft-plugin-recommend
npm install
npm run build
# 产物：dist/recommend.jsplugin.zip
```

## 部署

将 `dist/recommend.jsplugin.zip` 上传到 Songloft 的插件管理页面启用。

## License

Apache-2.0