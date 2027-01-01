#!/bin/sh
# Run after demo and recovery, with the demo idle. Uses only verification projects
# and a newly created sentinel installed from a separate Compose file.
set -eu
cd "$(dirname "$0")/.."
work=.release-verify
umask 077
scratch=$(mktemp -d "$PWD/$work/regressions.XXXXXXXX")
token=$(openssl rand -hex 16)
sentinel=adpulse-sentinel-$token
endpoint=$(env -i HOME="$HOME" PATH="$PATH" docker context inspect --format '{{.Endpoints.docker.Host}}')
case "$endpoint" in unix:///*) ;; *) echo "Expected a local Docker socket" >&2; exit 1 ;; esac

engine() {
  env -i HOME="$HOME" PATH="$PATH" docker --host "$endpoint" "$@"
}

verify() { sh scripts/verify-release.sh "$@"; }

expect_failure() {
  expected=$1
  shift
  if "$@" > "$scratch/negative.log" 2>&1; then
    echo "Expected failure: $*" >&2
    exit 1
  fi
  if ! grep -F "$expected" "$scratch/negative.log"; then
    cat "$scratch/negative.log" >&2
    exit 1
  fi
}

verification_db() {
  project=$(cat "$work/$1.project")
  engine ps -q --filter "label=org.adpulse.verification=$project" \
    --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=db"
}

# A real query failure must surface through the script even when sorting succeeds.
demo_db=$(verification_db demo)
demo_sql() {
  engine exec -i "$demo_db" psql -X -v ON_ERROR_STOP=1 -U adpulse -d adpulse_demo "$@"
}
demo_sql -c 'ALTER TABLE public."PaymentRefund" RENAME TO "ReleaseTestRefund"'
trap 'demo_sql -c '\''ALTER TABLE public."ReleaseTestRefund" RENAME TO "PaymentRefund"'\''' 0
expect_failure 'relation "public.PaymentRefund" does not exist' verify recovery
demo_sql -c 'ALTER TABLE public."ReleaseTestRefund" RENAME TO "PaymentRefund"'
trap - 0

: > "$scratch/empty.txt"
expect_failure 'Invalid fingerprint' node scripts/check-fingerprint.mjs "$scratch/empty.txt"
awk '/^payments / && !changed { $4 = $4 + 1; changed = 1 } { print }' "$work/after.txt" > "$scratch/wrong.txt"
expect_failure 'group counts do not match' node scripts/check-fingerprint.mjs "$scratch/wrong.txt"

# The inconsistent marker previously let the migration be skipped silently.
verify predecessor stale-marker
expect_failure 'Inconsistent maintenance marker' verify upgrade "$work/predecessor.dump"
verify clean upgrade
verify clean predecessor

verify predecessor
predecessor_db=$(verification_db predecessor)
engine exec "$predecessor_db" psql -X -v ON_ERROR_STOP=1 -U adpulse -d adpulse \
  -c "DELETE FROM public._prisma_migrations WHERE migration_name = '20261226090000_data_lifecycle'"
engine exec "$predecessor_db" pg_dump -U adpulse -d adpulse --format=custom > "$scratch/missing-migration.dump"
expect_failure 'Unexpected before migration history' verify upgrade "$scratch/missing-migration.dump"
verify clean upgrade
verify upgrade "$work/predecessor.dump"

# A one-billionth change is below the old two-decimal comparison threshold.
awk '/^payments / && !changed { last = substr($0, length($0)); sub(/.$/, last == 9 ? 8 : last + 1); changed = 1 } { print }' \
  "$work/upgrade-after.txt" > "$scratch/wrong-amount.txt"
node scripts/check-fingerprint.mjs "$scratch/wrong-amount.txt"
expect_failure 'Unexpected upgrade data changes' node scripts/verify-upgrade.mjs changes \
  "$work/upgrade-before.txt" "$scratch/wrong-amount.txt"

