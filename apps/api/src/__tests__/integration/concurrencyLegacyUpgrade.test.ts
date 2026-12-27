import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { runReleaseMaintenance } from '../../scripts/releaseMaintenance';

const migrationsDir = path.resolve(__dirname, '../../../prisma/migrations');

describe('legacy attribution release upgrade on PostgreSQL', () => {
  it('serializes replica startup, retains committed credits after a failure, and resumes the remainder', async () => {
    const source = process.env.DATABASE_URL;
    if (!source) throw new Error('Missing disposable database provisioned by npm run test:integration');
    const testDatabaseName = `adpulse_upgrade_test_${randomUUID().replaceAll('-', '')}`;
    const databaseUrl = new URL(source);
    databaseUrl.pathname = `/${testDatabaseName}`;
    const admin = new Client({ connectionString: source });
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE "${testDatabaseName}"`);
      const db = new Client({ connectionString: databaseUrl.toString() });
      await db.connect();
      try {
        const folders = (await readdir(migrationsDir, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
        const apply = async (names: string[]) => {
          for (const name of names) await db.query(await readFile(path.join(migrationsDir, name, 'migration.sql'), 'utf8'));
        };
        const firstWorkspaceMigration = '20260521120000_workspaces';
        await apply(folders.filter((name) => name < firstWorkspaceMigration));
        await db.query(`
          INSERT INTO "User" (id, name, "updatedAt") VALUES ('legacy-owner', 'Legacy Owner', now());
          INSERT INTO "AdPulseIdentityProfile" (id, "userId", "updatedAt") VALUES ('legacy-profile', 'legacy-owner', now());
          INSERT INTO "AdPulseAttributionTouch" (id, "profileId", "userId", "sourceApp", "sourceType", fingerprint, "occurredAt", source, medium, "updatedAt")
            VALUES ('legacy-touch', 'legacy-profile', 'legacy-owner', 'web', 'landing', 'legacy-fingerprint', '2026-04-04', 'google', 'cpc', now());
          INSERT INTO "AdPulsePurchase" (id, "profileId", "userId", provider, "purchaseKind", "externalId", amount, currency, "occurredAt", "updatedAt")
            VALUES ('legacy-first', 'legacy-profile', 'legacy-owner', 'fixture', 'one_time', 'first', 10, 'USD', '2026-04-07', now()),
                   ('legacy-second', 'legacy-profile', 'legacy-owner', 'fixture', 'one_time', 'second', 20, 'USD', '2026-04-06', now());
        `);
        const entered = Promise.withResolvers<void>();
        const continueMigration = Promise.withResolvers<void>();
        const migrate = jest.fn(async () => {
          await apply(folders.filter((name) => name >= firstWorkspaceMigration));
          await db.query(`ALTER TABLE "AdPulsePurchase" ADD CONSTRAINT "test_pause_backfill"
            CHECK (id <> 'legacy-second' OR "attributionCreditsBackfilledAt" IS NULL)`);
          entered.resolve();
          await continueMigration.promise;
        });
        const options = { databaseUrl: databaseUrl.toString(), releaseKey: 'fixture-install', migrate };

        const first = runReleaseMaintenance(options);
        await Promise.race([entered.promise, first]);
        const second = runReleaseMaintenance(options);
        continueMigration.resolve();
        const results = await Promise.allSettled([first, second]);
        expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
        expect(migrate).toHaveBeenCalledTimes(1);

        const pending = await db.query('SELECT "completedAt", "remainingPurchases" FROM "ReleaseMaintenance"');
        expect(pending.rows).toEqual([{ completedAt: null, remainingPurchases: 1 }]);
        const before = await db.query(`SELECT "attributionCreditsBackfilledAt" FROM "AdPulsePurchase" WHERE id = 'legacy-first'`);
        expect(before.rows[0].attributionCreditsBackfilledAt).toBeInstanceOf(Date);
        await db.query('ALTER TABLE "AdPulsePurchase" DROP CONSTRAINT "test_pause_backfill"');

        await expect(runReleaseMaintenance(options)).resolves.toEqual({ alreadyCompleted: false, remainingPurchases: 0 });
        await expect(runReleaseMaintenance(options)).resolves.toEqual({ alreadyCompleted: true, remainingPurchases: 0 });
        expect(migrate).toHaveBeenCalledTimes(1);

        const purchases = await db.query(`SELECT p.id, p."attributionCreditsBackfilledAt", p."workspaceId",
          p."attributedTouchId", w."ownerUserId",
          (SELECT count(*)::int FROM "AdPulsePurchaseAttributionCredit" c WHERE c."purchaseId" = p.id AND c."workspaceId" = p."workspaceId") AS credits
          FROM "AdPulsePurchase" p JOIN "Workspace" w ON w.id = p."workspaceId" ORDER BY p.id`);
        expect(purchases.rows).toHaveLength(2);
        expect(purchases.rows[0].attributionCreditsBackfilledAt).toEqual(before.rows[0].attributionCreditsBackfilledAt);
        for (const purchase of purchases.rows) {
          expect(purchase).toMatchObject({ ownerUserId: 'legacy-owner', attributedTouchId: 'legacy-touch' });
          expect(purchase.credits).toBeGreaterThan(0);
        }
      } finally {
        await db.end();
      }
    } finally {
      try {
        await admin.query(`DROP DATABASE IF EXISTS "${testDatabaseName}"`);
      } finally {
        await admin.end();
      }
    }
  // It replays every migration, which takes longer than half a minute on a busy machine.
  }, 120_000);
});
