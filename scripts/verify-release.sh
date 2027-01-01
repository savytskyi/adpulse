#!/bin/sh
# Checks a release candidate in disposable Compose projects. Nothing outside those projects is changed.
#
#   sh scripts/verify-release.sh demo              Build, start and seed the demo. Leaves it running for the browser test.
#   sh scripts/verify-release.sh recovery          Back up the demo, restore it and compare. Needs "demo" first.
#   sh scripts/verify-release.sh install           Start an empty production installation and check its boundaries.
#   sh scripts/verify-release.sh https             Start a production installation behind the bundled HTTPS proxy.
#   sh scripts/verify-release.sh readiness         Hold PostgreSQL in initialization, then recreate the stack.
#   sh scripts/verify-release.sh upgrade FILE      Restore a custom-format dump of an older version and upgrade it.
#   sh scripts/verify-release.sh egress [STEP]     Fail if a step, or the demo during its browser test, tried to reach the outside.
#   sh scripts/verify-release.sh clean             Remove the containers, volumes and files of every step.
set -eu

cd "$(dirname "$0")/.."
work=.release-verify
umask 077
[ ! -L "$work" ] || { echo "Refusing a symlink at $work" >&2; exit 1; }
mkdir -p "$work"
mkdir "$work/lock" || { echo "Another verifier is using $work" >&2; exit 1; }
trap 'rmdir "$work/lock" 2>/dev/null || true' 0
trap 'exit 1' HUP INT TERM

fail() { echo "$*" >&2; exit 1; }

# Resolve the workstation's configured local daemon, ignoring inherited Docker
# and Compose overrides. Give the CLI its own writable buildx state.
endpoint=$(env -i HOME="$HOME" PATH="$PATH" docker context inspect --format '{{.Endpoints.docker.Host}}')
case "$endpoint" in
  unix:///*) ;;
  *) fail "Release verification requires a local Docker Unix socket" ;;
esac
mkdir -p "$work/docker"
node -e 'console.log(JSON.stringify({cliPluginsExtraDirs: [process.argv[1]]}))' \
  "$HOME/.docker/cli-plugins" > "$work/docker/config.json"

ADPULSE_REVISION=$(git describe --always --abbrev=40 --dirty --exclude='*' 2>/dev/null || echo unknown)
port=${ADPULSE_VERIFY_PORT:-8788}
case "$port" in ''|*[!0-9]*) fail "ADPULSE_VERIFY_PORT must be numeric";; esac

engine() {
  env -i HOME="$HOME" PATH="$PATH" docker --config "$PWD/$work/docker" --host "$endpoint" "$@"
}

compose() {
  case "$name" in
    https) set -- -f "$PWD/compose.https.yaml" -f "$PWD/deploy/verify-https.compose.yaml" "$@" ;;
    readiness) set -- -f "$PWD/scripts/fixtures/slow-postgres.compose.yaml" "$@" ;;
  esac
  env -i HOME="$HOME" PATH="$PATH" VERIFY_PROJECT="$project" VERIFY_EGRESS="$PWD/$work/egress/$name" \
    ADPULSE_ENV_FILE="$PWD/$work/$name.env" ADPULSE_REVISION="$ADPULSE_REVISION" \
    BUILDX_CONFIG="$PWD/$work/docker/buildx" DOCKER_CONFIG="$PWD/$work/docker" \
    docker --config "$PWD/$work/docker" --host "$endpoint" compose \
    --project-name "$project" --project-directory "$PWD" --env-file "$PWD/$work/$name.env" \
    -f "$PWD/compose.yaml" -f "$PWD/deploy/verify.compose.yaml" "$@"
}

require_owner() {
  kind=$1
  format=$2
  shift 2
  [ "$#" -gt 0 ] || return 0
  owners=$(engine "$kind" inspect --format "$format" "$@")
  if printf '%s\n' "$owners" | grep -Fxv "$project" > /dev/null; then
    fail "Refusing to use unowned Docker resource in $project: $*"
  fi
}

