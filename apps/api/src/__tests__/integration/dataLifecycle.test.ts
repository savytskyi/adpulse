import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import express from 'express';
import request from 'supertest';
import prisma from '../../lib/database';
import { providerAxios } from '../../lib/providerRequests';
import { ConflictError, errorHandler } from '../../middleware/errorHandler';
import { eraseWorkspaceCredentials, credentialColumns, listCredentialLeftovers } from '../../modules/adPulse/workspaceDeletion/credentialErasure';
import {
  exportDeletionLedger, planLedgerReplay, requestDeletion, scheduleDisconnectPurge, type LedgerEntry,
} from '../../modules/adPulse/lifecycle/deletionLedger';
import { findProviderPolicy } from '../../modules/adPulse/lifecycle/retentionPolicies';
import { replayDeletion } from '../../modules/adPulse/workspaceDeletion/workspaceDeletion';
import { TelegramTrackingSettings } from '../../modules/adPulse/telegram/telegramTrackingSettings';
import { processExpiredProviderData } from '../../modules/adPulse/lifecycle/dataPurge';
import { LifecycleWorker, lifecycleWorker } from '../../modules/adPulse/scheduling/lifecycleWorker';
import { disconnectPlatform } from '../../modules/adPulse/adAccounts/adPulseIntegrationLifecycle';
import { youtubeAudienceService } from '../../modules/adPulse/socialAudience/youtubeService';
import { tokenEncryptionService } from '../../lib/tokenEncryption';
import { parseLifecycleArgs, runLifecycleCommand } from '../../scripts/dataLifecycle';
import settingsRoutes from '../../routes/settings';
import workspaceRoutes from '../../routes/workspaces';
import { communityExtension, installServerExtension } from '../../serverExtension';
import { issueAccessToken } from './sessionFixture';

/** Users and workspaces whose deletion the policy of a commercial edition refuses, because a subscription still charges. */
const stillCharged = new Set<string>();
/** The payment provider does not answer, so nobody knows whether it still charges. */
let isProviderDown = false;
const policyCalls: string[] = [];
process.env.ADPULSE_DEPLOYMENT = 'hosted';
installServerExtension({
  entitlements: {
    ...communityExtension.entitlements,
    prepareDeletion: async () => {
      policyCalls.push('prepare');
      if (isProviderDown) throw new ConflictError('The provider did not answer');
    },
    assertDeletable: async (db, target) => {
      policyCalls.push(db === prisma ? 'check' : 'check in the transaction');
      if (stillCharged.has('userId' in target ? target.userId : target.workspaceId)) throw new ConflictError('Cancel the subscription first');
    },
  },
});

const app = express();
app.use(express.json());
app.use('/api/settings', settingsRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use(errorHandler);

const day = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * day);
const secret = (value: string) => tokenEncryptionService.encrypt(value)!;
const password = 'correct horse battery';
const signal = new AbortController().signal;
const run = (now = new Date()) => new LifecycleWorker().runDue(signal, now);

async function replay(ledger: LedgerEntry[]) {
  for (const entry of await planLedgerReplay(ledger)) await replayDeletion(entry);
}

async function createOwner(id: string, workspaces: string[] = [id]) {
  const user = await prisma.user.create({
    data: { id: `owner-${id}`, name: `Owner ${id}`, email: `${id}@example.com`, passwordHash: await bcrypt.hash(password, 4) },
  });
  for (const workspaceId of workspaces) {
    await prisma.workspace.create({
      data: { id: workspaceId, name: `Workspace ${workspaceId}`, ownerUserId: user.id, members: { create: { userId: user.id, role: 'OWNER' } }, reportConfigs: { create: { userId: user.id, isEnabled: true } } },
    });
  }
  return user;
}

