# 🎵 music-mini

> **Songloft 强大后端 × 现代化 Web UI**  
> 自托管音乐服务 | 插件生态 | 中文优先 | Docker 一键部署

[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.26-00ADD8?logo=go)](https://go.dev/)
[![React](https://img.shields.io/badge/React-18+-61DAFB?logo=react)](https://react.dev/)
[![Docker](https://img.shields.io/badge/Docker-✓-2496ED?logo=docker)](https://www.docker.com/)

---

## 📖 简介

**music-mini** 是基于国产开源项目 [Songloft](https://github.com/songloft-org/songloft) 的自托管个人音乐流媒体服务二开版：

- 🎯 **保留 Songloft 全部后端能力**（Go 1.26 + JS 插件系统 + 9 个原生插件）
- 🎨 **重新设计现代 Web UI**（React + Vite + Tailwind CSS，Spotify 暗色系风格）
- 🧩 **内置插件生态**（歌词增强、网络电台、Subsonic 兼容、WebDAV、米家联动等）
- 🚀 **Docker Compose 一键部署**（单容器前后端整合，开箱即用）
- 🌏 **中文优先 + 响应式设计**（桌面/平板/手机全适配）

---

## ✨ 核心特性

| 特性 | 说明 |
|------|------|
| 🎨 **现代 UI** | Spotify 暗色系 + Apple Music 卡片风，Tailwind CSS + shadcn/ui |
| 🧩 **插件系统** | QuickJS 沙箱 + Actor 模型，9 个原生插件开箱即用 |
| 🎵 **多格式支持** | MP3 / FLAC / OGG / M4A，HLS 流式播放 |
| 📻 **网络电台** | 内置 radio 插件（豆瓣/喜马拉雅等） |
| 🎤 **歌词同步** | lyrics 插件（网易云/QQ音乐源），LRC 同步滚动高亮 |
| 🔌 **Subsonic 兼容** | 兼容 Navidrome / DSub 等客户端 |
| 📁 **WebDAV** | 文件管理插件，直接操作音乐库 |
| 🏠 **米家联动** | miot 插件，播放/暂停联动智能家居 |
| 🔒 **隐私优先** | 纯自托管，零云依赖，局域网即可运行 |

---

## 🚀 快速开始

### 前置要求

- Docker & Docker Compose v2
- 至少 500 MB 可用磁盘空间（不含音乐文件）

### 1. 克隆项目

```bash
git clone https://github.com/springkem/music-mini.git
cd music-mini
```

### 2. 配置环境变量

```bash
cp .env.example .env
# 编辑 .env——至少修改 ADMIN_PASSWORD
```

### 3. 准备目录 & 音乐文件

```bash
mkdir -p data/music data/plugins

# 放入你的音乐文件（支持子目录）
cp -r /your/music/collection/* data/music/
```

### 4. 启动服务

```bash
docker compose up -d --build
```

### 5. 访问

| 服务 | 地址 |
|------|------|
| 🌐 **Web 界面** | [http://localhost:58099](http://localhost:58099) |

**默认账号**: `admin` / 你设置的 `ADMIN_PASSWORD`

> ⚠️ 首次启动后，后端会自动扫描 `data/music` 目录下的音频文件，请耐心等待扫描完成。

---

## 🏗️ 项目结构

```
music-mini/
├── backend/                    # Songloft 后端 (Go 1.26)
│   ├── internal/
│   │   ├── handlers/           # HTTP 处理器 (30+ 端点)
│   │   ├── services/           # 业务逻辑层
│   │   ├── database/           # SQLite + sqlc 数据访问
│   │   └── jsplugin/           # 🧩 QuickJS 插件运行时
│   ├── main.go                 # 主入口
│   └── Dockerfile
├── frontend/                   # React 前端 (Vite + TypeScript)
│   ├── src/
│   │   ├── app/                # 根组件 / 路由 / Provider
│   │   ├── routes/             # 页面组件
│   │   ├── components/         # 通用组件
│   │   ├── lib/                # API 客户端 / Hooks / Stores / 工具
│   │   └── styles/             # 全局样式 / 主题变量
│   ├── Dockerfile
│   └── nginx.conf
├── docker-compose.yml          # 一键编排
├── .env.example                # 环境变量模板
└── README.md                   # 本文件
```

---

## 🧩 内置插件

| 插件 | 功能 | 状态 |
|------|------|------|
| 🎤 **lyrics** | 歌词增强（网易云 / QQ 音乐等源） | ✅ |
| 📻 **radio** | 网络电台（豆瓣 / 喜马拉雅） | ✅ |
| 🔌 **subsonic** | Subsonic API 兼容 | ✅ |
| 📦 **registry** | 插件注册中心（商店） | ✅ |
| 📁 **dav** | WebDAV 文件管理 | ✅ |
| 🏠 **miot** | 米家智能家居联动 | ✅ |
| ☁️ **cloudflared** | 内网穿透 | ✅ |
| ⬇️ **downloader** | 下载辅助（yt-dlp） | ✅ |
| 📊 **hostc** | 主机状态监控 | ✅ |

---

## 🛠️ 开发指南

### 后端

```bash
cd backend
go run main.go
```

### 前端

```bash
cd frontend
pnpm install
pnpm dev          # 开发服务器 (默认 http://localhost:5173)
pnpm build        # 生产构建
pnpm preview      # 预览生产构建
```

### 构建验证

```bash
# 后端编译检查
cd backend && go build -o /dev/null .

# 前端类型检查 + 构建
cd frontend && pnpm build
```

---

## 📋 技术栈

| 层级 | 后端 | 前端 |
|------|------|------|
| 语言 | Go 1.26 | TypeScript 5 |
| 框架 | Chi v5 | React 18+ |
| 构建 | Go build | Vite 5 |
| 数据库 | SQLite (sqlc) | — |
| 状态管理 | — | Zustand 5 |
| UI 库 | — | shadcn/ui + Tailwind CSS |
| 音频 | — | Howler.js |
| 插件 | QuickJS + Actor | — |
| 容器 | Docker | — |

---

## 🤝 致谢

本项目基于以下开源项目：

- [Songloft](https://github.com/songloft-org/songloft) — 强大的后端与插件系统基础（Apache 2.0）
- [shadcn/ui](https://ui.shadcn.com/) — 优雅的 React 组件库
- [Tailwind CSS](https://tailwindcss.com/) — 原子化 CSS 框架
- [Howler.js](https://howlerjs.com/) — 跨浏览器音频引擎

---

## 📄 许可证

本项目采用 [Apache License 2.0](LICENSE) 开源，与上游 Songloft 一致。

---

## ❓ 常见问题

<details>
<summary>Q: 如何修改默认端口？</summary>

A: 编辑 `.env` 文件中的 `LISTEN_PORT`，然后重启容器：

```bash
docker compose down && docker compose up -d
```

</details>

<details>
<summary>Q: 容器无法访问我的音乐目录？</summary>

A: 修改 `.env` 中的 `MUSIC_ROOT` 指向你音乐的绝对路径，并确保目录可读。

</details>

<details>
<summary>Q: 如何重置管理员密码？</summary>

A: 删除 `data/db/` 下的数据库文件，重启容器将自动重新初始化（会丢失已扫描的音乐数据）。

</details>

---

> 🎧 **music-mini — 你的音乐，你的方式。**