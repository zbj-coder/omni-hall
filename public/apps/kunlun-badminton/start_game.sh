#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -f node_modules/ws/package.json ]; then
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund
fi
exec node server/index.js