/** Every kind of credential that a workspace can hold, plus some history. */
async function connectEverything(workspaceId: string, userId: string, marker = workspaceId) {
  const own = { userId, workspaceId };
  const project = { projectId: userId, workspaceId };
  const tokens = { encryptedAccessToken: secret(`access-${marker}`), encryptedRefreshToken: secret(`refresh-${marker}`), tokenExpiresAt: new Date(), status: 'CONNECTED' as const };
  for (const platform of ['META', 'GOOGLE', 'LINKEDIN'] as const) {
    const connection = await prisma.platformConnection.create({
      data: { ...own, ...tokens, platform, externalUserId: platform === 'META' ? `fb-${marker}` : null, metadata: { pendingState: 'x' } },
    });
    await prisma.adAccount.create({
      data: { ...own, platformConnectionId: connection.id, externalAccountId: `${platform}-${marker}`, name: platform, isSelected: true, dailyCoverage: { create: { date: daysAgo(3), campaign: 'COMPLETE', performance: 'COMPLETE', conversion: 'COMPLETE', attemptedAt: new Date() } } },
    });
    await prisma.adPulseDailyAdMetric.create({
      data: { ...own, platform, adAccountId: `${platform}-${marker}`, externalAccountId: `${platform}-${marker}`, entityType: 'CAMPAIGN', entityId: 'c1', date: daysAgo(3), spend: 5 },
    });
  }
  const audienceAuth = await prisma.socialAudienceAuthConnection.create({ data: { ...own, ...tokens, provider: 'youtube' } });
  await prisma.socialAudienceConnection.create({
    data: {
      ...own, ...tokens, authConnectionId: audienceAuth.id, provider: 'YOUTUBE', externalAccountId: `channel-${marker}`, externalAccountName: 'Channel', isSelected: true,
      dailyMetrics: { create: { ...own, provider: 'YOUTUBE', externalAccountId: `channel-${marker}`, date: daysAgo(2), views: 7 } },
    },
  });
  const organic = await prisma.organicSocialAuthConnection.create({ data: { ...own, ...tokens, provider: 'x', metadata: { encryptedCodeVerifier: 'x' } } });
  await prisma.organicSocialConnection.create({ data: { ...own, ...tokens, authConnectionId: organic.id, provider: 'x', externalAccountId: `x-${marker}`, externalAccountName: 'X' } });
  await prisma.messagingConnection.create({ data: { ...own, provider: 'telegram', status: 'connected', encryptedAccessToken: secret('messaging'), webhookVerifyTokenHash: 'hash' } });
  await prisma.attributionProviderAccount.create({ data: { ...own, provider: 'APPSFLYER', status: 'CONNECTED', encryptedApiToken: secret('appsflyer'), encryptedWebhookSecret: secret('hook') } });
  await prisma.telegramIntegration.create({ data: { ...own, mode: 'SHARED_BOT', botUsername: 'bot', webhookKey: `key-${marker}`, encryptedBotToken: secret('bot'), metadata: { encryptedForwardingSecret: 'x' } } });
  await prisma.telegramCustomerBotSender.create({ data: { ...own, encryptedBotToken: secret('sender'), botUsername: 'bot', targetChatId: marker, targetChatTitle: 'Chat', targetChatType: 'CHANNEL', connectedAt: new Date() } });
  await prisma.audienceWebhookSecret.create({ data: { ...project, publicProjectId: `public-${marker}`, encryptedSecret: secret('audience'), secretHash: `hash-${marker}`, secretPreview: '1234' } });
  await prisma.notificationChannel.create({ data: { ...own, type: 'TELEGRAM', address: '42', verificationToken: `verify-${marker}` } });
  await prisma.workspaceInvitation.create({ data: { workspaceId, email: 'guest@example.com', tokenHash: `invite-${marker}`, role: 'GUEST', invitedByUserId: userId, expiresAt: new Date(Date.now() + day) } });
  await prisma.trackingProfile.create({ data: { ...project, name: 'Default', providers: { create: { ...project, provider: 'META_PIXEL', name: 'Pixel', config: { accessToken: 'plain-text-token' } } } } });
}

const saveResult = (workspaceId: string) => prisma.derivedResult.create({
  data: { workspaceId, kind: 'customer_cohorts', variant: 'last_click', revision: '1', result: {}, computedAt: new Date() },
});

async function connectShop(workspaceId: string, userId: string, customer = 'ada') {
  const own = { userId, workspaceId };
  const integration = await prisma.paymentIntegration.create({
    data: { ...own, provider: 'SHOPIFY', status: 'CONNECTED', externalAccountId: 'shop.myshopify.com', encryptedApiKey: secret('shop'), encryptedRefreshToken: secret('shop-refresh'), encryptedWebhookSecret: secret('app') },
  });
  const person = await prisma.person.create({ data: { projectId: userId, workspaceId, displayName: customer, email: `${customer}@shop.test`, normalizedEmail: `${customer}@shop.test`, ltvAmount: 20, ltvCurrency: 'EUR', purchaseCount: 1, firstSeenAt: new Date(), lastSeenAt: new Date() } });
  await prisma.personIdentity.create({ data: { personId: person.id, projectId: userId, workspaceId, provider: 'shopify', providerUserId: `c-${customer}`, externalId: `o-${customer}`, email: `${customer}@shop.test`, normalizedEmail: `${customer}@shop.test`, displayName: customer, identityConfidence: 'strong', firstSeenAt: new Date(), lastSeenAt: new Date() } });
  await prisma.paymentRecord.create({ data: { ...own, personId: person.id, paymentIntegrationId: integration.id, provider: 'shopify', paymentKind: 'one_time', externalPaymentId: `o-${customer}`, amount: 20, currency: 'EUR', occurredAt: daysAgo(3), customerEmail: `${customer}@shop.test`, customerName: customer, externalCustomerId: `c-${customer}` } });
  const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId, externalIdentities: { create: { workspaceId, type: 'shopify_customer_id', value: `c-${customer}`, firstSeenAt: new Date(), lastSeenAt: new Date() } } } });
  await prisma.adPulsePurchase.create({ data: { workspaceId, profileId: profile.id, personId: person.id, provider: 'shopify', purchaseKind: 'one_time', externalId: `o-${customer}`, amount: 20, currency: 'EUR', occurredAt: daysAgo(3), email: `${customer}@shop.test` } });
  return { integration, person };
}