# Check every resource Compose can discover by project label, plus the names
# Compose would use even if those resources carry no project label.
check_ownership() {
  containers=$(engine ps -aq --filter "label=com.docker.compose.project=$project")
  networks=$(engine network ls -q --filter "label=com.docker.compose.project=$project")
  volumes=$(engine volume ls -q --filter "label=com.docker.compose.project=$project")
  # These lists contain Docker IDs or names, one per line.
  # shellcheck disable=SC2086
  require_owner container '{{index .Config.Labels "org.adpulse.verification"}}' $containers
  # shellcheck disable=SC2086
  require_owner network '{{index .Labels "org.adpulse.verification"}}' $networks
  # shellcheck disable=SC2086
  require_owner volume '{{index .Labels "org.adpulse.verification"}}' $volumes
  for ref in "$project"_pgdata "$project"_caddy_data "$project"_caddy_config; do
    if owner=$(engine volume inspect --format '{{index .Labels "org.adpulse.verification"}}' "$ref" 2>/dev/null); then
      [ "$owner" = "$project" ] || fail "Refusing to use unowned Docker volume $ref"
    fi
  done
  for ref in "$project"_default "$project"_published; do
    if owner=$(engine network inspect --format '{{index .Labels "org.adpulse.verification"}}' "$ref" 2>/dev/null); then
      [ "$owner" = "$project" ] || fail "Refusing to use unowned Docker network $ref"
    fi
  done
}

select_environment() {
  name=$1
  project=$(cat "$work/$name.project")
  case "$project" in adpulse-verify-"$name"-*) token=${project##*-} ;; *) fail "Invalid project for $name" ;; esac
  case "$token" in *[!0-9a-f]*) fail "Invalid verification token" ;; esac
  if [ "${#token}" != 32 ] || [ "$project" != "adpulse-verify-$name-$token" ]; then
    fail "Invalid project for $name"
  fi
  check_ownership
}

create_environment() {
  if [ -e "$work/$1.project" ] || [ -e "$work/$1.env" ]; then
    fail "Run: sh scripts/verify-release.sh clean"
  fi
  token=$(openssl rand -hex 16)
  printf 'adpulse-verify-%s-%s\n' "$1" "$token" > "$work/$1.project"
  select_environment "$1"
  for image in "$project-app:local" "$project-migrate:local"; do
    if engine image inspect "$image" > /dev/null 2>&1; then fail "Image tag already exists: $image"; fi
  done
  # The containers write here as another user than the one of this computer.
  mkdir -p "$work/egress/$1"
  rm -f "$work/egress/$1/"*.jsonl
  chmod 777 "$work/egress/$1"
  env -i HOME="$HOME" PATH="$PATH" \
    ADPULSE_HTTP_PORT="$3" ADPULSE_PUBLIC_URL="${4:-http://localhost:$3}" sh scripts/init-self-hosted.sh "$2" "$work/$name.env" "$project"
}

# Nothing that this step ran may have tried to leave the stack, also if it caught the error. The other arguments are
# programs that have to be in the record, because nothing is known about one that did not load the guard.
check_egress() {
  engine network inspect --format '{{.Internal}}' "${project}_default" | grep -Fqx true || fail "The network of $name has a way out"
  node scripts/verification/egress-log.mjs "$work/egress/$name/log.jsonl" "$@"
}

# Proves both layers without a request to anybody. The guard stops and records the attempts of a program that hides
# its errors, in a record of its own. Without the guard, the container still has no route to leave by.
prove_isolation() {
  rm -f "$work/egress/$name/self-test.jsonl"
  compose exec -T -e ADPULSE_EGRESS_LOG=/egress/self-test.jsonl app node /verification/self-test.cjs
  if node scripts/verification/egress-log.mjs "$work/egress/$name/self-test.jsonl" > "$work/self-test.log" 2>&1; then
    fail "The guard missed the attempts of its own test"
  fi
  for host in fetch https socket resolver lookup datagram; do
    grep -q " $host.invalid" "$work/self-test.log" || fail "The guard did not record the attempt by $host"
  done
  echo "ok  a hidden attempt to leave fails the check, in each of six ways"
  routes=$(compose exec -T app node -e 'console.log(require("node:fs").readFileSync("/proc/net/route", "utf8").split("\n").slice(1).filter((line) => line.split("\t")[1] === "00000000").length)')
  [ "$routes" = 0 ] || fail "The app container has a route to the outside"
  echo "ok  the app container has no route to the outside"
}

