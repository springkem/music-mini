#!/bin/bash
# smoke_test.sh — 部署后快速 smoke test
# 用法：./smoke_test.sh [HOST] [PORT]
#   默认 HOST=localhost PORT=58099

set -e

HOST="${1:-localhost}"
PORT="${2:-58099}"
BASE="http://$HOST:$PORT/api/v1/js-plugins/recommend"

echo "🧪 Smoke test for recommend plugin at $BASE"
echo "============================================="

# /health
echo ""
echo "[1/5] GET /health ..."
HEALTH=$(curl -sf "$BASE/health" 2>&1)
echo "$HEALTH"
echo "$HEALTH" | grep -q '"ok"' && echo "✅ /health OK" || { echo "❌ /health failed"; exit 1; }

# /info
echo ""
echo "[2/5] GET /info ..."
INFO=$(curl -sf "$BASE/info" 2>&1)
echo "$INFO"
echo "$INFO" | grep -q '"recommend"' && echo "✅ /info OK" || { echo "❌ /info failed"; exit 1; }

# /daily
echo ""
echo "[3/5] GET /daily ..."
DAILY=$(curl -sf --max-time 30 "$BASE/daily" 2>&1)
TOTAL=$(echo "$DAILY" | grep -oP '"total":\d+' | head -1 | grep -oP '\d+')
if [ -z "$TOTAL" ]; then
  echo "❌ /daily failed: $DAILY" | head -3
  exit 1
fi
echo "✅ /daily OK ($TOTAL songs)"

# /guess
echo ""
echo "[4/5] GET /guess?uid=0 ..."
GUESS=$(curl -sf --max-time 30 "$BASE/guess?uid=0" 2>&1)
GUESS_TOTAL=$(echo "$GUESS" | grep -oP '"total":\d+' | head -1 | grep -oP '\d+')
if [ -z "$GUESS_TOTAL" ]; then
  echo "❌ /guess failed: $GUESS" | head -3
  exit 1
fi
echo "✅ /guess OK ($GUESS_TOTAL songs)"

# /metrics
echo ""
echo "[5/5] GET /metrics ..."
METRICS=$(curl -sf "$BASE/metrics" 2>&1)
echo "$METRICS" | head -10
echo "✅ /metrics OK"
echo ""
echo "🎉 All smoke tests passed!"