/** Reads the columns from the inventory itself, so a column that the erasure misses fails here. */
async function countSecrets(workspaceId: string) {
  let rows = 0;
  for (const [table, columns] of Object.entries(credentialColumns)) {
    const [found] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT COUNT(*)::int AS n FROM "${table}" WHERE "workspaceId" = $1 AND (${columns.map((column) => `"${column}" IS NOT NULL`).join(' OR ')})`, workspaceId);
    rows += found!.n;
  }
  return rows;
}

const auth = async (user: Parameters<typeof issueAccessToken>[0], workspace?: string) => ({
  Authorization: `Bearer ${await issueAccessToken(user)}`, ...(workspace ? { 'x-ad-pulse-workspace-id': workspace } : {}),
});

let post: jest.SpyInstance;
let remove: jest.SpyInstance;
const revokedTokens = () => post.mock.calls.filter(([url]) => /revoke/.test(url)).map(([, body]) => new URLSearchParams(body).get('token'));

beforeEach(() => {
  process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID = '111-ads.apps.googleusercontent.com';
  process.env.AD_PULSE_YOUTUBE_CLIENT_ID = '222-youtube.apps.googleusercontent.com';
  process.env.AD_PULSE_X_ORGANIC_CLIENT_ID = 'x-client';
  process.env.AD_PULSE_META_APP_ID = 'meta-app';
  post = jest.spyOn(providerAxios, 'post').mockResolvedValue({ data: { ok: true } } as never);
  remove = jest.spyOn(providerAxios, 'delete').mockResolvedValue({ data: { success: true } } as never);
  // The controllers start the shared worker. The tests run their own, so that they know when it is finished.
  jest.spyOn(lifecycleWorker, 'poll').mockResolvedValue();
});
afterEach(() => { jest.restoreAllMocks(); delete process.env.ADPULSE_PROVIDER_RETENTION; });

describe('deleting a workspace', () => {
  it('ends access, erases every credential, revokes them, and then removes the rows of that workspace only', async () => {
    const owner = await createOwner('a', ['one', 'two']);
    await connectEverything('one', owner.id);
    await connectEverything('two', owner.id);
    await prisma.reportBrand.create({ data: { ownerUserId: owner.id, name: 'Example agency', color: '#123456', contactEmail: 'a@example.com' } });
    const colleague = await createOwner('b', ['other']);
    await prisma.workspaceGrant.createMany({ data: ['one', 'two'].map((workspaceId) => ({ ownerUserId: owner.id, userId: colleague.id, workspaceId, role: 'ANY' })) });
    await prisma.transaction.create({ data: { id: 'charge', userId: owner.id, workspaceId: 'one', amountCents: 900, status: 'SUCCEEDED', provider: 'STRIPE' } });
    const portalOf = async (workspaceId: string) => {
      await prisma.clientPortal.create({ data: { workspaceId, isEnabled: true, settings: {} } });
      await prisma.clientPortalNote.create({ data: { workspaceId, title: 'Note', body: 'Text', internalComment: '' } });
      await prisma.clientPortalDomain.create({ data: { workspaceId, hostname: `${workspaceId}.example.com`, verificationValue: workspaceId, verifiedAt: new Date() } });
      await prisma.clientPortalSession.create({
        data: { workspaceId, userId: colleague.id, hostname: `${workspaceId}.example.com`, tokenVersion: 0, tokenHash: `portal-${workspaceId}`, expiresAt: new Date(Date.now() + day) },
      });
    };
    await portalOf('one');
    await portalOf('two');
    expect(await countSecrets('one')).toBeGreaterThanOrEqual(12);

    const url = '/api/workspaces/current';
    await request(app).delete(url).set(await auth(owner, 'one')).send({ name: 'Workspace two', password }).expect(400);
    await request(app).delete(url).set(await auth(owner, 'one')).send({ name: 'Workspace one', password: 'wrong' }).expect(400);
    expect(await countSecrets('one')).toBeGreaterThanOrEqual(12);
    const response = await request(app).delete(url).set(await auth(owner, 'one')).send({ name: 'Workspace one', password }).expect(200);

    // Before any background job ran:
    expect(await countSecrets('one')).toBe(0);
    expect(await prisma.trackingProviderConfig.count({ where: { workspaceId: 'one' } })).toBe(0);
    expect(await prisma.workspaceGrant.findMany({ select: { workspaceId: true } })).toEqual([{ workspaceId: 'two' }]);
    for (const rows of [
      await prisma.clientPortal.findMany({ select: { workspaceId: true } }), await prisma.clientPortalDomain.findMany({ select: { workspaceId: true } }),
      await prisma.clientPortalSession.findMany({ select: { workspaceId: true } }),
    ]) expect(rows).toEqual([{ workspaceId: 'two' }]);
    await request(app).get('/api/workspaces/current/data').set(await auth(owner, 'one')).expect(403);
    const outcomes = Object.fromEntries(response.body.revocations.map((row: { provider: string; outcome: string }) => [row.provider, row.outcome]));
    // The second workspace of the same person uses the same Google project, so that authorization must stay.
    expect(outcomes).toEqual({ meta: 'revoked', google: 'shared_grant', linkedin: 'manual', youtube: 'shared_grant', x: 'revoked' });
    expect(revokedTokens()).toEqual(['refresh-one']);
    expect(remove.mock.calls[0][0]).toMatch(/\/fb-one\/permissions$/);
    expect(JSON.stringify(response.body)).not.toMatch(/refresh-|access-/);

    expect(await run()).toMatchObject({ completed: 1, failed: 0 });
    expect(await prisma.workspace.findUnique({ where: { id: 'one' } })).toBeNull();
    expect(await prisma.adPulseDailyAdMetric.count({ where: { workspaceId: 'one' } })).toBe(0);
    expect(await prisma.transaction.findUnique({ where: { id: 'charge' } })).toMatchObject({ workspaceId: null, amountCents: 900 });
    expect(await prisma.adPulseDailyAdMetric.count({ where: { workspaceId: 'two' } })).toBe(3);
    expect(await countSecrets('two')).toBeGreaterThanOrEqual(12);
    expect(await prisma.adPulseDeletionRecord.findMany({ select: { kind: true, subjectId: true, completedAt: true } }))
      .toEqual([{ kind: 'WORKSPACE', subjectId: 'one', completedAt: expect.any(Date) }]);
  });

  it('keeps the local result when a provider is down, and stops while a subscription still charges', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    post.mockRejectedValue(new Error('provider is down'));
    remove.mockRejectedValue(new Error('provider is down'));
    stillCharged.add('a');
    const headers = await auth(owner, 'a');
    const send = () => request(app).delete('/api/workspaces/current').set(headers).send({ name: 'Workspace a', password });

    const refused = await send().expect(409);
    expect(refused.body.error).toBe('Cancel the subscription first');
    expect(await countSecrets('a')).toBeGreaterThanOrEqual(12);

    stillCharged.clear();
    isProviderDown = true;
    expect((await send().expect(409)).body.error).toBe('The provider did not answer');
    await request(app).delete('/api/settings/account').set(headers).send({ password }).expect(409);
    expect(await countSecrets('a')).toBeGreaterThanOrEqual(12);
    isProviderDown = false;
    policyCalls.length = 0;
    const response = await send().expect(200);
    expect(policyCalls).toEqual(['prepare', 'check', 'check in the transaction']);
    expect(await countSecrets('a')).toBe(0);
    expect(response.body.revocations).toEqual(expect.arrayContaining([expect.objectContaining({ provider: 'google', outcome: 'failed', manualRevocation: expect.any(String) })]));
  });

  it('refuses a guest', async () => {
    const owner = await createOwner('a');
    const guest = await createOwner('guest');
    await prisma.workspaceMember.create({ data: { workspaceId: 'a', userId: guest.id, role: 'GUEST' } });
    await request(app).delete('/api/workspaces/current').set(await auth(guest, 'a')).send({ name: 'Workspace a', password }).expect(403);
    await request(app).get('/api/workspaces/current/data').set(await auth(guest, 'a')).expect(403);
    expect(await prisma.workspace.count({ where: { id: 'a', ownerUserId: owner.id, deletionRequestedAt: null } })).toBe(1);
  });
});

describe('deleting an account', () => {
  it('ends the sessions, removes the person and all owned workspaces, and leaves the workspaces of others', async () => {
    const owner = await createOwner('a', ['one', 'two']);
    const other = await createOwner('other');
    await connectEverything('one', owner.id);
    await connectEverything('other', other.id);
    await prisma.workspaceMember.create({ data: { workspaceId: 'other', userId: owner.id, role: 'GUEST' } });
    await prisma.refreshTokenSession.create({ data: { id: 'session', userId: owner.id, tokenHash: 'session', expiresAt: new Date(Date.now() + day) } });
    await prisma.supportRequest.create({ data: { userId: owner.id, title: 'Help', email: 'a@example.com', description: 'Text' } });
    const seen = { firstSeenAt: new Date(), openedAt: new Date(), lastSeenAt: new Date() };
    for (const workspaceId of ['one', 'other']) {
      await prisma.alertPolicy.create({ data: { workspaceId, rules: {}, recipientUserIds: [owner.id, other.id], escalationUserId: owner.id } });
      await prisma.incident.create({
        data: {
          ...seen, workspaceId, ruleKey: 'reconnect', entityKey: 'meta', category: 'OPERATIONAL', severity: 'critical', title: 'Reconnect', evidence: {}, assigneeUserId: owner.id,
          events: { create: { kind: 'acknowledged', actorUserId: owner.id } },
          notices: { create: [owner.id, other.id].map((recipientKey) => ({ episode: 1, kind: 'opened', channel: 'email', recipientKey })) },
        },
      });
    }
    await prisma.memberDigest.create({ data: { userId: owner.id, isEnabled: true, timezone: 'Europe/Kyiv', deliveryTime: '08:00' } });
    await prisma.reportBrand.create({ data: { ownerUserId: owner.id, name: 'Example agency', color: '#123456', contactEmail: 'a@example.com' } });
    await prisma.workspaceGrant.createMany({ data: [
      { ownerUserId: owner.id, userId: other.id, role: 'ANY' }, { ownerUserId: other.id, userId: owner.id, workspaceId: 'other', role: 'ANY' },
    ] });
    await prisma.workspaceGrantInvitation.createMany({ data: ['A@example.com', 'c@example.com'].map((email, index) => ({
      ownerUserId: index ? owner.id : other.id, email, role: 'ANY', workspaceIds: [], tokenHash: email, invitedByUserId: index ? owner.id : other.id, expiresAt: new Date(Date.now() + day),
    })) });
    await prisma.workspaceGrantEvent.create({ data: { ownerUserId: owner.id, actorUserId: owner.id, action: 'invited' } });
    await prisma.clientPortalSession.create({
      data: { workspaceId: 'other', userId: owner.id, hostname: 'other.example.com', tokenVersion: 0, tokenHash: 'portal', expiresAt: new Date(Date.now() + day) },
    });
    const connectionRequest = { requesterName: 'Example agency', expiresAt: new Date(Date.now() + day), steps: { create: { connector: 'meta' } } };
    await prisma.connectionInvitation.create({ data: { ...connectionRequest, workspaceId: 'one', issuedByUserId: owner.id, recipientEmail: 'client@example.com', tokenHash: 'sent' } });
    await prisma.connectionInvitation.create({ data: { ...connectionRequest, workspaceId: 'other', issuedByUserId: other.id, recipientEmail: 'a@example.com', tokenHash: 'received' } });
    await prisma.connectionInvitation.create({ data: { ...connectionRequest, workspaceId: 'other', issuedByUserId: other.id, recipientEmail: 'client@example.com', tokenHash: 'unrelated' } });
    await prisma.transaction.create({ data: { id: 'charge', userId: owner.id, workspaceId: 'one', amountCents: 900, status: 'SUCCEEDED', provider: 'STRIPE' } });
    const headers = await auth(owner);

    await request(app).delete('/api/settings/account').set(headers).send({ password }).expect(200);

    expect(await countSecrets('one')).toBe(0);
    await request(app).get('/api/workspaces').set(headers).expect(401);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(user).toMatchObject({ isDeleted: true, isActive: false, name: 'Deleted user', email: null, passwordHash: null });
    expect(await prisma.refreshTokenSession.count({ where: { userId: owner.id } })).toBe(0);
    expect(await prisma.supportRequest.count()).toBe(0);
    expect(await prisma.memberDigest.count()).toBe(0);
    expect(await prisma.reportBrand.count()).toBe(0);
    // An incident of another workspace stays and no longer names this person.
    expect(await prisma.incident.findFirstOrThrow({ where: { workspaceId: 'other' }, include: { events: true, notices: true } })).toMatchObject({
      assigneeUserId: null, events: [{ kind: 'acknowledged', actorUserId: null }], notices: [{ recipientKey: other.id }],
    });
    expect(await prisma.alertPolicy.findUniqueOrThrow({ where: { workspaceId: 'other' } })).toMatchObject({ recipientUserIds: [other.id], escalationUserId: null });
    expect(await prisma.clientPortalSession.count()).toBe(0);
    expect([await prisma.workspaceGrant.count(), await prisma.workspaceGrantInvitation.count(), await prisma.workspaceGrantEvent.count()]).toEqual([0, 0, 0]);
    expect(await prisma.connectionInvitation.findMany({ select: { tokenHash: true } })).toEqual([{ tokenHash: 'unrelated' }]);
    expect(await prisma.connectionInvitationStep.count()).toBe(1);
    expect(await prisma.workspaceMember.count({ where: { userId: owner.id } })).toBe(0);

    await run();
    expect((await prisma.workspace.findMany({ select: { id: true } })).map(({ id }) => id)).toEqual(['other']);
    expect(await countSecrets('other')).toBeGreaterThanOrEqual(12);
    expect(await prisma.incident.count()).toBe(1);
    expect(await prisma.transaction.count({ where: { id: 'charge', workspaceId: null } })).toBe(1);
    expect(await prisma.adPulseDeletionRecord.count({ where: { completedAt: null } })).toBe(0);
    // The address is free again.
    await prisma.user.create({ data: { name: 'New', email: 'a@example.com' } });
  });
});

describe('Telegram stored data', () => {
  it('distinguishes setup rows from collected data and does not recreate deleted setup', async () => {
    const owner = await createOwner('a');
    const scope = { workspaceId: 'a', userId: owner.id };
    const settings = new TelegramTrackingSettings();
    const headers = await auth(owner, 'a');
    const readStoredData = () => request(app).get('/api/workspaces/current/data').set(headers).expect(200);

    expect((await readStoredData()).body.providers).toEqual([]);
    await settings.getSettings(scope, { revealCustomerBotForwardingSecret: true });
    expect(await prisma.telegramIntegration.count({ where: scope })).toBe(0);

    const legacy = await prisma.telegramIntegration.create({
      data: { ...scope, mode: 'SHARED_BOT', botUsername: '', webhookKey: 'legacy-empty' },
    });
    expect((await readStoredData()).body.providers).toEqual([]);

    const now = new Date();
    await prisma.telegramInboundEvent.create({
      data: {
        ...scope, telegramIntegrationId: legacy.id, telegramChatId: 'fixture-chat',
        eventType: 'BOT_START', occurredAt: now, eventDate: now, rawPayload: {}, dedupeKey: 'fixture-bot-start',
      },
    });
    expect((await readStoredData()).body.providers).toEqual([expect.objectContaining({
      provider: 'telegram', connected: false, rows: 1,
    })]);

    await request(app).delete('/api/workspaces/current/data/telegram').set(headers).expect(202);
    await run();
    expect((await readStoredData()).body.providers).toEqual([]);
    await settings.getSettings(scope, { revealCustomerBotForwardingSecret: true });
    expect(await prisma.telegramIntegration.count({ where: scope })).toBe(0);
    expect((await readStoredData()).body.providers).toEqual([]);
  });
});

describe('disconnecting a provider', () => {
  it('keeps the history of a provider without a published period, and schedules the others', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    const scope = { userId: owner.id, workspaceId: 'a' };

    await disconnectPlatform(scope, 'google');
    expect(revokedTokens()).toEqual(['refresh-a']);
    expect(await prisma.adPulseDeletionRecord.count()).toBe(0);
    expect(await prisma.adPulseDailyAdMetric.count({ where: { platform: 'GOOGLE' } })).toBe(1);

    await disconnectPlatform(scope, 'linkedin');
    await youtubeAudienceService.disconnect(scope);
    const records = await prisma.adPulseDeletionRecord.findMany({ orderBy: { provider: 'asc' } });
    const deadline = (index: number) => Math.round((records[index]!.dueAt!.getTime() - records[index]!.requestedAt.getTime()) / day);
    expect(records.map(({ provider }) => provider)).toEqual(['linkedin', 'youtube']);
    expect([deadline(0), deadline(1)]).toEqual([10, 7]);

    // Nothing happens before its time, so a wrong click can be undone by connecting again.
    await run();
    expect(await prisma.socialAudienceDailyMetric.count()).toBe(1);
    await run(new Date(Date.now() + 2 * day));
    expect(await prisma.socialAudienceDailyMetric.count()).toBe(0);
    expect(await prisma.adPulseDailyAdMetric.count({ where: { platform: 'LINKEDIN' } })).toBe(1);
    await run(new Date(Date.now() + 4 * day));
    expect((await prisma.adPulseDailyAdMetric.findMany({ select: { platform: true }, orderBy: { platform: 'asc' } })).map(({ platform }) => platform)).toEqual(['META', 'GOOGLE']);
    expect(await prisma.platformConnection.count({ where: { platform: 'LINKEDIN' } })).toBe(0);
  });

  it('keeps the data when the provider is connected again in time, and respects a hold', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    await disconnectPlatform({ userId: owner.id, workspaceId: 'a' }, 'linkedin');
    const [record] = await prisma.adPulseDeletionRecord.findMany();
    await runLifecycleCommand(parseLifecycleArgs(['hold', record!.id, 'Tax audit 2026']));
    await run(new Date(Date.now() + 40 * day));
    expect(await prisma.adPulseDailyAdMetric.count({ where: { platform: 'LINKEDIN' } })).toBe(1);

    await runLifecycleCommand(parseLifecycleArgs(['release', record!.id]));
    await prisma.platformConnection.updateMany({ where: { platform: 'LINKEDIN' }, data: { status: 'CONNECTED', encryptedAccessToken: secret('new') } });
    await run(new Date(Date.now() + 40 * day));
    expect(await prisma.adPulseDailyAdMetric.count({ where: { platform: 'LINKEDIN' } })).toBe(1);
    expect(await prisma.adPulseDeletionRecord.findFirst()).toMatchObject({ canceledAt: expect.any(Date), completedAt: null });
  });

  it('deletes provider data on request, but not while the provider is connected', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    const { integration, person } = await connectShop('a', owner.id);
    await prisma.reportRun.create({ data: { userId: owner.id, workspaceId: 'a', periodStart: daysAgo(4), periodEnd: daysAgo(3), summary: { revenue: 20 } } });
    const known = await prisma.person.create({ data: { projectId: owner.id, workspaceId: 'a', displayName: 'Known', firstSeenAt: new Date(), lastSeenAt: new Date() } });
    await prisma.personIdentity.create({ data: { personId: known.id, projectId: owner.id, workspaceId: 'a', provider: 'telegram', providerUserId: 't1', displayName: 'Known', identityConfidence: 'strong', firstSeenAt: new Date(), lastSeenAt: new Date() } });
    await createOwner('b');
    await saveResult('a');
    await saveResult('b');
    const url = '/api/workspaces/current/data/shopify';
    await request(app).delete(url).set(await auth(owner, 'a')).expect(409);
    await request(app).delete('/api/workspaces/current/data/unknown').set(await auth(owner, 'a')).expect(404);

    await prisma.paymentIntegration.update({ where: { id: integration.id }, data: { status: 'DISCONNECTED' } });
    const listed = await request(app).get('/api/workspaces/current/data').set(await auth(owner, 'a')).expect(200);
    expect(listed.body.providers.find((row: { provider: string }) => row.provider === 'shopify')).toMatchObject({ connected: false, holdsFinancialRecords: true, policy: { basis: 'official' } });
    await request(app).delete(url).set(await auth(owner, 'a')).expect(202);
    await run();

    expect(await prisma.paymentRecord.count()).toBe(0);
    expect(await prisma.adPulsePurchase.count()).toBe(0);
    expect(await prisma.reportRun.count()).toBe(0);
    expect((await prisma.derivedResult.findMany()).map(({ workspaceId }) => workspaceId)).toEqual(['b']);
    expect(await prisma.adPulseExternalIdentity.count()).toBe(0);
    expect(await prisma.person.findUnique({ where: { id: person.id } })).toBeNull();
    expect(await prisma.person.findUnique({ where: { id: known.id } })).toMatchObject({ displayName: 'Known' });
    expect(await prisma.adPulseDailyAdMetric.count()).toBe(3);
  });
});

describe('data that became too old', () => {
  it('is only counted until the operator turns deletion on, and takes the reports that contain it', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    await prisma.adPulseDailyAdMetric.updateMany({ data: { createdAt: daysAgo(400) } });
    const report = (id: string, keys: string[], createdAt = daysAgo(400)) => prisma.reportRun.create({
      data: { id, userId: owner.id, workspaceId: 'a', accountScopeKeys: keys, createdAt, periodStart: daysAgo(401), periodEnd: daysAgo(400), summary: {} } });
    await report('mixed', ['google:1', 'linkedin:2']);
    await report('google-only', ['google:1']);
    await report('recent', ['linkedin:2'], daysAgo(10));
    // The result of another workspace has no expired data in it.
    await createOwner('b');
    await saveResult('a');
    await saveResult('b');

    await run();
    expect(await prisma.adPulseDailyAdMetric.count()).toBe(3);
    expect(await processExpiredProviderData('count')).toEqual([{ provider: 'linkedin', rows: 3, tables: { ReportRun: 1, DerivedResult: 1, AdPulseDailyAdMetric: 1 } }]);

    process.env.ADPULSE_PROVIDER_RETENTION = 'enforce';
    await run();
    expect(await prisma.adPulseDailyAdMetric.count({ where: { platform: 'LINKEDIN' } })).toBe(0);
    expect(await prisma.adPulseDailyAdMetric.count()).toBe(2);
    expect((await prisma.reportRun.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(({ id }) => id)).toEqual(['google-only', 'recent']);
    expect((await prisma.derivedResult.findMany()).map(({ workspaceId }) => workspaceId)).toEqual(['b']);
  });

  it('includes YouTube statistics whose authorization was not renewed for 30 days', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    expect(await processExpiredProviderData('count')).toEqual([]);
    await prisma.socialAudienceConnection.updateMany({ data: { status: 'RECONNECT_REQUIRED', reconnectRequiredAt: daysAgo(29) } });
    expect(await processExpiredProviderData('count')).toEqual([]);
    await prisma.socialAudienceConnection.updateMany({ data: { reconnectRequiredAt: daysAgo(31) } });
    expect(await processExpiredProviderData('count')).toEqual([{ provider: 'youtube', rows: 1, tables: { SocialAudienceDailyMetric: 1 } }]);
  });
});

describe('records of earlier releases', () => {
  afterEach(() => stillCharged.clear());

  async function deleteTheOldWay(id: string) {
    const owner = await createOwner(id);
    await connectEverything(id, owner.id);
    await prisma.user.update({ where: { id: owner.id }, data: { isDeleted: true, isActive: false, email: `${id}@example.com_deleted_1` } });
    return owner;
  }

  it('lists them without a change, and cleans them only with --apply', async () => {
    await deleteTheOldWay('old');
    const charged = await deleteTheOldWay('charged');
    stillCharged.add(charged.id);
    const current = await createOwner('current');
    await connectEverything('current', current.id);
    // What the Slack removal of an earlier release left.
    await prisma.socialAudienceAuthConnection.create({ data: { userId: current.id, workspaceId: 'current', provider: 'slack', status: 'DISCONNECTED', encryptedRefreshToken: secret('left behind') } });
    const before = await Promise.all(['old', 'charged', 'current'].map(countSecrets));
    policyCalls.length = 0;

    const inventory = await runLifecycleCommand(parseLifecycleArgs(['inventory'])) as Record<string, unknown>;
    expect(inventory).toMatchObject({ deletedAccounts: 1, workspacesOfDeletedAccounts: 1, deletedAccountsWithRunningSubscription: 1 });
    expect(await listCredentialLeftovers()).toContainEqual({ table: 'SocialAudienceAuthConnection', rows: 1, reason: 'disconnected' });
    expect(await runLifecycleCommand(parseLifecycleArgs(['cleanup']))).toMatchObject({ applied: false, scheduledAccounts: 1, clearedDisconnectedRows: 0 });
    await run();
    expect(await Promise.all(['old', 'charged', 'current'].map(countSecrets))).toEqual(before);
    // Asking may store what it finds, so it belongs to the real run.
    expect(policyCalls).not.toContain('prepare');

    await runLifecycleCommand(parseLifecycleArgs(['cleanup', '--apply']));
    expect(policyCalls).toContain('prepare');
    expect(await countSecrets('old')).toBe(0);
    await run();
    expect((await prisma.workspace.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(({ id }) => id)).toEqual(['charged', 'current']);
    expect(await prisma.user.findUnique({ where: { id: 'owner-old' } })).toMatchObject({ email: null, passwordHash: null });
    expect(await countSecrets('current')).toBe(before[2]! - 1);
    expect(await prisma.adPulseDeletionRecord.count({ where: { completedAt: null } })).toBe(0);
  });

  it('deletes again what a restored backup brought back', async () => {
    const owner = await createOwner('a', ['one', 'kept']);
    await connectEverything('one', owner.id);
    await request(app).delete('/api/workspaces/current').set(await auth(owner, 'one')).send({ name: 'Workspace one', password }).expect(200);
    await run();
    const directory = mkdtempSync(join(tmpdir(), 'adpulse-ledger-'));
    const file = join(directory, 'ledger.json');
    try {
      writeFileSync(file, JSON.stringify(await exportDeletionLedger()));
      // The backup is older than the deletion, so it has the workspace and does not have the ledger.
      await prisma.adPulseDeletionRecord.deleteMany();
      await prisma.workspace.create({ data: { id: 'one', name: 'Workspace one', ownerUserId: owner.id, members: { create: { userId: owner.id, role: 'OWNER' } } } });
      await connectEverything('one', owner.id);
      post.mockClear();

      const expected = [{ kind: 'WORKSPACE', subjectId: 'one', provider: '' }];
      expect(await runLifecycleCommand(parseLifecycleArgs(['replay-ledger', file]))).toEqual({ applied: false, planned: expected });
      expect(await countSecrets('one')).toBeGreaterThanOrEqual(12);
      expect(await runLifecycleCommand(parseLifecycleArgs(['replay-ledger', file, '--apply']))).toEqual({ applied: true, planned: expected });
      expect(await countSecrets('one')).toBe(0);
      expect(await prisma.workspaceMember.count({ where: { workspaceId: 'one' } })).toBe(0);
      await run();
      expect((await prisma.workspace.findMany({ select: { id: true } })).map(({ id }) => id)).toEqual(['kept']);
      expect(post).not.toHaveBeenCalled();
      expect(await runLifecycleCommand(parseLifecycleArgs(['replay-ledger', file]))).toEqual({ applied: false, planned: [] });
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it('erases a person again whose account was deleted in name only when the backup was made', async () => {
    const owner = await deleteTheOldWay('old');
    const row = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    await runLifecycleCommand(parseLifecycleArgs(['cleanup', '--apply']));
    await run();
    const ledger = await exportDeletionLedger();

    await prisma.adPulseDeletionRecord.deleteMany();
    await prisma.user.update({ where: { id: owner.id }, data: { email: row.email, name: row.name, passwordHash: row.passwordHash } });
    await replay(ledger);
    expect(await prisma.user.findUnique({ where: { id: owner.id } })).toMatchObject({ name: 'Deleted user', email: null, passwordHash: null });
    expect(await planLedgerReplay(ledger)).toEqual([]);
  });

  it('repeats a disconnect that the backup does not know, and keeps its date and its hold', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    await connectShop('a', owner.id);
    const scope = { userId: owner.id, workspaceId: 'a' };
    await disconnectPlatform(scope, 'linkedin');
    await prisma.$transaction((tx) => scheduleDisconnectPurge(tx, 'a', findProviderPolicy('shopify')));
    const shop = await prisma.adPulseDeletionRecord.findFirstOrThrow({ where: { provider: 'shopify' } });
    await runLifecycleCommand(parseLifecycleArgs(['hold', shop.id, 'Tax records']));
    const ledger = await exportDeletionLedger();

    // The backup is from before the disconnect: both connections are live again and the ledger is empty.
    await prisma.adPulseDeletionRecord.deleteMany();
    await prisma.platformConnection.updateMany({ where: { platform: 'LINKEDIN' }, data: { status: 'CONNECTED', encryptedAccessToken: secret('old') } });
    await replay(ledger);
    expect(await prisma.platformConnection.findFirst({ where: { platform: 'LINKEDIN' } })).toMatchObject({ status: 'DISCONNECTED', encryptedAccessToken: null });
    expect(await prisma.paymentIntegration.findFirst()).toMatchObject({ status: 'DISCONNECTED', encryptedApiKey: null, encryptedWebhookSecret: null });
    expect(await prisma.platformConnection.count({ where: { status: 'CONNECTED' } })).toBe(2);
    expect((await exportDeletionLedger()).map(({ provider, executeAfter, dueAt, holdReason }) => ({ provider, executeAfter, dueAt, holdReason })))
      .toEqual(ledger.map(({ provider, executeAfter, dueAt, holdReason }) => ({ provider, executeAfter, dueAt, holdReason })));

    await run(new Date(Date.now() + 40 * day));
    expect(await prisma.adPulseDailyAdMetric.count({ where: { platform: 'LINKEDIN' } })).toBe(0);
    expect(await prisma.paymentRecord.count()).toBe(1);
  });

  it('leaves a connection that is newer than the recorded disconnect, and restores a missing hold', async () => {
    const owner = await createOwner('a');
    await connectEverything('a', owner.id);
    await disconnectPlatform({ userId: owner.id, workspaceId: 'a' }, 'linkedin');
    const ledger = await exportDeletionLedger();
    // The backup knows the disconnect, and the provider was connected again before it was made.
    await prisma.platformConnection.updateMany({ where: { platform: 'LINKEDIN' }, data: { status: 'CONNECTED', encryptedAccessToken: secret('new') } });
    expect(await planLedgerReplay(ledger)).toEqual([]);

    await replay(ledger.map((entry) => ({ ...entry, holdReason: 'Tax records' })));
    expect(await prisma.adPulseDeletionRecord.findMany()).toEqual([expect.objectContaining({ holdReason: 'Tax records' })]);
    expect(await prisma.platformConnection.findFirst({ where: { platform: 'LINKEDIN' } })).toMatchObject({ status: 'CONNECTED' });
  });
});

describe('the deletion ledger', () => {
  it('keeps one open record, never postpones it, and records a failure for the next attempt', async () => {
    const owner = await createOwner('a');
    const soon = new Date(Date.now() + day);
    const base = { kind: 'PROVIDER', subjectId: 'a', provider: 'linkedin', reason: 'disconnected' } as const;
    await Promise.all([soon, new Date(Date.now() + 5 * day), new Date(Date.now() + 9 * day)].map((executeAfter) => requestDeletion(prisma, { ...base, executeAfter, dueAt: executeAfter })));
    expect(await prisma.adPulseDeletionRecord.findMany({ select: { executeAfter: true, dueAt: true } })).toEqual([{ executeAfter: soon, dueAt: soon }]);

    await prisma.adPulseDeletionRecord.updateMany({ data: { provider: 'gone' } });
    expect(await run(new Date(Date.now() + 2 * day))).toEqual({ completed: 0, failed: 1 });
    expect(await prisma.adPulseDeletionRecord.findFirst()).toMatchObject({ attempts: 1, lastErrorCode: 'unexpected', completedAt: null });
    expect(await prisma.workspace.count({ where: { ownerUserId: owner.id } })).toBe(1);
  });

  it('erases credentials of one workspace only', async () => {
    const owner = await createOwner('a', ['one', 'two']);
    await connectEverything('one', owner.id);
    await connectEverything('two', owner.id);
    await eraseWorkspaceCredentials(prisma, 'one');
    expect([await countSecrets('one'), await countSecrets('two') > 0]).toEqual([0, true]);
  });
});
