#!/usr/bin/env bash
# docsmain PM2 기동. 이미 있으면 재시작하고, 없으면 시작한다.
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v pm2 >/dev/null 2>&1; then
  echo "pm2가 없습니다." >&2
  exit 1
fi

if [[ ! -d node_modules ]]; then
  npm install
fi

if [[ ! -f dist/index.html ]]; then
  npm run build
fi

if pm2 describe docsmain >/dev/null 2>&1; then
  pm2 restart docsmain --update-env
else
  pm2 start ecosystem.config.cjs
fi

pm2 save
pm2 status docsmain