# The version that is public today, which most installations run.
verify clean upgrade
verify clean predecessor
verify predecessor public-main
# Not through a pipe, which would hide a failure.
verify upgrade "$work/predecessor.dump" > "$scratch/public-main.log" || { cat "$scratch/public-main.log" >&2; exit 1; }
grep -Fx 'Upgrading from 20261231090000_interrupted_report_runs' "$scratch/public-main.log"

# Deliberately give Compose an unrelated project, files, profiles, env files and
# interpolation values. Use only a newly provisioned sentinel and named volumes.
sentinel_dir=$(mktemp -d "${TMPDIR:-/tmp}/adpulse-sentinel.XXXXXXXX")
sentinel_file="$sentinel_dir/compose.yaml"
cat > "$sentinel_file" <<'YAML'
services:
  db:
    image: postgres:18-bookworm@sha256:d010eedf02d9fddccef1645e12d6ea4154b2b412606e130bc2149740613fcbc0
    environment:
      POSTGRES_HOST_AUTH_METHOD: trust
    volumes:
      - pgdata:/var/lib/postgresql
      - persistent:/sentinel
    healthcheck:
      test: ["CMD", "psql", "-h", "127.0.0.1", "-U", "postgres", "-c", "SELECT 1"]
      interval: 2s
      timeout: 2s
      retries: 45
volumes:
  pgdata:
  persistent:
YAML
sentinel_compose() {
  engine compose --project-name "$sentinel" --project-directory "$sentinel_dir" \
    --env-file /dev/null -f "$sentinel_file" "$@"
}
trap 'sentinel_compose down --volumes && rm -rf "$sentinel_dir"' 0
sentinel_compose up -d --wait --wait-timeout 120
sentinel_compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres \
  -c "CREATE TABLE sentinel (value text); INSERT INTO sentinel VALUES ('$token')"
# shellcheck disable=SC2016 # The value is an argument to the container shell.
sentinel_compose exec -T db sh -c 'printf "%s\n" "$1" > /sentinel/value' sh "$token"
sentinel_id=$(sentinel_compose ps -q db)
sentinel_start=$(engine container inspect --format '{{.State.StartedAt}}' "$sentinel_id")

conflicting_verify() {
  COMPOSE_PROJECT_NAME=$sentinel COMPOSE_FILE=$sentinel_file COMPOSE_PROFILES=conflicting \
    COMPOSE_ENV_FILES=$sentinel_file COMPOSE_PROJECT_DIRECTORY=$sentinel_dir \
    ADPULSE_ENV_FILE=$sentinel_file POSTGRES_DB=postgres POSTGRES_PASSWORD=wrong \
    ADPULSE_MIGRATION_DATABASE_URL=postgresql://wrong@wrong/wrong \
    ADPULSE_PUBLIC_URL=https://wrong.example ADPULSE_HTTPS_PORT=1 DOCKER_HOST=tcp://127.0.0.1:1 \
    DOCKER_CONTEXT=missing verify "$@"
}

