import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import prisma from '../../lib/database';
import { AdAccountsService } from '../../modules/adPulse/adAccounts/adAccountsService';
import { adDailySyncService } from '../../modules/adPulse/adAccounts/adDailySyncService';
import { authorizePlatform, listAuthorizedAccounts } from '../../modules/adPulse/adAccounts/platformAuthorization';
import { getAdsProvider } from '../../modules/adPulse/providers';

// Somebody outside the workspace signs in and then chooses. Meta is replaced, the database is real.

jest.setTimeout(60_000);
const scope = { userId: 'provisional-owner', workspaceId: 'provisional-ws' };
const redirectUri = 'https://app.example.com/callback';
const service = new AdAccountsService({} as never);
const allow = async () => undefined;
let listed: string[];

beforeEach(async () => {
  listed = ['1', '2', '3'];
  const meta = getAdsProvider('meta');
  jest.spyOn(meta, 'connect').mockResolvedValue({ accessToken: 'secret-token', refreshToken: null, expiresAt: new Date(Date.now() + 86_400_000), externalUserId: 'person', metadata: {}, mode: 'live' });
  jest.spyOn(meta, 'listAdAccounts').mockImplementation(async () => listed.map((id) => ({ accountId: id, accountName: `Account ${id}`, currency: 'EUR', timezone: 'UTC' })));
  jest.spyOn(adDailySyncService, 'syncRecentForConnection').mockResolvedValue({ processedAccountIds: [], rowsUpserted: 0, rowsSkipped: 0 } as never);
  await prisma.user.create({ data: { id: scope.userId, name: 'Owner' } });
  await prisma.workspace.create({ data: { id: scope.workspaceId, name: 'Provisional', ownerUserId: scope.userId, complimentaryAccessUntil: new Date('2099-01-01') } });
});
afterEach(() => jest.restoreAllMocks());

const signIn = () => authorizePlatform(scope, 'meta', 'code', redirectUri);
const accounts = async () => (await prisma.adAccount.findMany({ orderBy: { externalAccountId: 'asc' } })).map(({ externalAccountId, isSelected, status }) => [externalAccountId, isSelected, status]);

it('keeps a sign-in out of the workspace until accounts are chosen', async () => {
  const authorization = await signIn();
  expect(authorization).not.toContain('secret-token');
  expect(listAuthorizedAccounts(authorization)).toEqual(['1', '2', '3'].map((id) => ({ id, name: `Account ${id}` })));
  expect(await prisma.platformConnection.count()).toBe(0);
  expect(await accounts()).toEqual([]);

  await expect(service.connectAuthorizedPlatform(scope, 'meta', authorization, ['4'], allow)).rejects.toThrow('Choose from the listed accounts');
  await expect(service.connectAuthorizedPlatform(scope, 'meta', authorization, [], allow)).rejects.toThrow('Choose from the listed accounts');
  await expect(service.connectAuthorizedPlatform(scope, 'meta', authorization, ['1'], () => Promise.reject(new Error('withdrawn')))).rejects.toThrow('withdrawn');
  expect(await prisma.platformConnection.count()).toBe(0);
  expect(await accounts()).toEqual([]);
});

it('limits every later listing and selection to the chosen accounts', async () => {
  await service.connectAuthorizedPlatform(scope, 'meta', await signIn(), ['2'], allow);
  expect(await accounts()).toEqual([['2', true, 'ACTIVE']]);
  listed = ['1', '2', '3', '4'];
  await service.syncPlatformAccounts(scope, 'meta');
  expect(await accounts()).toEqual([['2', true, 'ACTIVE']]);
  await expect(service.selectAccounts(scope, 'meta', ['1'])).rejects.toThrow();
  expect(await accounts()).toEqual([['2', true, 'ACTIVE']]);
});

it('connects once when two choices arrive together, and never replaces a working connection', async () => {
  const [first, second] = [await signIn(), await signIn()];
  const results = await Promise.allSettled([
    service.connectAuthorizedPlatform(scope, 'meta', first, ['1'], allow), service.connectAuthorizedPlatform(scope, 'meta', second, ['3'], allow),
  ]);
  expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(await accounts()).toHaveLength(1);
});

