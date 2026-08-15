#!/usr/bin/env bash
# OPERATIVE — launcher for macOS / Linux
# Usage: ./start.sh   (first run auto-installs dependencies)
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js not found. Install Node.js 18+ (https://nodejs.org) and retry."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "First run detected — installing dependencies (one-time)..."
  npm install --no-audit --no-fund || { echo "[ERROR] npm install failed."; exit 1; }
fi

echo ""
echo "  ============================================"
echo "   OPERATIVE — Deployable AI Workforce"
echo "   Dashboard: http://localhost:3000"
echo "   Ctrl+C to stop."
echo "  ============================================"
echo ""
npm start
