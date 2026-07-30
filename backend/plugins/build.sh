#!/bin/bash
# 打包 recommend-hot 插件为 .jsplugin.zip
# 使用 Go 工具计算 hash 并写入 plugin.json

set -e

PLUGIN_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$(cd "$PLUGIN_DIR/.." && pwd)"
PROJECT_DIR="$(cd "$BACKEND_DIR/.." && pwd)"
DATA_DIR="$PROJECT_DIR/data/jsplugins"
OUTPUT="$DATA_DIR/recommend-hot.jsplugin.zip"

echo "=== 打包 recommend-hot 插件 ==="
echo "插件目录: $PLUGIN_DIR"
echo "输出路径: $OUTPUT"

# 确保输出目录存在
mkdir -p "$DATA_DIR"

# 复制 main.js 到临时目录
TMPDIR=$(mktemp -d)
trap "rm -rf $TMPDIR" EXIT

cp "$PLUGIN_DIR/recommend-hot.js" "$TMPDIR/main.js"
cp "$PLUGIN_DIR/plugin.json" "$TMPDIR/plugin.json"

# 计算 entryHash（main.js 的 SHA256）
ENTRY_HASH=$(sha256sum "$TMPDIR/main.js" | cut -d' ' -f1)
echo "entryHash: $ENTRY_HASH"

# 先打包（不含正确 hash 的 plugin.json）
cd "$TMPDIR"
zip -q "$TMPDIR/tmp.zip" "main.js" "plugin.json"

# 计算 zipHash（排除 plugin.json 本身）
# 按照 Go 侧 ComputeCanonicalZipHash 的算法：
# 对所有非 plugin.json 的文件，按文件名排序，计算 <path>\n<sha256>\n，再对拼接结果 sha256
# 这里只有 main.js 一个文件
MAIN_HASH=$(sha256sum "$TMPDIR/main.js" | cut -d' ' -f1)
ZIP_HASH=$(echo -n "main.js
${MAIN_HASH}
" | sha256sum | cut -d' ' -f1)
echo "zipHash: $ZIP_HASH"

# 更新 plugin.json 写入正确的 hash
cd "$PLUGIN_DIR"
python3 -c "
import json
with open('plugin.json') as f:
    m = json.load(f)
m['entryHash'] = '$ENTRY_HASH'
m['zipHash'] = '$ZIP_HASH'
with open('$TMPDIR/plugin.json', 'w') as f:
    json.dump(m, f, indent=2, ensure_ascii=False)
print('plugin.json updated with hashes')
"

# 重新打包（含正确 hash 的 plugin.json）
cd "$TMPDIR"
rm -f tmp.zip
zip -q "$OUTPUT" "main.js" "plugin.json"

echo ""
echo "=== 打包完成 ==="
echo "输出文件: $OUTPUT"
ls -la "$OUTPUT"
echo ""
echo "--- 包内容 ---"
unzip -l "$OUTPUT"
echo ""
echo "--- plugin.json ---"
cat "$TMPDIR/plugin.json"