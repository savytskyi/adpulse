#!/bin/sh
# Scans the Git history for secrets. First it proves that the allowlist does not hide a new secret in a test file.
# Usage: sh scripts/check-secret-scan.sh [path to gitleaks]
set -eu

cd "$(dirname "$0")/.."
gitleaks=${1:-gitleaks}
probe=$(mktemp -d)
trap 'rm -rf "$probe"' EXIT
mkdir -p "$probe/apps/api/src"
# Random throwaway values in the shape of real credentials.
printf 'const stripe = "sk_live_%s";\nconst github = "ghp_%s";\n' "$(openssl rand -hex 12)" "$(openssl rand -hex 18)" > "$probe/apps/api/src/probe.test.ts"
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 2>/dev/null > "$probe/apps/api/src/key.test.ts"
report=$probe/report.json
"$gitleaks" dir "$probe/apps" --config .gitleaks.toml --redact --no-banner --log-level error --exit-code 0 --report-format json --report-path "$report"
for rule in stripe-access-token github-pat private-key; do
  grep -q "\"RuleID\": \"$rule\"" "$report" || { echo "The scan no longer detects $rule" >&2; exit 1; }
done
echo "ok  planted secrets are detected"

"$gitleaks" git . --config .gitleaks.toml --redact --no-banner --verbose
