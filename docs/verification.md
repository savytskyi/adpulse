# Verification

`.github/workflows/ci.yml` defines the automated checks, including a synthetic upgrade. Run the checks locally and record the results against the commit being released.

## Check a change

Use Node 24 and the PostgreSQL server tools on macOS or Linux, as a non-root user.

```sh
cd apps/api
npm ci --no-audit --no-fund
export TZ=UTC DATABASE_URL=postgresql://blocked:blocked@127.0.0.1:1/test_database_blocked
npm run db:generate:check
npm run lint
npm run typecheck
npm run test:unit -- --ci
npm run test:integration
npm run build:verify
```

- Nothing listens at that database URL, so a unit test cannot reach a real database.
- `lint` reports only defects and unsafe code, such as unhandled promises, `any`, unused code and wrong hook dependencies. If a rule is wrong for one line, disable it on that line and write the reason after `--`.
- `db:generate:check` regenerates the tracked Prisma client and fails if it changes. Commit the client together with the schema.
- `test:integration` starts its own PostgreSQL cluster in a temporary directory without TCP, and removes it afterwards. It ignores inherited database and provider settings. Set `PG_BIN` if `pg_config --bindir` does not find the server binaries, for example `PG_BIN=/opt/homebrew/opt/postgresql@18/bin`. To run one file, add `-- --runTestsByPath <file>`.
- Do not run the unit and integration suites at the same time in one checkout. Both use the generated client.

```sh
cd apps/web
npm ci --no-audit --no-fund
npm run lint
TZ=UTC npm run test:run
npm run build:verify
```

`build:verify` type-checks and bundles without uploading source maps, even if Sentry credentials are present.

```sh
node scripts/check-repository.mjs        # no secrets, dumps or machine paths are tracked, and documentation links work
node scripts/check-licenses.mjs apps/api # runtime licenses are compatible. Repeat for apps/web.
sh scripts/check-secret-scan.sh          # scans the history for secrets. Needs gitleaks 8.30 or newer.
```

## Check a release

```sh
sh scripts/verify-release.sh demo
(cd e2e && npm ci && npx playwright install chromium webkit firefox && npm test)
sh scripts/verify-release.sh egress
sh scripts/verify-release.sh recovery
sh scripts/verify-release.sh install
sh scripts/verify-release.sh readiness
sh scripts/test-release.sh
```

Use a local Docker Engine and Compose v2.24.4 or newer. The verifier selects generated projects with explicitly chosen Compose files and checks resource labels before deleting anything. It ignores inherited Docker and Compose overrides. If a port in the range 8788–8794 is taken, set `ADPULSE_VERIFY_PORT` for every step and `ADPULSE_E2E_URL=http://localhost:<port>` for Playwright. Run `sh scripts/verify-release.sh clean` after an interrupted run.

The browser test runs in Chromium, WebKit and Firefox. It signs in, compares a 30-day report and its CSV export against SQL totals, and exercises sessions, workspace controls, attribution and phone widths. Recovery checks row counts and exact payment and refund totals. Readiness holds PostgreSQL on its temporary socket server, observes the failed TCP check, then finishes a fresh installation and recreates its containers.

### No request to a real service

Building the images, installing packages and downloading browsers needs the network. What runs afterwards does not get it:

- **Containers.** The network of a verified stack has no route to the outside, and only a small gateway publishes the port. Every Node process, such as the migration, the app and the demo seed, loads [`no-egress.cjs`](../scripts/verification/no-egress.cjs), which refuses and records each connection and name lookup that would leave the stack. Each step fails when the record holds an attempt, also one whose error the app caught, or when a process that belongs to the step is not in it. `egress` checks the demo again after the browser test.
- **Exchange rates.** [`exchange-rates.mjs`](../scripts/verification/exchange-rates.mjs) answers through `AD_PULSE_FX_BASE_URL` with invented rates for EUR, GBP and USD, none for a weekend, an outage for CHF and "not quoted" for others. The browser test calculates its expected totals from them. An installation still uses the real source.
- **Browsers.** Every page goes through a proxy that refuses and records whatever is not local. A test that answers a request itself does not reach it.
- **PostgreSQL tests.** `npm run test:integration` loads the same guard.

The `demo` step tries to leave in six ways with a program that hides its errors, and fails if one of them is missing in the record. All names in these tests end in `.invalid`, and the guard stops them before a name server is asked. PostgreSQL and the engine of Prisma are no Node programs, so only the network keeps them inside. The local PostgreSQL tests have no such network, and there the two are not observed.

`test-release.sh` uses the idle demo and its recovery dump for a populated synthetic upgrade, with negative controls for SQL failure, invalid fingerprints and inconsistent migration history. It also runs the bundled HTTPS check with conflicting environment variables and proves a separate sentinel installation and its volumes survive cleanup. A passing run cleans up the verification projects.

The upgrade check takes a custom-format dump of one of two releases and recognizes which one it is by its last applied migration:

| Last migration | Release | Later migrations |
| --- | --- | --- |
| `20261231090000_interrupted_report_runs` | Public `main` from the first commit `ad813a1` to `e34f90a` | 13 for editions, which add tables, columns and two triggers, and make `Subscription.workspaceId` optional |
| `20261228090000_configuration_mutation_safety` | The release before it | 17: also payment lifecycle, archived Shopify store lookup, financial coverage and precision, and interrupted report runs |

`test-release.sh` runs both with the synthetic demo. `npm run test:integration` also upgrades both schemas with a few rows, without Docker, and compares the result with a fresh installation.

```sh
sh scripts/verify-release.sh upgrade path/to/older.dump
sh scripts/verify-release.sh clean
```

The check requires one of these two histories exactly and verifies the resulting [migration history](../apps/api/prisma/migrations), payment lifecycle and coverage tables, attribution precision, the valid campaign-row index, and the completed maintenance marker. It compares expected row counts, exact ledger totals, and saved report payloads and campaign rows. The restored copy uses an internal Docker network. A synthetic pass establishes behavior on the fixture. A representative production rehearsal also needs isolated data with realistic shapes and scale, migration and write-lock timing, application report comparisons and rollback practice.

## Make a release

1. Set the same version in `apps/api/package.json`, `apps/web/package.json` and `e2e/package.json`, and their lockfiles, and update the [changelog](../CHANGELOG.md).
2. Run every check on this page, and rehearse the upgrade from the previous release.
3. Tag the commit. Rebuilding it gives the same dependencies and base images, but not a byte-identical image.