sql() {
  database=$1
  shift
  compose exec -T db psql -X -w -q -A -t -v ON_ERROR_STOP=1 -U adpulse -d "$database" "$@"
}

http_status() {
  # shellcheck disable=SC2016 # JavaScript, not shell.
  compose exec -T app node -e '
    fetch(`http://127.0.0.1:3000${process.argv[1]}`, { method: process.argv[2] || "GET", redirect: "manual" })
      .then((response) => console.log(response.status))' "$1" "${2:-GET}"
}

expect_status() {
  actual=$(http_status "$2" "${3:-GET}")
  [ "$actual" = "$1" ] || fail "Expected $1 from ${3:-GET} $2, got $actual"
  echo "ok  ${3:-GET} $2 returns $1"
}

write_fingerprint() {
  # Keep the query status separate from sort. Partial output must fail too.
  sql "$1" < scripts/release-fingerprint.sql > "$2.raw"
  LC_ALL=C sort "$2.raw" > "$2"
  node scripts/check-fingerprint.mjs "$2"
}

check_migration_history() {
  sql "$1" > "$work/migrations-$1-$2.txt" <<'SQL'
SELECT migration_name FROM public."_prisma_migrations"
WHERE rolled_back_at IS NULL
ORDER BY migration_name;
SQL
  node scripts/verify-upgrade.mjs "$2" "$work/migrations-$1-$2.txt" || return 1
  unfinished=$(sql "$1" -c 'SELECT count(*) FROM public."_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL')
  [ "$unfinished" = 0 ] || fail "An unfinished migration is present"
}

