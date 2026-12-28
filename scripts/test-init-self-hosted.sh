#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
init() {
  ADPULSE_HTTP_PORT=$1 ADPULSE_PUBLIC_URL=$2 sh scripts/init-self-hosted.sh "$3" "$work/config"
}
reject() {
  if init "$@" 2>/dev/null || [ -e "$work/config" ]; then
    echo "Unexpected environment creation for $*" >&2
    exit 1
  fi
}

for port in 0 01 65536 99999999999999999999 abc -1; do
  reject "$port" '' install
  reject 8787 "https://example.test:$port" install
done
for url in http://localhost: http://localhost:abc https://:443 https://example.test:80:90 \
  https://example.test/path https://example..test https://-example.test https://example.test/; do
  reject 8787 "$url" install
done
reject 8788 https://example.test demo
init 65535 '' demo
grep -qx 'FRONTEND_URL=http://localhost:65535' "$work/config"
mv "$work/config" "$work/demo"
init 1 https://example.test:8443 install
grep -qx 'ADPULSE_DOMAIN=example.test' "$work/config"
grep -qx 'BACKEND_URL=https://example.test:8443' "$work/config"
