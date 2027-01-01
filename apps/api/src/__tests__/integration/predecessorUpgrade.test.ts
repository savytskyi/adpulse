/** Upgrades the schema of both supported predecessors with a few rows, without Docker. scripts/test-release.sh does it with the demo. */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';

const api = path.resolve(__dirname, '../../..');
const migrationsDir = path.join(api, 'prisma/migrations');
/** The last migration of the public main branch, from ad813a1 to e34f90a. */
const PUBLIC_MAIN = '20261231090000_interrupted_report_runs';
const OLDER = '20261228090000_configuration_mutation_safety';
/** Kept since 20261230090000, which is released. schema.prisma means ON UPDATE CASCADE here. Nothing changes this id. */
const KNOWN_DIFFERENCE = `-- DropForeignKey
ALTER TABLE "PaymentCoverageWindow" DROP CONSTRAINT "PaymentCoverageWindow_paymentIntegrationId_fkey";

-- AddForeignKey
ALTER TABLE "PaymentCoverageWindow" ADD CONSTRAINT "PaymentCoverageWindow_paymentIntegrationId_fkey" FOREIGN KEY ("paymentIntegrationId") REFERENCES "PaymentIntegration"("id") ON DELETE CASCADE ON UPDATE CASCADE;`;

const describeSchema = `
  SELECT format('column %s.%s %s %s %s', table_name, column_name, udt_name, is_nullable, column_default) AS line FROM information_schema.columns WHERE table_schema = 'public'
  UNION ALL SELECT format('index %s', indexdef) FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT format('constraint %s %s %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT format('trigger %s', pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT format('enum %s %s', enumtypid::regtype, string_agg(enumlabel, ',' ORDER BY enumsortorder)) FROM pg_enum GROUP BY enumtypid
  ORDER BY line`;
const seed = `
  INSERT INTO "User" (id, name, email, "updatedAt") VALUES ('u1', 'Ann', 'ann@example.test', now()), ('u2', 'Bo', 'Bo@example.test', now());
  INSERT INTO "Workspace" (id, name, "ownerUserId", "updatedAt") VALUES ('w1', 'One', 'u1', now()), ('w2', 'Two', 'u2', now());
  INSERT INTO "SubscriptionPlan" (id, name, "priceCents", "interval", "updatedAt") VALUES ('p1', 'Monthly', 999, 'MONTH', now());
  INSERT INTO "Subscription" (id, "userId", "workspaceId", "planId", provider, status, "updatedAt") VALUES ('s1', 'u1', 'w1', 'p1', 'STRIPE', 'ACTIVE', now()), ('s2', 'u2', 'w2', 'p1', 'STRIPE', 'CANCELED', now());
  INSERT INTO "PaymentIntegration" (id, "userId", "workspaceId", provider, "updatedAt") VALUES ('i1', 'u1', 'w1', 'STRIPE', now());
  INSERT INTO "NotificationChannel" (id, "userId", "workspaceId", type, status, address, "updatedAt") VALUES ('n1', 'u1', 'w1', 'SLACK', 'CONNECTED', 'C1', now());`;
const SEEDED = ['User', 'Workspace', 'SubscriptionPlan', 'Subscription', 'PaymentIntegration', 'NotificationChannel'];

const lines = async (db: Client, sql: string) => (await db.query<{ line: string }>(sql)).rows.map(({ line }) => line);

it.each([['public main', PUBLIC_MAIN], ['the release before it', OLDER]])('upgrades %s to the schema of a new installation and keeps its rows (CORE-06, CORE-09)', async (_name, last) => {
  const source = process.env.DATABASE_URL;
  if (!source) throw new Error('Missing disposable database provisioned by npm run test:integration');
  const name = `adpulse_predecessor_${randomUUID().replaceAll('-', '')}`;
  const addressOf = (database: string) => Object.assign(new URL(source), { pathname: `/${database}` }).toString();
  const url = addressOf(name);
  const admin = new Client({ connectionString: source });
  await admin.connect();
  try {
    for (const database of [name, `${name}_new`]) await admin.query(`CREATE DATABASE "${database}"`);
    // Not the database of the other tests: an edition may have prepared that one for its own rules.
    const [db, fresh] = [name, `${name}_new`].map((database) => new Client({ connectionString: addressOf(database) })) as [Client, Client];
    await Promise.all([db.connect(), fresh.connect()]);
    try {
      const folders = (await readdir(migrationsDir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
      const apply = async (names: string[], target = db) => { for (const folder of names) await target.query(await readFile(path.join(migrationsDir, folder, 'migration.sql'), 'utf8')); };
      expect(folders).toContain(last);
      await apply(folders.filter((folder) => folder <= last));
      await db.query(seed);

      // The columns that the predecessor has, so that new ones do not count as a change.
      const columns = new Map<string, string>();
      for (const table of SEEDED) columns.set(table, (await lines(db, `SELECT quote_ident(column_name) AS line FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' ORDER BY ordinal_position`)).join(', '));
      const rows = async () => Promise.all(SEEDED.map(async (table) => [table, await lines(db, `SELECT r::text AS line FROM (SELECT ${columns.get(table)} FROM "${table}") r ORDER BY line`)]));
      const before = await rows();
      await apply(folders.filter((folder) => folder > last));
      expect(await rows()).toEqual(before);
      await apply(folders, fresh);
      expect(await lines(db, describeSchema)).toEqual(await lines(fresh, describeSchema));
    } finally {
      await Promise.all([db.end(), fresh.end()]);
    }
    const difference = spawnSync(process.execPath, ['./node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script'], {
      cwd: api, encoding: 'utf8', env: { ...process.env, DATABASE_URL: url },
    });
    expect({ status: difference.status, sql: difference.stdout.trim() }).toEqual({ status: 0, sql: KNOWN_DIFFERENCE });
  } finally {
    for (const database of [name, `${name}_new`]) await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
}, 120_000);
