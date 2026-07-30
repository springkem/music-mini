#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
TOOLCHAIN_DIR="$ROOT_DIR/backend/plugin-toolchain"
PLUGINS_DIR="$ROOT_DIR/backend/jsplugins-src"
OUTPUT_DIR="$ROOT_DIR/backend/data/jsplugins"

mkdir -p "$OUTPUT_DIR"

# 装 toolchain
echo "==> Setting up plugin-toolchain..."
cd "$TOOLCHAIN_DIR"

# 设置国内镜像加速
npm config set registry https://registry.npmmirror.com 2>/dev/null || true
pnpm config set registry https://registry.npmmirror.com 2>/dev/null || true

# 装依赖
pnpm install --prefer-offline 2>&1 | tail -3

# 只构建 plugin-builder 和 plugin-sdk，跳过 jsc (需要更新的 Go)
echo "==> Building plugin-builder (skip jsc)..."
cd "$TOOLCHAIN_DIR/packages/plugin-builder"
pnpm run build 2>&1 | tail -5

cd "$TOOLCHAIN_DIR/packages/plugin-sdk"
pnpm run build 2>&1 | tail -5 || true

cd "$ROOT_DIR"

build_plugin() {
    local plugin_dir="$1"
    local plugin_name="$(basename "$plugin_dir")"
    echo ""
    echo "==> Building $plugin_name ..."
    cd "$plugin_dir"
    npm install --prefer-offline --no-audit --no-fund 2>&1 | tail -3
    npm run build 2>&1 | tail -15
    
    # 找 .jsplugin.zip
    local zip_file=$(find dist -name "*.jsplugin.zip" 2>/dev/null | head -1)
    if [ -n "$zip_file" ]; then
        cp "$zip_file" "$OUTPUT_DIR/"
        local size=$(du -h "$zip_file" | cut -f1)
        echo "==> $plugin_name done. ($(basename $zip_file) $size)"
    else
        echo "!! $plugin_name no .jsplugin.zip found in dist/"
        ls dist/ 2>&1 || echo "(no dist/)"
    fi
    cd "$ROOT_DIR"
}

# 构建除 registry 外的所有插件
for plugin_dir in "$PLUGINS_DIR"/songloft-plugin-*/; do
    [ -d "$plugin_dir" ] || continue
    local_name="$(basename "$plugin_dir")"
    if [ "$local_name" = "songloft-plugin-registry" ]; then
        echo "==> Skipping $local_name (meta plugin)"
        continue
    fi
    build_plugin "$plugin_dir"
done

echo ""
echo "==== Built plugins ===="
ls -la "$OUTPUT_DIR/"
echo ""
echo "Total: $(ls $OUTPUT_DIR/*.jsplugin.zip 2>/dev/null | wc -l) plugins built"
