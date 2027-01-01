# Operating AdPulse

## One production instance

`0.1.0` is the initial release for evaluation. These steps set up a production-mode installation, so that you can test it as it will run. Verify your providers before relying on real data. See [supported versions](../SECURITY.md#supported-versions).

Use the [Compose quickstart](../README.md) in `install` mode. Set `ADPULSE_PUBLIC_URL=https://adpulse.example.com` when generating the environment for an HTTPS installation. The script creates `.env.self-hosted` with private file permissions and individual generated secrets. Compose reads it for interpolation and passes the app its runtime connection string.

If the default port is busy, choose a local port from 1 to 65535 without leading zeros. For example, `ADPULSE_HTTP_PORT=8790 sh scripts/init-self-hosted.sh demo` sets the demo address to `http://localhost:8790`. For HTTPS, supply an origin without a path or trailing slash. The public port can differ from the local port.

## HTTPS

Compose can run a [Caddy](https://caddyserver.com) proxy that gets and renews the certificate. Point the DNS record of your domain at the server, open ports 80 and 443, and generate the environment with the public address:

```sh
ADPULSE_PUBLIC_URL=https://adpulse.example.com sh scripts/init-self-hosted.sh install
sh scripts/self-hosted.sh install up -d --build --wait
```

The lifecycle script includes the HTTPS Compose file when the environment defines `ADPULSE_DOMAIN`. Keep that value set while operating or removing the bundled proxy. If you installed without HTTPS first, set `FRONTEND_URL`, `ADMIN_URL` and `BACKEND_URL` in `.env.self-hosted` to the public address and add `ADPULSE_DOMAIN=adpulse.example.com`.

To use your own proxy instead, terminate TLS on the same host and forward traffic to `127.0.0.1:8787`. Keep the app and PostgreSQL off public interfaces. Forward the original host and scheme and replace untrusted forwarding headers at the proxy boundary. Preserve webhook request bodies and headers. Omit query strings and raw callback, reset, redirect, and webhook paths from proxy access logs. The app serves SPA deep links, assets, `/api`, redirects, and `/health`. Keep the database and application out of general-purpose shared container networks. For a managed database, use a dedicated database and the separate roles below.

Use the same public origin for `FRONTEND_URL`, `BACKEND_URL`, and `ADMIN_URL` on this path. Use HTTPS for remote access. The production localhost URL is for smoke checks. Operators supply their own privacy and terms pages when they open signups or enable providers. The bundled static site uses a default same-origin content security policy. A separately hosted frontend needs its own policy for optional social sign-in SDKs.

The `migrate` image runs the migrations and the release backfill before `app` starts. Both images use the slim Node base without npm. The `migrate` image adds OpenSSL and the Prisma CLI and is also the place for operator commands. The source revision, both lockfiles, the Node image and the PostgreSQL image are release inputs. Record the exact commit and image digests for a promoted release. Rebuild from updated and reviewed base images on security updates.

## PostgreSQL roles

PostgreSQL provisions three roles on a fresh bundled volume.

- `adpulse` is the bootstrap administrator for provisioning, backup and restore.
- `adpulse_migrate` owns the AdPulse database and creates schema objects. The migration service uses `ADPULSE_MIGRATION_DATABASE_URL` for Prisma and release backfill.
- `adpulse_runtime` connects through `DATABASE_URL`. It can use the schema and sequences and select, insert, update and delete application rows. It cannot create schema objects or access the Prisma migration history or release maintenance markers. Compose clears administrator and migration credentials from the app environment.

For a managed deployment, provision a login that owns the application's dedicated database, schema and migration objects. Set `ADPULSE_MIGRATION_DATABASE_URL` to its direct connection string. Provision a separate runtime login with `CONNECT` on that database and set `DATABASE_URL` to its connection string. Set `ADPULSE_DB_RUNTIME_ROLE` to the runtime role's name when using the bundled migration job so it grants schema usage, sequence usage and application table access after each migration. Keep schema creation and table ownership with the migration role. For manually applied migrations, repeat those grants after each release and revoke table grants for `_prisma_migrations` and `ReleaseMaintenance`. The bundled grants target the `public` schema.

Existing bundled volumes and environment files continue to use their existing database URL and role. PostgreSQL's initialization scripts run only when the volume is empty. To adopt split roles, first confirm a backup and restore on a separate new installation. Start its `db` service by itself so the roles are provisioned, restore into that empty database as `adpulse` with `pg_restore --role=adpulse_migrate --no-owner --no-privileges --exit-on-error`, then run the normal Compose startup to apply migrations and grants. Preserve the old application's signing and encryption secrets in the new environment when moving your own installation.

## Configuration

- `ADPULSE_DEPLOYMENT` is `self-hosted` unless you set it. `hosted` needs a commercial extension that is not part of this repository, and the server refuses to start without it. Any other value, also `Hosted`, stops the start, the maintenance, every operator command and plain Prisma commands such as `db:migrate:prod` before they open the database.
- Set Mailgun credentials to enable email. Set `VITE_ADPULSE_EMAIL_AUTH_ENABLED=true` before rebuilding the self-hosted UI to show email signup and reset links. Without them, reports can only go to Telegram, and team invitations cannot be sent. The operator CLI works without email.
- AdPulse sends no usage data. Error reports to your own Sentry project are off until you set `ADPULSE_TELEMETRY_ENABLED=true` and `SENTRY_DSN`. For the browser, build React with `VITE_ADPULSE_TELEMETRY_ENABLED=true` and `VITE_SENTRY_DSN`. The reports hold the route, method and status code, and no request data.
- Configure live connectors individually, using owned apps and workspace credentials. See [provider support](provider-support.md) and [provider onboarding](provider-onboarding.md). LinkedIn Ads and YouTube stay off until you set `ADPULSE_LINKEDIN_ADS_ENABLED=true` or `ADPULSE_YOUTUBE_ENABLED=true`.
- A signed-in person may make 3,000 API requests in 15 minutes, which is about 150 page loads. People who share an address do not share this limit. Requests without a sign-in count per address, also up to 3,000. `ADPULSE_API_RATE_LIMIT` replaces these numbers. Sign-in has [its own limits](#sign-in-protection).
- Webhooks and server-side events are limited to 6,000 per address in 15 minutes, because a provider sends the events of all workspaces from a few addresses. `ADPULSE_WEBHOOK_RATE_LIMIT` changes that.
- With several API replicas, all of them share the limits for provider requests through PostgreSQL. See [request limits](provider-sync-coverage.md#request-limits).

### Smart Page destinations

Before publishing a Smart Page with web destinations, add the approved hostnames to `.env.self-hosted`. Use a comma-separated list of bare hostnames. Include any image hosts the pages use.

```dotenv
AD_PULSE_SMART_LINK_ALLOWED_DESTINATION_HOSTS=offers.your-business.com,assets.your-business.com
```

Replace the example hostnames with your own and recreate the app container to load the environment file.

```sh
sh scripts/self-hosted.sh install up -d --force-recreate app
```

You can save drafts before setting up these hosts. Keep the private-destination and unrestricted-host switches off unless your use case requires them.

## Sign-in protection

Two limits work together. Both count in PostgreSQL, so all API replicas share them, and both end by themselves.

- **Per address:** 60 failed sign-ins or registrations in 15 minutes.
- **Per account:** after 10 failed sign-ins, the next attempt waits 30 seconds, then 1, 2, 4 and at most 5 minutes. The count ends with a successful sign-in, or one hour after the last attempt that was let through. Invented accounts are counted too, so the answer does not tell which accounts exist.

An address that signed in to an account in the last 30 days, or completed a password reset for it, has its own count for that account. Strangers therefore cannot keep people out of the places where they usually work. Existing sessions and social sign-in are not affected either.

Each process checks one password at a time and lets at most 20 wait, so a flood of sign-ins slows reports and webhooks down but does not stop them.

What this does not do:

- During a lasting attack on one account, its owner may have to retry from a **new** address, or reset the password. Without an email service, only the wait remains.
- An attacker with many addresses can still try about 290 passwords a day for one account. A long password that is used nowhere else withstands that. There is no second factor.
- One guess per account, each from another address, stays below both limits. This is how leaked password lists are tried. A proxy or firewall with bot detection helps against it.
- A flood from many addresses can fill the queue, and sign-ins are then refused for as long as it lasts.
- The proxy must pass on the real client address. Otherwise everybody shares one count.

## Running a modified version

The AGPL asks you to offer the source of your version to everyone who uses it over a network. The sign-in and Settings pages link to it. Set `ADPULSE_SOURCE_URL` in the environment file to the address of your source and rebuild. Without it, the pages link to the original project.

## Backup and restore

Make a regular encrypted logical backup with PostgreSQL tools. For the standard Compose installation, run the dump command from the checkout.

```sh
umask 077
sh scripts/self-hosted.sh install exec -T db \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > adpulse.dump
```

Store the encrypted environment or secret-store export separately. Include the encryption key, signing material, exact source revision or image digests, and PostgreSQL version. Keep keys under restricted access and never commit the dump or environment. Align backup and snapshot expiration with the provider and tenant retention schedule. Test restore on a separate empty database before relying on the backup.

```sh
sh scripts/self-hosted.sh install exec -T db createdb -U adpulse adpulse_restore
sh scripts/self-hosted.sh install exec -T db \
  pg_restore -U adpulse -d adpulse_restore --exit-on-error < adpulse.dump
```

Use a separate, isolated app with the restored database and its original encryption key to test login, workspace membership, and representative reports. Block provider egress while testing a restore. [Replay the deletion ledger](data-lifecycle.md#backups) before the restored data becomes accessible. Rotate restored signing material if it should issue fresh sessions.

## Upgrade

Migrations only go forward. To go back, restore the backup and start the previous version, so do not skip step 2.

1. Read the [changelog](../CHANGELOG.md). Check out the new release.
2. Stop the app with `sh scripts/self-hosted.sh install stop app` and make a backup.
3. If your version is the public `main` of late December 2026 (last migration `20261231090000_interrupted_report_runs`) or the release before it (`20261228090000_configuration_mutation_safety`), run `sh scripts/verify-release.sh upgrade adpulse.dump` on a local Docker daemon. The verifier checks the migration history, index, maintenance marker, exact ledger totals and saved report data in a separate project with external egress blocked. Rehearse representative reports, write-lock timing and rollback on a suitably isolated copy before upgrading an installation you depend on. Run `sh scripts/verify-release.sh clean` when you finish.
4. Run `sh scripts/self-hosted.sh install up -d --build --wait`. The migrations and the attribution backfill run before the app starts. If either fails, the app stays stopped and the step can be repeated.
5. Recompute older attribution if the changelog asks for it. The tool is in the migration image:

   ```sh
   sh scripts/self-hosted.sh install run --rm migrate \
     node dist/scripts/recomputeAttribution.js --workspaceId=<id> --from=2026-01-01 --to=2026-12-31
   ```

   This only counts. Add `--apply` to write.
6. Check `/health`, sign in and compare a report.

To choose a custom environment and project at setup, run `sh scripts/init-self-hosted.sh install .env.team team-adpulse`. Pass `--env-file .env.team` immediately after `install` in each lifecycle command. The script reads the project identity from the file and uses the selected local Docker context. Keep that file with its original installation identity and credentials.

For an older bundled installation, set `COMPOSE_PROJECT_NAME` to the exact project you already use and keep its existing database container. The script checks its project and database credentials before operating it. Use `stop` to keep that ownership proof. To move to a newly labeled installation, follow the backup and isolated restore procedure above.

A new PostgreSQL major version needs a dump and restore of its own. For details about the backfill, see [concurrency and maintenance](concurrency-workflows.md).

## Correct an unsupported currency

Earlier builds accepted any three letters as a currency in audience events. The current release refuses unknown codes. A sale that already has one stays in the database, is left out of converted totals, and is named in a report warning. List such records:

```sh
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/currencyRecords.js list
```

Find out from the sender which currency the sale really had. The first command below only shows the change, the second one writes it and adds an audit entry. The amount never changes, and a record with a supported currency is refused.

```sh
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/currencyRecords.js correct <id> USD
sh scripts/self-hosted.sh install run --rm migrate node dist/scripts/currencyRecords.js correct <id> USD --apply
```

## Find accounts that differ only in capitals

New accounts cannot use an address that exists in another spelling. Earlier versions allowed it. Such accounts keep working if people sign in with the exact spelling. To list them:

```sh
sh scripts/self-hosted.sh install exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT lower(email), array_agg(email) FROM \"User\" GROUP BY 1 HAVING count(*) > 1"'
```

The app does not merge them, because each one can own workspaces. Ask the person which account to keep, and let them delete the other one in Settings.

## Remove data

- **Disconnecting a provider** deletes its credentials at once and revokes them where the provider allows it. LinkedIn, YouTube, Slack and Shopify data follows after a few days, because those providers require it. Shopify data includes orders and refunds.
- **Deleting a provider's data, a workspace or an account** is in Settings. Workspaces and accounts lose access and credentials at once, and the rows follow in the background.
- **Old provider data** is only counted until you set `ADPULSE_PROVIDER_RETENTION=enforce`.
- **Backups** keep what they contain. Let them expire, and replay deletions after a restore.
- **Everything:** `sh scripts/self-hosted.sh install destroy` deletes the whole database.

[Data lifecycle](data-lifecycle.md) has the details and the commands.
