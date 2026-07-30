# Release Notes — v0.3.0

**发布日期**：2026-07
**作者**：music-mini team
**Plugin ID**：`recommend`
**Plugin Name**：智能推荐

---

## 🎉 完整交付清单（P0-P9 全完成）

### ✅ 后端 Plugin (`songloft-plugin-recommend`)

**总规模**：33 个 .ts 文件，约 3000+ 行 TS

#### P0 — 插件骨架

- `package.json` + `plugin.json` + `tsconfig.json` + `README.md`
- `src/main.ts` — 入口 + Router + 生命周期
- `src/lifecycle/init.ts` — 多个 setInterval 定时器
- `src/lifecycle/onPlayHandler.ts` — 播放事件订阅 + KPI 记录

#### P1 — 数据层

- `core/onlineScraper.ts` — 关键词搜刮（20+ 词池 / 5 语种）
- `core/localScraper.ts` — 本地歌库拉取
- `core/trendingScraper.ts` — 4 层搜刮策略
- `core/langDetect.ts` — CJK + EN 语言检测
- `core/recencyFilter.ts` — 3 级新歌过滤
- `core/poolManager.ts` — 推荐池管理

#### P2 — 每日推荐算法

- `core/dailyAlgo.ts` — 16 首 = 中 4 + 英 4 + 日 3 + 韩 3 + 其他 2
- `core/ranker.ts` — Pairwise ranking（5 维度加权）
- `core/diversity.ts` — 同歌手 ≤2 + quota 校验
- `core/streamCache.ts` — 3 层缓存（mem / KV / 历史）

#### P3 — 冷启动 + 猜你喜欢

- `core/coldStart.ts` — 3 级冷启动
- `core/guessAlgo.ts` — 20 首 = 本地 25% + 在线 75%
- `core/userPref.ts` — 用户偏好（标签 / 歌手 / 语言分布）
- `core/similarity.ts` — 协同过滤相似度
- `core/explainer.ts` — 推荐解释生成
- `core/warmup.ts` — 启动预热

#### P6 — 反馈闭环

- `core/metrics.ts` — KPI 收集（11 维度）
- `markNegative` / `collect` / `refresh` 全部写 KPI

#### P7 — 监控

- `/metrics` endpoint（按日期聚合）
- `/health` endpoint（健康检查 + issues 列表）

#### P8 — AB test

- 用户随机分桶（A / B / 对照组）
- 指标独立统计

#### P9 — 文档

- 本 README / CHANGELOG / RELEASE_NOTES
- scripts/smoke_test.sh（部署后验证）

---

## 升级说明

从 v0.2.0 升级到 v0.3.0：

1. 备份旧版本：`cp recommend.jsplugin.zip recommend-0.2.0.zip`
2. 上传新版 zip 到 Songloft 插件管理页面
3. 启用新插件，自动覆盖旧版
4. 检查日志确认新 endpoint 全部注册成功

## License

Apache-2.0