check_runtime() {
  compose exec -T app node - <<'JS'
const { Client } = require('pg');
const assert = require('node:assert/strict');
const client = new Client({ connectionString: process.env.DATABASE_URL });
(async () => {
  await client.connect();
  try {
    const { rows: [role] } = await client.query(`
      SELECT current_user AS name, rolsuper, rolcreatedb, rolcreaterole,
             has_schema_privilege('public', 'CREATE') AS can_create,
             has_table_privilege('public."_prisma_migrations"', 'SELECT') AS can_read_migrations,
             has_table_privilege('public."ReleaseMaintenance"', 'UPDATE') AS can_edit_maintenance
      FROM pg_roles WHERE rolname = current_user
    `);
    assert.deepEqual(role, { name: 'adpulse_runtime', rolsuper: false, rolcreatedb: false,
      rolcreaterole: false, can_create: false, can_read_migrations: false, can_edit_maintenance: false });
    for (const secret of ['POSTGRES_PASSWORD', 'POSTGRES_MIGRATION_PASSWORD', 'ADPULSE_MIGRATION_DATABASE_URL']) {
      assert(!process.env[secret], `Unexpected privileged secret in app: ${secret}`);
    }
  } finally { await client.end(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
JS
  echo "ok  runtime connects without schema or cluster administration privileges"
}

case "${1:-}" in
  demo)
    create_environment demo demo "$port"
    # The browser test opens far more pages in three engines than one person does in 15 minutes.
    echo 'ADPULSE_API_RATE_LIMIT=20000' >> "$work/demo.env"
    compose build migrate app
    compose up -d --wait
    check_runtime
    compose exec -T app node dist/scripts/seedDemo.js > "$work/seed.log"
    grep -E '^(Account|Password): ' "$work/seed.log" > "$work/demo-accounts.txt"
    # Expected figures come straight from the stored rows, not from the reporting code.
    sql adpulse_demo < scripts/demo-expectations.sql > "$work/expected.json"
    prove_isolation
    check_egress dist/index.js dist/scripts/seedDemo.js deployWithMigrations.js exchange-rates.mjs gateway.mjs
    echo "Demo ready at http://localhost:$port"
    ;;

  recovery)
    select_environment demo
    write_fingerprint adpulse_demo "$work/before.txt"
    compose exec -T db pg_dump -U adpulse -d adpulse_demo --format=custom > "$work/demo.dump"
    compose exec -T db dropdb -U adpulse --if-exists adpulse_restore
    compose exec -T db createdb -U adpulse adpulse_restore
    compose exec -T db pg_restore -U adpulse -d adpulse_restore --exit-on-error < "$work/demo.dump"
    write_fingerprint adpulse_restore "$work/after.txt"
    check_migration_history adpulse_restore after
    index=$(sql adpulse_restore < scripts/upgrade-index.sql)
    [ "$index" = t ] || fail "Restored campaign-row index is absent or invalid"
    sql adpulse_restore < apps/api/scripts/financial-reporting-inventory.sql > "$work/recovery-inventory.txt"
    # A session or worker lease can change while the otherwise idle demo is up.
    grep -vE '^rows (RefreshTokenSession|RateLimitBucket|AdPulseSchedulerLock) ' "$work/before.txt" > "$work/before.cmp"
    grep -vE '^rows (RefreshTokenSession|RateLimitBucket|AdPulseSchedulerLock) ' "$work/after.txt" > "$work/after.cmp"
    diff "$work/before.cmp" "$work/after.cmp"
    echo "ok  $(wc -l < "$work/after.cmp" | tr -d ' ') row counts and ledger totals match after restore"
    ;;

  install)
    create_environment install install $((port + 1))
    compose build migrate app
    compose up -d --wait
    expect_status 200 /health
    expect_status 200 /login
    expect_status 200 /THIRD-PARTY-NOTICES.txt
    expect_status 401 /api/ad-pulse/integrations
    for path in /api/subscriptions/plans /api/payments/payment-methods /api/admin/users /api/settings/faqs /api/settings/privacy-policy /api/settings/terms-of-service; do
      expect_status 404 "$path"
    done
    expect_status 404 /api/webhooks/stripe POST
    if compose exec -T app node dist/scripts/seedDemo.js > /dev/null 2>&1; then
      echo "The demo seed must refuse a production installation" >&2
      exit 1
    fi
    echo "ok  the demo seed refuses a production installation"
    # Hosted mode needs the commercial extension. Without it, the server must stop instead of giving everyone access.
    status=0
    compose run --rm --no-deps -T -e ADPULSE_DEPLOYMENT=hosted app \
      timeout 60 node dist/index.js > "$work/hosted.log" 2>&1 || status=$?
    if [ "$status" = 0 ] || [ "$status" = 124 ] || ! grep -q 'commercial extension' "$work/hosted.log"; then
      echo "Hosted mode must name the missing extension and stop, got status $status" >&2
      exit 1
    fi
    echo "ok  hosted mode refuses to start without the commercial extension"
    [ "$(compose exec -T app id -u)" != 0 ] || { echo "The app must not run as root" >&2; exit 1; }
    echo "ok  the app does not run as root"
    compose exec -T app node dist/scripts/manageLocalAccount.js create owner@example.com "Workspace Owner" > "$work/install-account.txt"
    grep -q "^Password: " "$work/install-account.txt"
    echo "ok  the operator can create an account"
    check_runtime
    compose exec -T app node - <<'JS'
const { runWithSchedulerLock } = require('./dist/lib/schedulerLock');
const db = require('./dist/lib/database').default;
const key = 'release-verification';
runWithSchedulerLock(key, () => db.user.count({ where: { email: 'owner@example.com' } }))
  .then(async result => {
    if (!result.executed || result.result !== 1) throw Error('Worker lease or account read failed');
    const pending = await db.adPulseSchedulerLock.count({ where: { name: `ad-pulse:${key}` } });
    if (pending !== 0) throw Error('Worker lease was not released');
  })
  .finally(() => db.$disconnect())
  .catch(error => { console.error(error); process.exitCode = 1; });
JS
    echo "ok  runtime acquires and releases a worker lease and reads account data"
    check_egress dist/index.js deployWithMigrations.js manageLocalAccount.js
    ;;

  readiness)
    create_environment readiness install $((port + 6))
    mkdir "$work/startup-gate"
    chmod 755 "$work/startup-gate"

    compose build migrate app
    compose up -d --wait --wait-timeout 180 > "$work/readiness.log" 2>&1 &
    startup=$!
    attempts=0
    until compose logs db 2>/dev/null | grep -q 'Waiting at the PostgreSQL verification startup gate' &&
      compose exec -T db psql -X -U adpulse -d adpulse -c 'SELECT 1' > /dev/null 2>&1 &&
      db_id=$(compose ps -q db) &&
      [ "$(engine inspect --format '{{.State.Health.FailingStreak}}' "$db_id")" -gt 0 ]; do
      attempts=$((attempts + 1))
      [ "$attempts" -lt 60 ] || { touch "$work/startup-gate/continue"; wait "$startup" || :; fail "Socket-only startup was not observed"; }
      sleep 1
    done
    migrate_id=$(compose ps -aq migrate)
    [ "$(engine inspect --format '{{.State.Status}}' "$migrate_id")" = created ] ||
      fail "Migration started while PostgreSQL was socket-only"
    touch "$work/startup-gate/continue"
    wait "$startup" || { cat "$work/readiness.log" >&2; exit 1; }
    echo "ok  authenticated TCP readiness held migration during socket-only startup"
    expect_status 200 /health
    compose exec -T app node dist/scripts/manageLocalAccount.js create owner@example.com "Workspace Owner" > "$work/readiness-account.txt"
    owner_before=$(sql adpulse -c "SELECT id FROM public.\"User\" WHERE email = 'owner@example.com'")
    [ -n "$owner_before" ] || fail "No owner account before recreation"
    compose up -d --force-recreate --wait --wait-timeout 180
    [ "$db_id" != "$(compose ps -q db)" ] || fail "Database container was not recreated"
    owner_after=$(sql adpulse -c "SELECT id FROM public.\"User\" WHERE email = 'owner@example.com'")
    [ "$owner_before" = "$owner_after" ] || fail "Owner account was lost across recreation"
    expect_status 200 /health
    check_runtime
    echo "ok  database and app were recreated with the same persistent data"
    check_egress dist/index.js deployWithMigrations.js
    ;;

  https)
    https_port=$((port + 3))
    # Caddy issues a certificate from its own local authority for "localhost".
    public_url="https://localhost:$https_port"
    redirect_port=$((port + 4))
    create_environment https install $((port + 5)) "$public_url"
    printf 'ADPULSE_HTTPS_PORT=%s\nADPULSE_HTTPS_REDIRECT_PORT=%s\n' "$https_port" "$redirect_port" >> "$work/https.env"
    compose build migrate app
    compose up -d --wait
    compose exec -T proxy cat /data/caddy/pki/authorities/local/root.crt > "$work/https-ca.crt"
    compose exec -T app node dist/scripts/manageLocalAccount.js create owner@example.com "Workspace Owner" > "$work/https-account.txt"
    node scripts/check-https.mjs "$public_url" "http://localhost:$redirect_port" "$work/https-ca.crt" "$work/https-account.txt"
    check_egress dist/index.js deployWithMigrations.js
    ;;

  # Construct a predecessor from restored synthetic demo data: the older release, or with "public-main" the schema of the
  # public main branch. The optional stale marker intentionally reproduces the audit's negative control.
  predecessor)
    case "${2:-}" in ''|stale-marker|public-main) ;; *) fail "Unknown predecessor option" ;; esac
    [ -s "$work/demo.dump" ] || fail "Run demo and recovery first"
    create_environment predecessor install $((port + 2))
    compose up -d --wait db
    compose exec -T db pg_restore -U adpulse --role=adpulse_migrate -d adpulse \
      --no-owner --no-privileges --exit-on-error < "$work/demo.dump"
    from=20261228090000_configuration_mutation_safety
    stale=
    case "${2:-}" in public-main) from=20261231090000_interrupted_report_runs ;; stale-marker) stale=stale ;; esac
    keys=$(node scripts/verify-upgrade.mjs keys "$from")
    sql adpulse -v previous="${keys% *}" -v current="${keys#* }" -v stale="$stale" <<'SQL'
