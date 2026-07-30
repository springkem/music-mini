# ============================================================
#  music-mini — 单容器整合 Dockerfile
#  Stage 1: 构建前端 (Vite) → dist
#  Stage 2: 构建后端 (Go) + JS 插件
#  Stage 3: 运行时 (Alpine)
# ============================================================

# -------------------- Stage 1: 前端构建 --------------------
# 前端 dist 必须先在本机构建: cd frontend && pnpm build
FROM alpine:3.20 AS frontend-builder
COPY frontend/dist/ /build/dist/

# -------------------- Stage 2: 后端 + 插件构建 --------------------
FROM golang:1.26-alpine AS backend-builder
WORKDIR /build

# 安装 Go 和 Node 编译工具
RUN apk add --no-cache git gcc musl-dev nodejs npm pnpm

# 复制 backend 源码
COPY backend/ ./

# 配置 npm/pnpm 国内镜像（构建加速）
RUN npm config set registry https://registry.npmmirror.com && \
    pnpm config set registry https://registry.npmmirror.com

# 构建 plugin-toolchain
WORKDIR /build/plugin-toolchain
RUN pnpm install --prefer-offline && \
    pnpm --filter @songloft/plugin-builder run build && \
    pnpm --filter @songloft/plugin-sdk run build || true

# 构建所有 JS 插件（除 registry 外）
WORKDIR /build
RUN mkdir -p data/jsplugins && \
    for d in jsplugins-src/songloft-plugin-*/; do \
      [ -d "$d" ] || continue; \
      name=$(basename "$d"); \
      if [ "$name" = "songloft-plugin-registry" ]; then \
        echo "==> Skipping $name (meta plugin)"; \
        continue; \
      fi; \
      echo "==> Building $name"; \
      ( cd "$d" && \
        timeout 180 npm install --prefer-offline --no-audit --no-fund 2>&1 | tail -3 && \
        timeout 120 npm run build 2>&1 | tail -10 ) || echo "!! $name: build timeout, skipping"; \
      zip=$(find "$d/dist" -name "*.jsplugin.zip" 2>/dev/null | head -1) && \
      if [ -n "$zip" ]; then \
        cp "$zip" /build/data/jsplugins/ && \
        echo "==> $name: $(basename $zip) $(du -h $zip | cut -f1)"; \
      else \
        echo "!! $name: no .jsplugin.zip found"; \
      fi; \
    done || echo "==> Plugin build loop ended with errors, continuing"

# 编译并安装 plugin-toolchain
WORKDIR /build/plugin-toolchain/packages/plugin-builder
RUN npm link || true
WORKDIR /build

# 编译 Go 后端
ENV GOPROXY=https://goproxy.cn|https://proxy.golang.org|https://mirrors.aliyun.com/goproxy,direct
RUN go mod download

# 创建前端嵌入目录，从 Stage 1 拷贝 dist
RUN mkdir -p songloft-player-build/web-embedded
COPY --from=frontend-builder /build/dist/ ./songloft-player-build/web-embedded/

# 编译 Go 二进制
RUN rm -rf cmd/tag plugin-toolchain/jsc cmd/jsc && echo removed-conflicting-main-pkgs
RUN CGO_ENABLED=1 go build -a -ldflags="-s -w" -o music-mini .

# -------------------- Stage 3: 运行时 --------------------
FROM alpine:3.20
RUN apk add --no-cache ca-certificates ffmpeg sqlite
WORKDIR /app
COPY --from=backend-builder /build/music-mini /app/music-mini

# 复制 JS 插件到数据目录
RUN mkdir -p /app/data/jsplugins
COPY --from=backend-builder /build/data/jsplugins/ /app/data/jsplugins/

EXPOSE 58099
HEALTHCHECK --interval=30s --timeout=3s \
  CMD wget -qO- http://localhost:58099/health || exit 1
VOLUME ["/app/data", "/app/plugins", "/app/music"]
ENTRYPOINT ["/app/music-mini"]