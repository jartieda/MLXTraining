#!/bin/sh
set -eu

PORT="${PORT:-8080}"
sed -i "s/listen 8080;/listen ${PORT};/" /etc/nginx/conf.d/default.conf

printf 'window.__MLX_CONFIG__ = { questionnaireApiUrl: "%s" };\n' "${QUESTIONNAIRE_API_URL:-}" \
  > /usr/share/nginx/html/runtime-config.js

exec nginx -g 'daemon off;'
