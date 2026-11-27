#!/usr/bin/env bash
# docsmain.duckdns.org TLS와 nginx를 연결한다.
# 80번 포트의 ACME 웹루트는 기존 app-ads 서버가 제공한다.
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo 'root 권한이 필요합니다. sudo bash scripts/enable-domain.sh' >&2
  exit 1
fi

certbot certonly \
  --webroot \
  -w /var/www/html \
  -d docsmain.duckdns.org \
  --non-interactive \
  --agree-tos \
  --register-unsafely-without-email \
  --keep-until-expiring

install -m 644 /opt/docsmain/deploy/nginx-docsmain.conf /etc/nginx/sites-available/docsmain
ln -sfn /etc/nginx/sites-available/docsmain /etc/nginx/sites-enabled/docsmain
nginx -t
systemctl reload nginx
echo 'docsmain.duckdns.org 연결을 적용했습니다.'