it('repairs the sign-ins that earlier versions stored before the choice', async () => {
  const folder = path.resolve(__dirname, '../../../prisma/migrations');
  const repair = '20270111090000_provisional_client_connections';
  const database = new URL(process.env.DATABASE_URL!);
  const admin = new Client({ connectionString: process.env.DATABASE_URL });
  const name = `adpulse_upgrade_test_${randomUUID().replaceAll('-', '')}`;
  database.pathname = `/${name}`;
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const db = new Client({ connectionString: database.toString() });
  try {
    await db.connect();
    const apply = async (names: string[]) => { for (const each of names) await db.query(await readFile(path.join(folder, each, 'migration.sql'), 'utf8')); };
    const all = (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    await apply(all.filter((each) => each < repair));
    await db.query(`INSERT INTO "User" (id, name, "updatedAt") VALUES ('u', 'Owner', now())`);
    for (const [ws, step, limited] of [['done', 'COMPLETED', true], ['open', 'CHOOSING_ACCOUNTS', true], ['own', null, false]] as const) {
      await db.query(`INSERT INTO "Workspace" (id, name, "ownerUserId", "updatedAt") VALUES ('${ws}', '${ws}', 'u', now())`);
      await db.query(`INSERT INTO "PlatformConnection" (id, "userId", "workspaceId", platform, status, "encryptedAccessToken", "importsSelectedOnly", "updatedAt") VALUES ('${ws}', 'u', '${ws}', 'META', 'CONNECTED', 'token', ${limited}, now())`);
      await db.query(`INSERT INTO "AdAccount" (id, "userId", "workspaceId", "platformConnectionId", "externalAccountId", name, "isSelected", status, "updatedAt")
        VALUES ('${ws}-1', 'u', '${ws}', '${ws}', '1', 'One', ${ws !== 'open'}, 'ACTIVE', now()), ('${ws}-2', 'u', '${ws}', '${ws}', '2', 'Two', false, 'ACTIVE', now())`);
      const metadata = limited ? { importsSelectedOnly: ['instagram'] } : {};
      await db.query(`INSERT INTO "SocialAudienceAuthConnection" (id, "userId", "workspaceId", provider, status, "encryptedAccessToken", metadata, "updatedAt") VALUES ('${ws}', 'u', '${ws}', 'meta', 'CONNECTED', 'token', $1, now())`, [metadata]);
      await db.query(`INSERT INTO "SocialAudienceConnection" (id, "userId", "workspaceId", "authConnectionId", provider, "externalAccountId", "externalAccountName", "encryptedAccessToken", "isSelected", status, "updatedAt")
        VALUES ('${ws}-1', 'u', '${ws}', '${ws}', 'INSTAGRAM', '1', 'One', 'token', ${ws !== 'open'}, 'CONNECTED', now()), ('${ws}-2', 'u', '${ws}', '${ws}', 'INSTAGRAM', '2', 'Two', 'token', false, 'CONNECTED', now())`);
      if (!step) continue;
      await db.query(`INSERT INTO "ConnectionInvitation" (id, "workspaceId", "issuedByUserId", "requesterName", "recipientEmail", "tokenHash", "expiresAt", "updatedAt") VALUES ('${ws}', '${ws}', 'u', 'Agency', 'client@example.com', '${ws}', now() + interval '1 day', now())`);
      await db.query(`INSERT INTO "ConnectionInvitationStep" (id, "invitationId", connector, status, "updatedAt") VALUES ('${ws}-m', '${ws}', 'meta', '${step}', now()), ('${ws}-i', '${ws}', 'instagram', '${step}', now())`);
    }
    await apply(all.filter((each) => each >= repair));
    const rows = async (sql: string) => (await db.query({ text: sql, rowMode: 'array' })).rows;
    expect(await rows(`SELECT id, status::text, "encryptedAccessToken", "importedAccountIds" FROM "PlatformConnection" ORDER BY id`)).toEqual([
      ['done', 'CONNECTED', 'token', ['1']], ['open', 'DISCONNECTED', null, []], ['own', 'CONNECTED', 'token', []]]);
    expect(await rows(`SELECT id, "isSelected", status::text FROM "AdAccount" ORDER BY id`)).toEqual([
      ['done-1', true, 'ACTIVE'], ['done-2', false, 'DISABLED'], ['open-1', false, 'DISABLED'], ['open-2', false, 'DISABLED'], ['own-1', true, 'ACTIVE'], ['own-2', false, 'ACTIVE']]);
    expect(await rows(`SELECT id, status::text, "encryptedAccessToken", metadata FROM "SocialAudienceAuthConnection" ORDER BY id`)).toEqual([
      ['done', 'CONNECTED', 'token', { importsSelectedOnly: { instagram: ['1'] } }], ['open', 'DISCONNECTED', null, null], ['own', 'CONNECTED', 'token', {}]]);
    expect(await rows(`SELECT id, status::text, "encryptedAccessToken" FROM "SocialAudienceConnection" ORDER BY id`)).toEqual([
      ['done-1', 'CONNECTED', 'token'], ['done-2', 'DISCONNECTED', null], ['open-1', 'DISCONNECTED', null], ['open-2', 'DISCONNECTED', null], ['own-1', 'CONNECTED', 'token'], ['own-2', 'CONNECTED', 'token']]);
    expect(await rows(`SELECT id, status::text FROM "ConnectionInvitationStep" ORDER BY id`)).toEqual([['done-i', 'COMPLETED'], ['done-m', 'COMPLETED'], ['open-i', 'PENDING'], ['open-m', 'PENDING']]);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
