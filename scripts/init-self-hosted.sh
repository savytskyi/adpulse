#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
mode=${1:-install}
# The demo and a real installation have separate files, ports, containers and volumes.
case "$mode" in
  install) database=adpulse; node_env=production; env_file=.env.self-hosted; default_port=8787; project=adpulse ;;
  demo) database=adpulse_demo; node_env=development; env_file=.env.demo; default_port=8788; project=adpulse-demo ;;
  *) echo "Usage: $0 [install|demo]" >&2; exit 1 ;;
esac
[ "$#" -le 3 ] || { echo "Usage: $0 [install|demo] [env-file] [project]" >&2; exit 1; }
env_file=${2:-$env_file}
project=${3:-$project}
case "$project" in ''|[!a-z0-9]*|*[!a-z0-9_-]*) echo "Invalid Compose project name" >&2; exit 1 ;; esac
case "$mode:$project" in
  demo:adpulse-demo|demo:adpulse-demo-*|demo:adpulse-verify-*) ;;
  install:adpulse-demo|install:adpulse-demo-*) echo "Use a project name outside the demo namespace" >&2; exit 1 ;;
  demo:*) echo "Use adpulse-demo or prefix a custom demo project with adpulse-demo-" >&2; exit 1 ;;
esac
port=${ADPULSE_HTTP_PORT:-$default_port}
url=${ADPULSE_PUBLIC_URL:-http://localhost:$port}
valid_port() {
  case "$1" in ''|0*|*[!0-9]*|??????*) return 1 ;; esac
  [ "$1" -le 65535 ]
}

valid_port "$port" || { echo "Use an ADPULSE_HTTP_PORT from 1 to 65535 without leading zeros" >&2; exit 1; }
case "$url" in
  http://localhost:*|https://*) ;;
  *) echo "Use a localhost HTTP origin or an HTTPS origin" >&2; exit 1 ;;
esac
authority=${url#*://}
host=${authority%%:*}
case "$host" in
  ''|*[!A-Za-z0-9.-]*|[.-]*|*[.-]|*..*|*.-*|*-.*)
    echo "ADPULSE_PUBLIC_URL must have a valid host and no path" >&2
    exit 1 ;;
esac
if [ "$authority" != "$host" ] && ! valid_port "${authority#*:}"; then
  echo "Use a public port from 1 to 65535 without leading zeros" >&2
  exit 1
fi
if [ "$mode" = demo ] && [ "$url" != "http://localhost:$port" ]; then
  echo "Run the demo on localhost" >&2
  exit 1
fi

owner=$(openssl rand -hex 16)
db_password=$(openssl rand -hex 32)
migration_password=$(openssl rand -hex 32)
runtime_password=$(openssl rand -hex 32)
jwt_secret=$(openssl rand -hex 32)
refresh_secret=$(openssl rand -hex 32)
encryption_key=$(openssl rand -hex 32)
ingestion_secret=$(openssl rand -hex 32)
ip_salt=$(openssl rand -hex 32)
if [ -e "$env_file" ]; then
  echo "$env_file already exists. Its secrets protect stored data, so it was not replaced." >&2
  exit 1
fi
umask 077
set -C
cat > "$env_file" <<ENV
ADPULSE_ENV_FILE=$env_file
COMPOSE_PROJECT_NAME=$project
ADPULSE_COMPOSE_OWNER=$owner
ADPULSE_DEPLOYMENT=self-hosted
NODE_ENV=$node_env
ADPULSE_HTTP_PORT=$port
FRONTEND_URL=$url
ADMIN_URL=$url
BACKEND_URL=$url
POSTGRES_DB=$database
POSTGRES_PASSWORD=$db_password
POSTGRES_MIGRATION_PASSWORD=$migration_password
POSTGRES_RUNTIME_PASSWORD=$runtime_password
ADPULSE_DB_RUNTIME_ROLE=adpulse_runtime
ADPULSE_MIGRATION_DATABASE_URL=postgresql://adpulse_migrate:$migration_password@db:5432/$database
DATABASE_URL=postgresql://adpulse_runtime:$runtime_password@db:5432/$database
JWT_SECRET=$jwt_secret
REFRESH_TOKEN_SECRET=$refresh_secret
AD_PULSE_TOKEN_ENCRYPTION_KEY=$encryption_key
AD_PULSE_INTERNAL_INGESTION_SECRET=$ingestion_secret
IP_HASH_SALT=$ip_salt
ADPULSE_TELEMETRY_ENABLED=false
ADPULSE_LINKEDIN_ADS_ENABLED=false
ADPULSE_YOUTUBE_ENABLED=false
ENV
if [ "$mode" = demo ]; then
  cat >> "$env_file" <<'ENV'
ADPULSE_SYNTHETIC_DEMO=true
AD_PULSE_SCHEDULER_ENABLED=false
ADPULSE_HISTORY_SYNC_ENABLED=false
AD_PULSE_PAYMENT_SYNC_ENABLED=false
AD_PULSE_SOCIAL_AUDIENCE_SYNC_ENABLED=false
AD_PULSE_ORGANIC_SOCIAL_SYNC_ENABLED=false
AD_PULSE_TELEGRAM_SNAPSHOT_ENABLED=false
AD_PULSE_ATTRIBUTION_WORKER_ENABLED=false
ENV
fi
case "$url" in
  https://*)
    # The bundled proxy in compose.https.yaml reads the host name.
    echo "ADPULSE_DOMAIN=$host" >> "$env_file"
    ;;
esac
echo "Created $env_file for $mode at $url"