BEGIN;
DROP FUNCTION public."refuse_second_workspace_payer"() CASCADE;
ALTER TABLE public."Subscription" DROP COLUMN "billingAccountId" CASCADE, ALTER COLUMN "workspaceId" SET NOT NULL;
DROP TABLE public."DerivedResult", public."WorkspaceCostSettings", public."WorkspaceCost";
DROP TABLE public."ClientPortalSession", public."ClientPortalDomain", public."ClientPortalNote", public."ClientPortal", public."WorkspaceGrantEvent", public."WorkspaceGrantInvitation", public."WorkspaceGrant";
DROP TABLE public."ConnectionInvitationStep", public."ConnectionInvitation";
DROP TYPE public."ConnectionInvitationStepStatus";
ALTER TABLE public."PlatformConnection" DROP COLUMN "importsSelectedOnly", DROP COLUMN "importedAccountIds";
DROP TABLE public."IncidentNotice", public."IncidentEvent", public."Incident", public."AlertPolicy";
DROP TYPE public."IncidentStatus", public."IncidentCategory";
DROP TABLE public."ClientReportShare", public."ClientReport", public."ClientReportProfile", public."ReportBrand";
DROP TABLE public."SpendBudget", public."MemberDigest", public."OwnerTrial", public."ProviderSyncCompletion", public."BillingAccountWorkspace", public."BillingAccount";
DELETE FROM public."_prisma_migrations" WHERE migration_name > '20261231090000_interrupted_report_runs';
UPDATE public."ReleaseMaintenance" SET "releaseKey" = :'previous'
WHERE "releaseKey" = :'current' AND :'stale' = '';
COMMIT;
SQL
    # Public main has the rest already.
    [ "$from" = 20261231090000_interrupted_report_runs ] || sql adpulse <<'SQL'
