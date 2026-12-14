#!/bin/bash
# Kingdoms of Conquest — double-click this file in Finder to play.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is required. Install it from https://nodejs.org and run this again."
  read -r -p "Press Return to close."
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "First run: installing dependencies (needs internet once)..."
  npm install || { read -r -p "Install failed. Press Return to close."; exit 1; }
fi
echo "Starting Kingdoms of Conquest at http://localhost:5183 — close this window to stop the game."
npm start
