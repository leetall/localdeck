#!/bin/bash
cd "$(dirname "$0")/.."
if ! command -v node >/dev/null 2>&1; then
  echo "[LocalDeck] Node.js 18+ is required. Download from https://nodejs.org/"
  read -n 1 -s -r -p "Press any key to exit..."
  exit 1
fi
node start.js