BEGIN;
DROP TABLE public."PaymentCoverageWindow", public."ShopifyRedaction";
DROP INDEX public."AdPulseAttributionTouch_workspaceId_externalSourceId_idx";
ALTER TABLE public."PaymentIntegration"
  DROP COLUMN "generation", DROP COLUMN "pendingAuthorization", DROP COLUMN "pendingShopDomain",
  DROP COLUMN "pendingExpiresAt", DROP COLUMN "pendingClaimed";
ALTER TABLE public."PaymentRecord" DROP COLUMN "shopifyPurchaseId", DROP COLUMN "shopifyRedactedAt";
ALTER TABLE public."AdPulseExternalIdentity" DROP COLUMN "sources";
ALTER TABLE public."ReportRun" DROP COLUMN "snapshotAdFxKeys", DROP COLUMN "schedulerLeaseOwnerId";
ALTER TYPE public."ReportRunStatus" RENAME TO "ReportRunStatusWithInterrupted";
CREATE TYPE public."ReportRunStatus" AS ENUM ('SUCCESS', 'FAILED', 'PARTIAL', 'PENDING', 'RUNNING');
ALTER TABLE public."ReportRun" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE public."ReportRun" ALTER COLUMN "status" TYPE public."ReportRunStatus" USING "status"::text::public."ReportRunStatus";
ALTER TABLE public."ReportRun" ALTER COLUMN "status" SET DEFAULT 'PENDING';
DROP TYPE public."ReportRunStatusWithInterrupted";
ALTER TABLE public.attributed_conversions ALTER COLUMN revenue_amount TYPE DECIMAL(18, 6);
ALTER TABLE public.attributed_conversion_credits ALTER COLUMN revenue_amount TYPE DECIMAL(18, 6);
DELETE FROM public."_prisma_migrations" WHERE migration_name > '20261228090000_configuration_mutation_safety';
COMMIT;
SQL
    report_rows=$(sql adpulse -c 'SELECT count(*) FROM public."ReportCampaignRow"')
    [ "$report_rows" -gt 0 ] || fail "The synthetic predecessor must have campaign rows"
    compose exec -T db pg_dump -U adpulse -d adpulse --format=custom > "$work/predecessor.dump"
    echo "Synthetic predecessor contains $report_rows campaign rows"
    ;;

  upgrade)
    dump=${2:?Give the path of a pg_dump --format=custom file}
    if [ ! -f "$dump" ] || [ ! -s "$dump" ]; then
      fail "Missing or empty upgrade dump: $dump"
    fi
    create_environment upgrade install $((port + 2))
    # Keep restored provider data off external networks. No provider workers are
    # needed to verify the upgrade or the health endpoint.
    cat >> "$work/upgrade.env" <<'ENV'
