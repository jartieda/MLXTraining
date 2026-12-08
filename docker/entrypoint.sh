#!/bin/bash
set -eu

PORT="${PORT:-8080}"
sed -i "s/listen 8080;/listen ${PORT};/" /etc/nginx/conf.d/default.conf

printf 'window.__MLX_CONFIG__ = { questionnaireApiUrl: window.location.origin };\n' \
  > /usr/share/nginx/html/runtime-config.js

node /app/api/src/main.mjs &
api_pid=$!
nginx -g 'daemon off;' &
nginx_pid=$!

cleanup() {
  trap - TERM INT
  kill -TERM "$api_pid" "$nginx_pid" 2>/dev/null || true
  wait "$api_pid" 2>/dev/null || true
  wait "$nginx_pid" 2>/dev/null || true
}

trap cleanup TERM INT

set +e
wait -n "$api_pid" "$nginx_pid"
status=$?
set -e

cleanup
if [ "$status" -eq 0 ]; then
  status=1
fi
exit "$status"