# Exercise the documented operator entry point against a custom disposable demo
# and a custom install binding. An existing unrelated project must fail closed.
operator_demo=adpulse-demo-$token
operator_env="$scratch/operator-demo.env"
operator_install="$scratch/operator-install.env"
sh scripts/init-self-hosted.sh demo "$operator_env" "$operator_demo"
sh scripts/init-self-hosted.sh install "$operator_install" "$sentinel"
conflicting_operator() {
  COMPOSE_PROJECT_NAME=$sentinel COMPOSE_FILE=$sentinel_file COMPOSE_PROFILES=conflicting \
    COMPOSE_ENV_FILES=$sentinel_file ADPULSE_ENV_FILE=$operator_install POSTGRES_DB=postgres \
    ADPULSE_COMPOSE_OWNER=wrong DOCKER_HOST=tcp://127.0.0.1:1 DOCKER_CONTEXT=missing \
    sh scripts/self-hosted.sh "$@"
}
trap 'conflicting_operator demo --env-file "$operator_env" destroy; sentinel_compose down --volumes && rm -rf "$sentinel_dir"' 0
demo_images=$(conflicting_operator demo --env-file "$operator_env" config --images)
install_images=$(conflicting_operator install --env-file "$operator_install" config --images)
printf '%s\n' "$demo_images" | grep -Fx "$operator_demo-app:local"
printf '%s\n' "$install_images" | grep -Fx "$sentinel-app:local"
printf '%s\n' "$demo_images" | grep -Fx "$operator_demo-migrate:local"
printf '%s\n' "$install_images" | grep -Fx "$sentinel-migrate:local"
expect_failure 'Refusing container outside the selected installation' conflicting_operator install --env-file "$operator_install" destroy
conflicting_operator demo --env-file "$operator_env" up -d --wait db
engine volume inspect "${operator_demo}_pgdata" >/dev/null
conflicting_operator demo --env-file "$operator_env" destroy
if engine volume inspect "${operator_demo}_pgdata" >/dev/null 2>&1; then
  echo "Leaked operator demo volume" >&2
  exit 1
fi

# Create the ordinary HTTPS proxy container without starting it or binding ports.
operator_https="adpulse-https-$token"
operator_https_env="$scratch/operator-https.env"
ADPULSE_PUBLIC_URL=https://adpulse-operator.test sh scripts/init-self-hosted.sh install "$operator_https_env" "$operator_https"
cleanup_operator_https() {
  conflicting_operator install --env-file "$operator_https_env" destroy
}
trap 'cleanup_operator_https; sentinel_compose down --volumes && rm -rf "$sentinel_dir"' 0
conflicting_operator install --env-file "$operator_https_env" up --no-start --no-deps proxy
proxy_id=$(conflicting_operator install --env-file "$operator_https_env" ps -aq proxy)
[ -n "$proxy_id" ]
cleanup_operator_https
trap 'sentinel_compose down --volumes && rm -rf "$sentinel_dir"' 0
if engine container inspect "$proxy_id" >/dev/null 2>&1; then
  echo "Leaked operator HTTPS proxy" >&2
  exit 1
fi
for volume in caddy_data caddy_config; do
  if engine volume inspect "${operator_https}_$volume" >/dev/null 2>&1; then
    echo "Leaked operator HTTPS volume: $volume" >&2
    exit 1
  fi
done

conflicting_verify recovery
conflicting_verify https
https_project=$(cat "$work/https.project")
for volume in pgdata caddy_data caddy_config; do
  engine volume inspect "${https_project}_$volume" > /dev/null
done

# Even a resource bearing the selected Compose project label needs the private
# verification label. Create the impostor ourselves and prove clean leaves it.
impostor=${https_project}_impostor
engine volume create --label "com.docker.compose.project=$https_project" "$impostor" > /dev/null
expect_failure 'Refusing to use unowned Docker resource' conflicting_verify clean https
engine volume inspect "$impostor" > /dev/null
engine volume rm "$impostor" > /dev/null

conflicting_verify clean
for volume in pgdata caddy_data caddy_config; do
  if engine volume inspect "${https_project}_$volume" > /dev/null 2>&1; then
    echo "Leaked HTTPS verification volume: ${https_project}_$volume" >&2
    exit 1
  fi
done
[ "$(sentinel_compose ps -q db)" = "$sentinel_id" ]
[ "$(engine container inspect --format '{{.State.StartedAt}}' "$sentinel_id")" = "$sentinel_start" ]
[ "$(sentinel_compose exec -T db psql -X -A -t -U postgres -c 'SELECT value FROM sentinel')" = "$token" ]
[ "$(sentinel_compose exec -T db cat /sentinel/value)" = "$token" ]
echo "ok  conflicting Compose and Docker variables left the sentinel container and both persistent volumes intact"