AD_PULSE_SCHEDULER_ENABLED=false
ADPULSE_HISTORY_SYNC_ENABLED=false
AD_PULSE_PAYMENT_SYNC_ENABLED=false
AD_PULSE_SOCIAL_AUDIENCE_SYNC_ENABLED=false
AD_PULSE_ORGANIC_SOCIAL_SYNC_ENABLED=false
AD_PULSE_TELEGRAM_SNAPSHOT_ENABLED=false
AD_PULSE_ATTRIBUTION_WORKER_ENABLED=false
ADPULSE_LIFECYCLE_ENABLED=false
ENV
    compose up -d --wait db
    compose exec -T db pg_restore -U adpulse --role=adpulse_migrate -d adpulse \
      --no-owner --no-privileges --exit-on-error < "$dump"
    keys=$(node scripts/verify-upgrade.mjs keys)
    release_key=${keys#* }
    marker=$(sql adpulse -v release_key="$release_key" <<'SQL'
SELECT count(*) FROM public."ReleaseMaintenance" WHERE "releaseKey" = :'release_key';
SQL
    )
    [ "$marker" = 0 ] || fail "Inconsistent maintenance marker: target release already recorded in predecessor"
    invalid=$(sql adpulse -c 'SELECT count(*) FROM public."ReleaseMaintenance" WHERE "completedAt" IS NOT NULL AND "remainingPurchases" IS DISTINCT FROM 0')
    [ "$invalid" = 0 ] || fail "Inconsistent maintenance marker: completed maintenance has outstanding work"
    from=$(check_migration_history adpulse before)
    echo "Upgrading from $from"
    # Public main has the first four of these columns already.
    case "$from" in *_interrupted_report_runs) known=4 ;; *) known=0 ;; esac
    columns=$(sql adpulse -c "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND (table_name, column_name) IN (('PaymentIntegration', 'generation'), ('PaymentRecord', 'shopifyPurchaseId'), ('ReportRun', 'snapshotAdFxKeys'), ('ReportRun', 'schedulerLeaseOwnerId'), ('Subscription', 'billingAccountId'))")
    [ "$columns" = "$known" ] || fail "Unexpected target schema in predecessor"
    write_fingerprint adpulse "$work/upgrade-before.txt"
    sql adpulse < scripts/upgrade-report.sql > "$work/report-before.txt"
    compose build migrate app
    compose run --rm --no-deps -T migrate
    check_migration_history adpulse after
    applied=$(sql adpulse -c "SELECT count(*) FROM public._prisma_migrations WHERE migration_name IN ('20261229090000_payment_lifecycle', '20261229100000_shopify_archived_store_lookup', '20261230090000_financial_coverage_and_precision', '20261231090000_interrupted_report_runs', '20270101090000_billing_accounts', '20270102090000_owner_trials', '20270103090000_member_digest', '20270104090000_client_reports', '20270105090000_connection_invitations', '20270106090000_incidents', '20270107090000_spend_budgets', '20270107090000_workspace_costs', '20270107090000_workspace_grants', '20270108090000_client_portals', '20270109090000_derived_results', '20270110090000_single_workspace_payer', '20270111090000_provisional_client_connections') AND applied_steps_count > 0 AND finished_at IS NOT NULL AND rolled_back_at IS NULL")
    [ "$applied" = 17 ] || fail "A target migration has no applied steps"
    index=$(sql adpulse < scripts/upgrade-index.sql)
    [ "$index" = t ] || fail "Expected campaign-row index is absent or invalid"
    schema=$(sql adpulse <<'SQL'
SELECT count(*) FROM information_schema.columns
WHERE table_schema = 'public' AND (
  (table_name, column_name) IN (
    ('PaymentIntegration', 'generation'), ('PaymentRecord', 'shopifyPurchaseId'),
    ('ReportRun', 'snapshotAdFxKeys'), ('ReportRun', 'schedulerLeaseOwnerId'),
    ('PaymentCoverageWindow', 'coveredUntil'), ('ShopifyRedaction', 'digest'),
    ('Subscription', 'billingAccountId'), ('BillingAccountWorkspace', 'activatedAt'),
    ('ProviderSyncCompletion', 'completedAt'), ('OwnerTrial', 'startedAt'), ('MemberDigest', 'lastSlot'), ('ClientReport', 'slot'), ('ConnectionInvitationStep', 'stateHash'), ('PlatformConnection', 'importsSelectedOnly'), ('PlatformConnection', 'importedAccountIds'), ('ConnectionInvitationStep', 'encryptedAuthorization'),
    ('IncidentNotice', 'recipientKey'), ('SpendBudget', 'pastAmounts'), ('WorkspaceGrant', 'role'), ('ClientReport', 'clientVisibleAt'), ('ClientPortalSession', 'tokenHash'), ('WorkspaceCost', 'startsOn'), ('DerivedResult', 'revision')
  ) OR (table_name IN ('attributed_conversions', 'attributed_conversion_credits')
    AND column_name = 'revenue_amount' AND numeric_precision = 21 AND numeric_scale = 9)
);
SQL
    )
    [ "$schema" = 25 ] || fail "Expected payment, reporting and billing schema is absent"
    marker=$(sql adpulse -v release_key="$release_key" <<'SQL'
SELECT count(*) FROM public."ReleaseMaintenance"
WHERE "releaseKey" = :'release_key' AND "completedAt" IS NOT NULL AND "remainingPurchases" = 0;
SQL
    )
    [ "$marker" = 1 ] || fail "Expected completed release maintenance marker"
    write_fingerprint adpulse "$work/upgrade-after.txt"
    node scripts/verify-upgrade.mjs changes "$work/upgrade-before.txt" "$work/upgrade-after.txt" "$from"
    sql adpulse < scripts/upgrade-report.sql > "$work/report-after.txt"
    diff "$work/report-before.txt" "$work/report-after.txt"
    sql adpulse < apps/api/scripts/financial-reporting-inventory.sql > "$work/upgrade-inventory.txt"
    echo "ok  target migration and index verified; saved reports, row counts and exact ledger totals match the upgrade contract"
    compose up -d --no-deps --wait app
    expect_status 200 /health
    check_runtime
    check_egress dist/index.js deployWithMigrations.js
    ;;

  egress)
    select_environment "${2:-demo}"
    check_egress dist/index.js
    ;;

  images)
    select_environment demo
    printf '%s\n' "$project-app:local" "$project-migrate:local"
    ;;

  clean)
    case "${2:-}" in
      '') steps='demo install upgrade https predecessor readiness' ;;
      demo|install|upgrade|https|predecessor|readiness) steps=$2 ;;
      *) fail "Unknown verification step: $2" ;;
    esac
    for step in $steps; do
      if [ -f "$work/$step.project" ]; then
        select_environment "$step"
        # Delete only the resources just inspected. A foreign container attached
        # to a network or volume makes Docker refuse the deletion.
        for ref in $containers; do engine rm -f "$ref"; done
        for ref in $networks; do engine network rm "$ref"; done
        for ref in $volumes; do engine volume rm "$ref"; done
        for image in "$project-app:local" "$project-migrate:local"; do
          if owner=$(engine image inspect --format '{{index .Config.Labels "org.adpulse.verification"}}' "$image" 2>/dev/null) &&
            [ "$owner" = "$project" ]; then
            engine image rm "$image"
          fi
        done
        if [ "$step" = readiness ]; then rm -rf "$work/startup-gate"; fi
        rm -f "$work/$step.project" "$work/$step.env"
      fi
    done
    if [ -z "${2:-}" ]; then rm -rf "$work"; fi
    ;;

  *)
    sed -n '2,12p' "$0" >&2
    exit 1
    ;;
esac
