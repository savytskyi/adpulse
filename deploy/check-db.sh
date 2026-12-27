#!/bin/sh
set -eu
# The entrypoint's temporary server listens on a Unix socket only. Authenticate and
# run a query over TCP against the final server, using the migration identity.
if [ -n "$POSTGRES_MIGRATION_PASSWORD" ]; then
  user=adpulse_migrate
  PGPASSWORD=$POSTGRES_MIGRATION_PASSWORD
else
  user=$POSTGRES_USER
  PGPASSWORD=$POSTGRES_PASSWORD
fi
export PGPASSWORD
PGCONNECT_TIMEOUT=2 psql -X -w -v ON_ERROR_STOP=1 -h db -U "$user" -d "$POSTGRES_DB" -c 'SELECT 1' > /dev/null
