# Contributing

## Set up

Use Node 24 and the PostgreSQL 16 or newer server tools, on macOS or Linux.

```sh
(cd apps/api && npm ci && cp .env.example .env)
(cd apps/web && npm ci && cp .env.example .env)
```

1. Start PostgreSQL and create an empty database with `createdb adpulse`, using a local PostgreSQL role with permission to create databases. Set `DATABASE_URL` in `apps/api/.env` to the connection URL for that database. Set `JWT_SECRET`, `REFRESH_TOKEN_SECRET`, `AD_PULSE_TOKEN_ENCRYPTION_KEY`, `AD_PULSE_INTERNAL_INGESTION_SECRET` and `IP_HASH_SALT` to separate values from `openssl rand -hex 32`.
2. Create the schema and an account. The last command prints the password.

   ```sh
   cd apps/api
   npm run db:migrate:prod
   npm run build:verify
   npm run account:local -- create owner@example.com "Workspace Owner"
   ```

3. Run `npm run dev` in `apps/api` and, in a second terminal, in `apps/web`. The web app opens on <http://localhost:5173> and uses the API on port 3000.

For demo data, use a database named `adpulse_demo`, set `ADPULSE_SYNTHETIC_DEMO=true`, and run `npm run demo:seed` instead of creating an account. The API does not start the provider syncs and the report scheduler in this mode.

Use `npm run db:migrate` to write a new migration. Everything in a `VITE_*` variable ends up in the browser bundle, so never put a secret there.

## Before you open a pull request

Run the [checks](docs/verification.md#check-a-change). In your description, cover:

- what changes for the user
- any migration, and how to go back
- any change to the data that is stored or sent to another service

Rules that reviewers will hold you to:

- Released migrations are never edited. Add a new one.
- Workspace data needs a test for the allowed workspace and one for a denied workspace.
- Tests, screenshots and examples use synthetic data only.
- Credentials never go in code, fixtures or logs. If a test needs a key, generate it in the test.
- A new dependency needs a license that is compatible with AGPL-3.0-only. `scripts/check-licenses.mjs` checks this.

Report vulnerabilities [privately](SECURITY.md).

## Contribution licensing

AdPulse Community is licensed under [AGPL-3.0-only](LICENSE) and stays that way. You keep the ownership of your contribution. In addition, you license your own original contribution under Apache-2.0. This lets MOVA.IO d.o.o. and everybody else reuse it, also in commercial and proprietary products. The full text is in the [MOVA.IO Contribution Terms v1.0](CONTRIBUTION_TERMS.md).

- Before a merge, everybody who wrote a part of the pull request [accepts the terms](CONTRIBUTION_TERMS.md#accept-the-terms) in a comment that names the final commit SHA. Later changes need a new acceptance.
- A ticked checkbox or a `Signed-off-by` line (DCO) is not enough.
- Name all third-party material with its source, license and required notices. It is evaluated separately.

There is no other agreement to sign, and no copyright is transferred.
