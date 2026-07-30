# Changelog

## v0.3.0 (2026-07-10) — P6 + P7 + P8 + P9 完整

### Backend
- ✅ P6 反馈闭环：markNegative / collect / refresh 写 KPI metrics
- ✅ P7 监控：每日 KPI 聚合（play_through_rate / skip_rate / collect_count / negative_count / ab_groups）
- ✅ 新增 `/metrics` endpoint（按日期聚合）
- ✅ 新增 `/health` endpoint（健康检查）
- ✅ AB test 集成：`?ab=A|B` 参数
- ✅ 新增 3 个集成测试：userPref / streamCache / poolManager（mock fetch + storage）
- ✅ 测试总数：6 → 10
- ✅ Build: 117.9 KB main.js / 44.5 KB zip

### Frontend (P5-P9)
- ✅ P5 完整播放 wiring（本地 / 在线 分流 + 5 分钟过期）
- ✅ P5 反馈按钮（X 不喜欢 / Heart 收藏 / Toast 提示）
- ✅ P7 健康状态 banner + KPI 卡片 + AB test 参数
- ✅ P8 Onboarding modal（语言 + 场景选择 + localStorage 记录）
- ✅ P9 推荐解释 HelpCircle icon + 历史推荐按钮
- ✅ Build: 506.95 KB / 148.21 KB gzip

### DevOps
- ✅ `scripts/deploy.sh` — 一键 deploy helper
- ✅ `scripts/smoke_test.sh` — 部署后 5 步验证
- ✅ `DOCKER_DEPLOY.md` — 3 种 deploy 方式
- ✅ `RELEASE_NOTES.md` — 完整 release notes

## v0.2.0 (2026-07-09)
- ✅ P0 插件骨架
- ✅ P1 数据层（4 层搜刮 + 池管理 + 语言检测）
- ✅ P2 每日推荐（pairwise ranking + 3 层缓存）
- ✅ P3 冷启动 + 猜你喜欢（3 级冷启动 + 协同过滤）
- ✅ 14 个 endpoint 全部实装
- ✅ 6 个单元测试文件

## v0.1.0 (2026-07-09)
- ✅ P0 插件骨架
- ✅ 2 个验证 endpoint
- ✅ 基础 types + storage 封装
