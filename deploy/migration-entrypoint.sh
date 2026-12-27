#!/bin/sh
set -eu

# Select credentials from the service's environment file. Legacy installations
# and standalone invocations may supply a single DATABASE_URL.
if [ -n "${ADPULSE_MIGRATION_DATABASE_URL:-}" ]; then
  export DATABASE_URL="$ADPULSE_MIGRATION_DATABASE_URL"
fi
unset ADPULSE_MIGRATION_DATABASE_URL
exec "$@"
