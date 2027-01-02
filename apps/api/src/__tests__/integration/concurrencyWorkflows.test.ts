import axios from 'axios';
import { OrganicSocialAuthService } from '../../modules/adPulse/organicSocial/authService';
import { OrganicSocialSyncService } from '../../modules/adPulse/organicSocial/syncService';
import { SlackAudienceService } from '../../modules/adPulse/socialAudience/slackService';
import { SocialAudienceService } from '../../modules/adPulse/socialAudience/socialAudienceService';
import { YouTubeAudienceService } from '../../modules/adPulse/socialAudience/youtubeService';
import prisma from '../../lib/database';
import { completePlatformConnection, disconnectPlatform, selectAccounts, startPlatformConnection, syncPlatformAccounts } from '../../modules/adPulse/adAccounts/adPulseIntegrationLifecycle';
import { getAdsProvider } from '../../modules/adPulse/providers';
import { refreshIfNeeded } from '../../modules/adPulse/adAccounts/platformCredentialRefresh';
import { ReportingService, summarizeRows } from '../../modules/adPulse/reporting/reportingService';
import * as reportDeliveryContent from '../../modules/adPulse/reportMessages/reportDeliveryContent';
import { tokenEncryptionService } from '../../lib/tokenEncryption';
import { EmailService } from '../../services/emailService';
import { TelegramService } from '../../modules/adPulse/delivery/telegramService';
import { adDailySyncService } from '../../modules/adPulse/adAccounts/adDailySyncService';
import { deliverScheduledReport, loadScheduledReportRetries, recoverAbandonedReportDeliveries } from '../../modules/adPulse/delivery/scheduledReportDelivery';
import { claimPaymentWebhook, persistClaimedPaymentWebhook, processMobilePaymentWebhook } from '../../modules/adPulse/payments/paymentWebhookProcessing';
import { PurchaseAttributionBackfillService } from '../../modules/adPulse/attribution/purchaseAttributionBackfillService';

const scope = { userId: 'concurrency-owner', workspaceId: 'concurrency-workspace' };

function deferred<T = void>() {
  return Promise.withResolvers<T>();
}

async function connect() {
  return prisma.platformConnection.create({ data: {
    ...scope, platform: 'META', status: 'CONNECTED',
    encryptedAccessToken: tokenEncryptionService.encrypt('old'),
    tokenExpiresAt: new Date('2020-01-01'),
  } });
}

describe('concurrency workflows on PostgreSQL', () => {
  beforeEach(async () => {
    jest.restoreAllMocks();
    // A disconnect ends the authorization at the provider, and this answers in its place.
    jest.spyOn(axios, 'delete').mockResolvedValue({ data: { success: true } });
    jest.spyOn(axios, 'post').mockResolvedValue({ data: { ok: true } });
    await prisma.user.create({ data: { id: scope.userId, name: 'Owner', email: 'owner@example.test' } });
    await prisma.workspace.create({ data: {
      id: scope.workspaceId, ownerUserId: scope.userId, name: 'Disposable',
      complimentaryAccessUntil: new Date('2099-01-01'),
    } });
  });

  it('discards a refresh returned after disconnect', async () => {
    const connection = await connect();
    const entered = deferred();
    const result = deferred<Awaited<ReturnType<ReturnType<typeof getAdsProvider>['refreshToken']>>>();
    jest.spyOn(getAdsProvider('meta'), 'refreshToken').mockImplementation(() => {
      entered.resolve();
      return result.promise;
    });

    const refresh = refreshIfNeeded(connection).catch((error: unknown) => error);
    await entered.promise;
    try {
      await disconnectPlatform(scope, 'meta');
    } finally {
      result.resolve({ accessToken: 'stale', refreshToken: null, expiresAt: null, metadata: null });
    }
    await refresh;
    expect(await prisma.platformConnection.findUnique({ where: { id: connection.id } })).toMatchObject({
      status: 'DISCONNECTED', encryptedAccessToken: null,
    });
  });

  it('coalesces overlapping refreshes and preserves a newer OAuth reconnect', async () => {
    const connection = await connect();
    const provider = getAdsProvider('meta');
    const entered = deferred();
    const finish = deferred<{ accessToken: string; refreshToken: string | null; expiresAt: Date | null; metadata: null }>();
    const providerRefresh = jest.spyOn(provider, 'refreshToken').mockImplementation(() => {
      entered.resolve();
      return finish.promise;
    });
    jest.spyOn(provider, 'buildAuthorizationUrl').mockReturnValue('https://provider.test/authorize');
    jest.spyOn(provider, 'connect').mockResolvedValue({ accessToken: 'new', refreshToken: 'new-refresh', expiresAt: null, metadata: null });
    jest.spyOn(provider, 'listAdAccounts').mockResolvedValue([]);
    jest.spyOn(adDailySyncService, 'syncRecentForConnection').mockResolvedValue({ processedAccountIds: [], incompleteAccountIds: [], rowsUpserted: 0, rowsSkipped: 0 });
    const first = refreshIfNeeded(connection);
    const second = refreshIfNeeded(connection);
    await entered.promise;
    try {
      const reporting = { generateReport: jest.fn() };
      const redirect = new URL('/app/integrations?platform=meta', process.env.FRONTEND_URL || 'http://localhost:5173').toString();
      const started = await startPlatformConnection(reporting, scope, 'meta', redirect);
      if (started.mode !== 'oauth') throw new Error('Expected OAuth');
      await completePlatformConnection(reporting, scope, 'meta', 'code', redirect, started.state);
    } finally {
      finish.resolve({ accessToken: 'stale', refreshToken: null, expiresAt: null, metadata: null });
    }
    const contexts = await Promise.all([first, second]);
    expect(contexts.map((context) => context.accessToken)).toEqual(['new', 'new']);
    expect(providerRefresh).toHaveBeenCalledTimes(1);
    const current = await prisma.platformConnection.findUniqueOrThrow({ where: { id: connection.id } });
    expect(tokenEncryptionService.decrypt(current.encryptedAccessToken)).toBe('new');
    expect(tokenEncryptionService.decrypt(current.encryptedRefreshToken)).toBe('new-refresh');
  });

  it('consumes an OAuth callback once and discards its result after disconnect', async () => {
    await connect();
    const provider = getAdsProvider('meta');
    const entered = deferred();
    const finish = deferred<{ accessToken: string; refreshToken: null; expiresAt: null; metadata: null }>();
    jest.spyOn(provider, 'buildAuthorizationUrl').mockReturnValue('https://provider.test/authorize');
    jest.spyOn(provider, 'listAdAccounts').mockResolvedValue([]);
    const connectProvider = jest.spyOn(provider, 'connect').mockImplementation(() => {
      entered.resolve();
      return finish.promise;
    });
    const reporting = { generateReport: jest.fn() };
    const redirect = new URL('/app/integrations?platform=meta', process.env.FRONTEND_URL || 'http://localhost:5173').toString();
    const started = await startPlatformConnection(reporting, scope, 'meta', redirect);
    if (started.mode !== 'oauth') throw new Error('Expected OAuth');

    const callback = () => completePlatformConnection(reporting, scope, 'meta', 'code', redirect, started.state);
    const first = callback().catch((error: unknown) => error);
    await entered.promise;
    try {
      await expect(callback()).rejects.toThrow('Invalid provider state');
      await disconnectPlatform(scope, 'meta');
    } finally {
      finish.resolve({ accessToken: 'stale', refreshToken: null, expiresAt: null, metadata: null });
      await first;
    }
    expect(await first).toBeInstanceOf(Error);
    expect(connectProvider).toHaveBeenCalledTimes(1);
    expect(await prisma.platformConnection.findFirstOrThrow()).toMatchObject({ status: 'DISCONNECTED', encryptedAccessToken: null });
  });

  it('reconciles all Meta pages together and preserves the previous listing if a later page is malformed', async () => {
    const previousEnv = process.env;
    process.env = {
      ...previousEnv,
      AD_PULSE_META_APP_ID: 'fixture-app',
      AD_PULSE_META_APP_SECRET: 'fixture-secret',
      AD_PULSE_META_API_VERSION: 'v25.0',
    };
    try {
      const connection = await connect();
      await prisma.adAccount.createMany({ data: [
        { ...scope, id: 'later-page', platformConnectionId: connection.id, externalAccountId: '51', name: 'Retained', isSelected: true },
        { ...scope, id: 'missing', platformConnectionId: connection.id, externalAccountId: '99', name: 'Missing', isSelected: true },
      ] });
      const config = await prisma.reportConfig.create({
        data: { ...scope, includedPlatforms: ['META'], includedAccountIds: ['later-page', 'missing'] },
      });
      const list = () => prisma.adAccount.findMany({
        where: { platformConnectionId: connection.id }, orderBy: { id: 'asc' },
        select: { id: true, externalAccountId: true, status: true, isSelected: true },
      });
      const before = await list();
      const next = 'https://graph.facebook.com/v25.0/me/adaccounts?after=fixture';
      const firstPage = { data: { data: [{ id: 'act_1', name: 'First page' }], paging: { next } } };
      const get = jest.spyOn(axios, 'get').mockResolvedValueOnce(firstPage)
        .mockResolvedValueOnce({ data: { data: { unexpected: true } } });

      await expect(syncPlatformAccounts(scope, 'meta')).rejects.toThrow('Provider returned an invalid row collection');
      expect(get).toHaveBeenNthCalledWith(2, next, expect.objectContaining({ maxRedirects: 0 }));
      expect(await list()).toEqual(before);
      expect(await prisma.reportConfig.findUniqueOrThrow({ where: { id: config.id } })).toMatchObject({
        includedAccountIds: ['later-page', 'missing'],
      });
      expect(await prisma.platformConnection.findUniqueOrThrow({ where: { id: connection.id } })).toMatchObject({
        accountSyncRevision: connection.accountSyncRevision, lastSyncedAt: null,
      });

      get.mockReset().mockResolvedValueOnce(firstPage)
        .mockResolvedValueOnce({ data: { data: [{ id: 'act_51', name: 'Second page' }] } });
      await syncPlatformAccounts(scope, 'meta');

      expect(get).toHaveBeenCalledTimes(2);
      expect(await list()).toEqual(expect.arrayContaining([
        { id: 'later-page', externalAccountId: '51', status: 'ACTIVE', isSelected: true },
        { id: 'missing', externalAccountId: '99', status: 'DISABLED', isSelected: false },
        { id: expect.any(String), externalAccountId: '1', status: 'ACTIVE', isSelected: false },
      ]));
      expect(await prisma.adAccount.count({ where: { platformConnectionId: connection.id } })).toBe(3);
      expect(await prisma.reportConfig.findUniqueOrThrow({ where: { id: config.id } })).toMatchObject({
        // The missing account stays in the scope, so scheduled reports stop instead of leaving it out.
        includedAccountIds: ['later-page', 'missing'],
      });
      expect(await prisma.platformConnection.findUniqueOrThrow({ where: { id: connection.id } })).toMatchObject({
        accountSyncRevision: connection.accountSyncRevision + 1, lastSyncedAt: expect.any(Date),
      });
    } finally {
      process.env = previousEnv;
    }
  });

  it('discards an account listing returned after disconnect', async () => {
    await connect();
    const entered = deferred();
    const finish = deferred<Array<{ accountId: string; accountName: string }>>();
    jest.spyOn(getAdsProvider('meta'), 'listAdAccounts').mockImplementation(() => {
      entered.resolve();
      return finish.promise;
    });
    const sync = syncPlatformAccounts(scope, 'meta').catch((error: unknown) => error);
    await entered.promise;
    try {
      await disconnectPlatform(scope, 'meta');
    } finally {
      finish.resolve([{ accountId: 'stale', accountName: 'Stale account' }]);
    }
    expect(await sync).toBeInstanceOf(Error);
    expect(await prisma.adAccount.count()).toBe(0);
    expect((await prisma.reportConfig.findFirstOrThrow()).includedAccountIds).toEqual([]);
  });

  it('does not restore disconnected YouTube credentials after a deferred refresh', async () => {
    const auth = await prisma.socialAudienceAuthConnection.create({
      data: { ...scope, status: 'CONNECTED', provider: 'youtube', encryptedRefreshToken: tokenEncryptionService.encrypt('old') },
    });
    const connection = await prisma.socialAudienceConnection.create({ data: {
      ...scope, authConnectionId: auth.id, provider: 'YOUTUBE', externalAccountId: 'fixture-channel',
      externalAccountName: 'Fixture', status: 'CONNECTED', isSelected: true,
    } });
    const entered = deferred();
    const result = deferred<{ data: { access_token: string; expires_in: number } }>();
    jest.spyOn(axios, 'post').mockImplementation(() => {
      entered.resolve();
      return result.promise;
    });
    jest.spyOn(axios, 'get').mockResolvedValue({ data: { sub: 'late-person' } });
    const service = new YouTubeAudienceService();
    const sync = service.syncSelectedSources(scope);
    const started = await Promise.race([entered.promise.then(() => true), sync.then(() => false)]);
    try {
      expect(started).toBe(true);
      await service.disconnect(scope);
    } finally {
      result.resolve({ data: { access_token: 'late', expires_in: 3600 } });
      await sync;
    }
    expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } }))
      .toMatchObject({ status: 'DISCONNECTED', encryptedAccessToken: null, externalUserId: null });
    expect(await prisma.socialAudienceConnection.findUniqueOrThrow({ where: { id: connection.id } }))
      .toMatchObject({ status: 'DISCONNECTED', encryptedAccessToken: null, isSelected: false });
    expect(await prisma.socialAudienceDailyMetric.count()).toBe(0);
  });

  describe('audience refreshes that end after the connection changed', () => {
    const disconnected = { status: 'DISCONNECTED', encryptedAccessToken: null };
    const longAgo = new Date('2020-01-01');
    const nextYear = () => new Date(Date.now() + 365 * 86_400_000);

    async function connectAudience(authProvider: string, sources: Array<'INSTAGRAM' | 'FACEBOOK_PAGE' | 'SLACK'>, tokenExpiresAt: Date | null) {
      const auth = await prisma.socialAudienceAuthConnection.create({ data: {
        ...scope, provider: authProvider, status: 'CONNECTED', externalUserId: 'fixture-user',
        encryptedAccessToken: tokenEncryptionService.encrypt('old'), tokenExpiresAt,
      } });
      for (const provider of sources) await prisma.socialAudienceConnection.create({ data: {
        ...scope, authConnectionId: auth.id, provider, externalAccountId: `fixture-${provider}`, externalAccountName: 'Fixture',
        status: 'CONNECTED', isSelected: true, encryptedAccessToken: tokenEncryptionService.encrypt('old-source'), tokenExpiresAt,
      } });
      return auth;
    }

    /** Holds the one request whose address contains `path`, changes the connection, and only then lets the answer in. */
    async function answerAfter(path: string, data: unknown, start: () => Promise<unknown>, change: () => Promise<unknown>) {
      const entered = deferred();
      const release = deferred();
      const later: string[] = [];
      jest.spyOn(axios, 'get').mockImplementation(async (url) => {
        if (!url.includes(path)) {
          later.push(url);
          throw new Error(`Unexpected provider request: ${url}`);
        }
        entered.resolve();
        await release.promise;
        return { data };
      });
      const running = start().then(() => 'finished', (error: unknown) => error);
      const started = await Promise.race([entered.promise.then(() => true), running.then(() => false)]);
      try {
        expect(started).toBe(true);
        await change();
      } finally {
        release.resolve();
      }
      return { outcome: await running, later };
    }

    const lateToken = { access_token: 'late', expires_in: 5_000_000 };
    const latePage = { data: [{
      id: 'fixture-FACEBOOK_PAGE', name: 'Page', access_token: 'late-page',
      instagram_business_account: { id: 'fixture-INSTAGRAM', username: 'fixture' },
    }] };

    it('does not restore a disconnected Meta token', async () => {
      const auth = await connectAudience('meta', ['INSTAGRAM'], longAgo);
      const service = new SocialAudienceService();
      const { outcome, later } = await answerAfter('/oauth/access_token', lateToken,
        () => service.syncSelectedSources(scope, 'instagram'), () => service.disconnectProvider(scope, 'instagram'));
      expect(outcome).toBeInstanceOf(Error);
      expect(later).toEqual([]);
      expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } })).toMatchObject(disconnected);
      expect(await prisma.socialAudienceConnection.findFirstOrThrow()).toMatchObject({ ...disconnected, isSelected: false });
    });

    it('does not mark a disconnected Meta connection for reconnecting', async () => {
      const auth = await connectAudience('meta', ['INSTAGRAM'], longAgo);
      const service = new SocialAudienceService();
      const entered = deferred();
      const refused = deferred<never>();
      jest.spyOn(axios, 'get').mockImplementation(() => {
        entered.resolve();
        return refused.promise;
      });
      const sync = service.syncSelectedSources(scope, 'instagram').catch((error: unknown) => error);
      await entered.promise;
      try {
        await service.disconnectProvider(scope, 'instagram');
      } finally {
        refused.reject(Object.assign(new Error('Unauthorized'), { isAxiosError: true, response: { status: 401, data: {} } }));
      }
      expect(await sync).toBeInstanceOf(Error);
      expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } })).toMatchObject(disconnected);
      expect(await prisma.socialAudienceConnection.findFirstOrThrow()).toMatchObject(disconnected);
    });

    it('keeps the token of a newer Meta sign-in', async () => {
      const auth = await connectAudience('meta', ['INSTAGRAM'], longAgo);
      await answerAfter('/oauth/access_token', lateToken,
        () => new SocialAudienceService().syncSelectedSources(scope, 'instagram'),
        () => prisma.socialAudienceAuthConnection.update({
          where: { id: auth.id }, data: { encryptedAccessToken: tokenEncryptionService.encrypt('newer'), tokenExpiresAt: nextYear() },
        }));
      const current = await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } });
      expect(current.status).toBe('CONNECTED');
      expect(tokenEncryptionService.decrypt(current.encryptedAccessToken)).toBe('newer');
    });

    it('does not restore Instagram from a page listing while Facebook stays connected', async () => {
      const auth = await connectAudience('meta', ['INSTAGRAM', 'FACEBOOK_PAGE'], nextYear());
      await prisma.socialAudienceConnection.updateMany({ where: { provider: 'INSTAGRAM' }, data: { encryptedAccessToken: null } });
      const service = new SocialAudienceService();
      const { outcome, later } = await answerAfter('/me/accounts', latePage,
        () => service.syncSelectedSources(scope, 'instagram'), () => service.disconnectProvider(scope, 'instagram'));
      expect(outcome).toBeInstanceOf(Error);
      expect(later).toEqual([]);
      expect(await prisma.socialAudienceConnection.findFirstOrThrow({ where: { provider: 'INSTAGRAM' } })).toMatchObject(disconnected);
      expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } })).toMatchObject({ status: 'CONNECTED' });
      expect(await prisma.socialAudienceConnection.findFirstOrThrow({ where: { provider: 'FACEBOOK_PAGE' } })).toMatchObject({ status: 'CONNECTED' });
    });

    const unauthorized = () => Object.assign(new Error('Unauthorized'), { isAxiosError: true, response: { status: 401, data: {} } });

    /** Holds the first insights request, changes the connection, and then lets it succeed or fail. */
    async function insightsAfter(start: () => Promise<unknown>, change: () => Promise<unknown>, failure?: Error) {
      const entered = deferred();
      const release = deferred();
      jest.spyOn(axios, 'get').mockImplementation(async (url) => {
        if (url.includes('/insights')) {
          entered.resolve();
          await release.promise;
          if (failure) throw failure;
        }
        return { data: { id: 'fixture-INSTAGRAM', followers_count: 5, data: [] } };
      });
      const running = start().then(() => 'finished', (error: unknown) => error);
      expect(await Promise.race([entered.promise.then(() => true), running.then(() => false)])).toBe(true);
      try {
        await change();
      } finally {
        release.resolve();
      }
      return running;
    }

    it.each([['succeeds', undefined], ['is refused', unauthorized()]])(
      'keeps Meta disconnected when an organic sync that was already running %s', async (_outcome, failure) => {
        const auth = await connectAudience('meta', ['INSTAGRAM'], nextYear());
        await insightsAfter(
          () => new OrganicSocialSyncService().syncProvider(scope, 'instagram', 7),
          () => new SocialAudienceService().disconnectProvider(scope, 'instagram'),
          failure,
        );
        expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } })).toMatchObject(disconnected);
        expect(await prisma.socialAudienceConnection.findFirstOrThrow()).toMatchObject(disconnected);
        expect(await prisma.organicSocialDailyMetric.count()).toBe(0);
      });

    it.each([
      ['audience', () => new SocialAudienceService().syncSelectedSources(scope, 'instagram')],
      ['organic', () => new OrganicSocialSyncService().syncProvider(scope, 'instagram', 7)],
    ])('does not flag a newer Meta sign-in when the old token is refused during an %s sync', async (_kind, sync) => {
      const auth = await connectAudience('meta', ['INSTAGRAM'], nextYear());
      await insightsAfter(sync, async () => {
        await prisma.socialAudienceAuthConnection.update({ where: { id: auth.id }, data: { encryptedAccessToken: tokenEncryptionService.encrypt('newer') } });
        await prisma.socialAudienceConnection.updateMany({ data: { encryptedAccessToken: tokenEncryptionService.encrypt('newer-source') } });
      }, unauthorized());
      expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } })).toMatchObject({ status: 'CONNECTED' });
      expect(await prisma.socialAudienceConnection.findFirstOrThrow()).toMatchObject({ status: 'CONNECTED' });
    });

    it('still flags Meta when the current token is refused', async () => {
      const auth = await connectAudience('meta', ['INSTAGRAM'], nextYear());
      jest.spyOn(axios, 'get').mockRejectedValue(unauthorized());
      await expect(new SocialAudienceService().syncSelectedSources(scope, 'instagram')).rejects.toThrow();
      expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } })).toMatchObject({ status: 'RECONNECT_REQUIRED' });
      expect(await prisma.socialAudienceConnection.findFirstOrThrow()).toMatchObject({ status: 'RECONNECT_REQUIRED' });
    });

    it('does not restore disconnected Slack channels from a channel listing', async () => {
      const auth = await connectAudience('slack', ['SLACK'], null);
      const service = new SlackAudienceService();
      const listing = { ok: true, channels: [{ id: 'fixture-SLACK', name: 'general', is_member: true, num_members: 5 }] };
      const { outcome } = await answerAfter('conversations.list', listing,
        () => service.syncSelectedSources(scope), () => service.disconnect(scope));
      expect(outcome).toBeInstanceOf(Error);
      expect(await prisma.socialAudienceAuthConnection.findUniqueOrThrow({ where: { id: auth.id } })).toMatchObject(disconnected);
      expect(await prisma.socialAudienceConnection.findFirstOrThrow()).toMatchObject({ ...disconnected, isSelected: false });
    });
  });

  it('does not restore disconnected Organic Social credentials after a deferred refresh', async () => {
    const encryptedAccessToken = tokenEncryptionService.encrypt('old');
    const auth = await prisma.organicSocialAuthConnection.create({ data: {
      ...scope, status: 'CONNECTED', provider: 'threads', externalUserId: 'fixture-threads',
      encryptedAccessToken, tokenExpiresAt: new Date('2020-01-01'),
    } });
    const connection = await prisma.organicSocialConnection.create({ data: {
      ...scope, authConnectionId: auth.id, provider: 'threads', externalAccountId: 'fixture-threads',
      externalAccountName: 'Fixture', status: 'CONNECTED', encryptedAccessToken, tokenExpiresAt: new Date('2020-01-01'),
    } });
    const entered = deferred();
    const result = deferred<{ data: { access_token: string; expires_in: number } }>();
    jest.spyOn(axios, 'get').mockImplementation((url) => {
      if (!url.includes('/refresh_access_token')) throw new Error('Unexpected provider request');
      entered.resolve();
      return result.promise;
    });
    const sync = new OrganicSocialSyncService().syncProvider(scope, 'threads').catch((error: unknown) => error);
    const started = await Promise.race([entered.promise.then(() => true), sync.then(() => false)]);
    try {
      expect(started).toBe(true);
      await new OrganicSocialAuthService().disconnectProvider(scope, 'threads');
    } finally {
      result.resolve({ data: { access_token: 'late', expires_in: 3600 } });
      await sync;
    }
    expect(await prisma.organicSocialAuthConnection.findUniqueOrThrow({ where: { id: auth.id } }))
      .toMatchObject({ status: 'DISCONNECTED', encryptedAccessToken: null });
    expect(await prisma.organicSocialConnection.findUniqueOrThrow({ where: { id: connection.id } }))
      .toMatchObject({ status: 'DISCONNECTED', encryptedAccessToken: null });
    expect(await prisma.organicSocialDailyMetric.count()).toBe(0);
  });

  it('rolls back selection if updating report configuration fails', async () => {
    const connection = await connect();
    const [first, second] = await Promise.all(['first', 'second'].map((id) =>
      prisma.adAccount.create({ data: {
        ...scope, id, platformConnectionId: connection.id, externalAccountId: id, name: id, isSelected: id === 'first',
      } })));
    await prisma.reportConfig.create({ data: { ...scope, includedAccountIds: [first.id] } });
    await prisma.$executeRaw`ALTER TABLE "ReportConfig" ADD CONSTRAINT "test_fail_selection"
      CHECK ("includedAccountIds" <> '["second"]'::jsonb)`;
    try {
      await expect(selectAccounts(scope, 'meta', [second.id])).rejects.toThrow();
    } finally {
      await prisma.$executeRaw`ALTER TABLE "ReportConfig" DROP CONSTRAINT "test_fail_selection"`;
    }
    const selected = await prisma.adAccount.findMany({ where: { isSelected: true }, select: { id: true } });
    expect(selected).toEqual([{ id: first.id }]);
  });

  it('serializes selection across platforms and keeps report scope consistent', async () => {
    const meta = await connect();
    const google = await prisma.platformConnection.create({ data: { ...scope, platform: 'GOOGLE', status: 'CONNECTED' } });
    const accounts = await Promise.all([meta, google].map((connection) => prisma.adAccount.create({
      data: { ...scope, platformConnectionId: connection.id, externalAccountId: 'fixture', name: 'Fixture' },
    })));
    const entered = deferred();
    const release = deferred();
    const barrier = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${scope.workspaceId} FOR NO KEY UPDATE`;
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const first = selectAccounts(scope, 'meta', [accounts[0].id]);
    const second = selectAccounts(scope, 'google', [accounts[1].id]);
    release.resolve();
    await Promise.all([barrier, first, second]);

    const selected = await prisma.adAccount.findMany({ where: { isSelected: true }, select: { id: true } });
    const config = await prisma.reportConfig.findFirstOrThrow();
    expect(new Set(selected.map(({ id }) => id))).toEqual(new Set(accounts.map(({ id }) => id)));
    expect(new Set(config.includedAccountIds as string[])).toEqual(new Set(accounts.map(({ id }) => id)));
    expect(new Set(config.includedPlatforms as string[])).toEqual(new Set(['GOOGLE', 'META']));
  });

  it('keeps a partial scheduled delivery due and retries only the missing channel', async () => {
    const config = await prisma.reportConfig.create({ data: { ...scope, isEnabled: true, deliveryChannels: ['TELEGRAM', 'EMAIL'] } });
    const telegram = new TelegramService();
    const email = new EmailService();
    const telegramSend = jest.spyOn(telegram, 'sendReport').mockResolvedValue({ delivered: true });
    const emailSend = jest.spyOn(email, 'sendAdPulseReportEmail').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    jest.spyOn(reportDeliveryContent, 'buildInsightDeliveryContent').mockResolvedValue({ message: 'Test brief', html: '<p>Test brief</p>' } as never);
    const reporting = new ReportingService(telegram, email);
    jest.spyOn((reporting as any).generation, 'buildReportSnapshot').mockResolvedValue({
      kind: 'scheduled_delivery', configId: config.id, workspaceId: scope.workspaceId,
      report: {
        currentRange: { start: '2026-07-14', end: '2026-07-14' }, deliveryChannels: ['telegram', 'email'],
        rows: [], metricRows: [], issues: [], summary: summarizeRows([]), currency: 'USD', timezone: 'UTC',
        provenance: { completeness: 'complete', accountScopeKeys: [], warnings: [] },
      },
    });
    const input = { scheduledAt: new Date('2026-07-15T08:00:00Z') };
    await reporting.generateReport(scope, true, input).catch(() => undefined);
    expect((await prisma.reportConfig.findUniqueOrThrow({ where: { id: config.id } })).lastDeliveredAt).toBeNull();
    expect(await prisma.scheduledReportDelivery.findMany({ orderBy: { channel: 'asc' }, select: { channel: true, status: true } }))
      .toEqual([{ channel: 'EMAIL', status: 'RETRYABLE' }, { channel: 'TELEGRAM', status: 'DELIVERED' }]);
    await prisma.scheduledReportDelivery.updateMany({
      where: { status: 'RETRYABLE' }, data: { retryAt: new Date('2020-01-01') },
    });
    await reporting.generateReport(scope, true, input);
    expect((await prisma.reportConfig.findUniqueOrThrow({ where: { id: config.id } })).lastDeliveredAt).toEqual(input.scheduledAt);
    expect(telegramSend).toHaveBeenCalledTimes(1);
    expect(emailSend).toHaveBeenCalledTimes(2);
  });

  it('does not send concurrently or retry an ambiguous channel', async () => {
    const slot = 'daily:2026-07-15';
    const entered = deferred();
    const complete = deferred<boolean>();
    const send = jest.fn(() => {
      entered.resolve();
      return complete.promise;
    });
    const first = deliverScheduledReport(scope.workspaceId, slot, new Date('2026-07-15T08:00:00Z'), ['email'], send);
    await entered.promise;
    try {
      await expect(deliverScheduledReport(scope.workspaceId, slot, new Date('2026-07-15T08:00:00Z'), ['email'], send))
        .resolves.toMatchObject({ deliveredChannels: [] });
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      complete.reject(new Error('Connection closed after dispatch'));
      await first;
    }
    await deliverScheduledReport(scope.workspaceId, slot, new Date('2026-07-15T08:00:00Z'), ['email'], send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await prisma.scheduledReportDelivery.findFirstOrThrow()).toMatchObject({
      attempts: 1, status: 'AMBIGUOUS', reason: 'confirmation_missing',
    });
  });

  it('marks an abandoned send as ambiguous after a worker crash', async () => {
    const slot = 'daily:2026-07-15';
    await prisma.scheduledReportDelivery.create({
      data: { workspaceId: scope.workspaceId, slot, channel: 'EMAIL', status: 'SENDING', attempts: 1, scheduledAt: new Date('2026-07-15T08:00:00Z'), updatedAt: new Date('2026-07-15T08:00:00Z') },
    });
    await recoverAbandonedReportDeliveries(new Date('2026-07-15T08:15:00Z'));
    const send = jest.fn().mockResolvedValue(true);
    await deliverScheduledReport(scope.workspaceId, slot, new Date('2026-07-15T08:00:00Z'), ['email'], send);
    expect(send).not.toHaveBeenCalled();
    expect(await prisma.scheduledReportDelivery.findFirstOrThrow()).toMatchObject({ status: 'AMBIGUOUS' });
  });

  it('finds unfinished channels after midnight and preserves the whole slot plan', async () => {
    const scheduledAt = new Date('2026-07-15T23:59:00Z');
    const slot = 'daily:2026-07-15';
    await deliverScheduledReport(scope.workspaceId, slot, scheduledAt, ['telegram', 'email'], async (channel) => channel === 'email');
    await prisma.scheduledReportDelivery.updateMany({
      where: { status: 'RETRYABLE' }, data: { retryAt: new Date('2026-07-16T00:14:00Z') },
    });
    const retry = (await loadScheduledReportRetries([scope.workspaceId], new Date('2026-07-16T00:15:00Z'))).get(scope.workspaceId);
    expect(retry).toMatchObject({ slot, scheduledAt, channels: expect.arrayContaining(['email', 'telegram']) });
    const send = jest.fn().mockResolvedValue(true);
    await deliverScheduledReport(scope.workspaceId, slot, scheduledAt, retry!.channels, send);
    expect(send.mock.calls).toEqual([['telegram']]);
  });

  it('rolls back a payment webhook receipt and rejects a superseded claim before applying writes', async () => {
    const integration = await prisma.paymentIntegration.create({
      data: { ...scope, provider: 'STRIPE', status: 'CONNECTED' },
    });
    const first = await claimPaymentWebhook(integration, 'event-id', 'charge.succeeded', 60_000);
    if (!first) throw new Error('Expected first claim');
    await prisma.paymentWebhookEvent.updateMany({ data: { updatedAt: new Date('2020-01-01') } });
    const second = await claimPaymentWebhook(integration, 'event-id', 'charge.succeeded', 60_000);
    if (!second) throw new Error('Expected replacement claim');

    const persist = jest.fn();
    await expect(persistClaimedPaymentWebhook(first, 'PROCESSED', persist)).rejects.toMatchObject({ statusCode: 503 });
    expect(persist).not.toHaveBeenCalled();
    await expect(persistClaimedPaymentWebhook(second, 'PROCESSED', async (tx) => {
      await tx.reportConfig.create({ data: scope });
      throw new Error('Write failed after storing receipt');
    })).rejects.toThrow('Write failed');
    expect(await prisma.reportConfig.count()).toBe(0);
    expect(await prisma.paymentWebhookEvent.findFirstOrThrow()).toMatchObject({ status: 'PROCESSING', processedAt: null });
    await persistClaimedPaymentWebhook(second, 'PROCESSED', async (tx) => tx.reportConfig.create({ data: scope }));
    expect(await claimPaymentWebhook(integration, 'event-id', 'charge.succeeded', 60_000)).toBeNull();
  });

  it('serializes mobile payment webhooks and acknowledges completed replays', async () => {
    const integration = await prisma.paymentIntegration.create({
      data: { ...scope, provider: 'GOOGLE_PLAY', status: 'CONNECTED' },
    });
    const entered = deferred();
    const complete = deferred<{ eventType: string }>();
    const ingest = jest.fn(() => {
      entered.resolve();
      return complete.promise;
    });
    const first = processMobilePaymentWebhook(integration, 'event-id', 'purchase', ingest);
    await entered.promise;
    try {
      await expect(processMobilePaymentWebhook(integration, 'event-id', 'purchase', ingest)).rejects.toMatchObject({ statusCode: 503 });
    } finally {
      complete.resolve({ eventType: 'purchase' });
      await first;
    }
    await expect(processMobilePaymentWebhook(integration, 'event-id', 'purchase', ingest)).resolves.toMatchObject({ duplicate: true });
    expect(ingest).toHaveBeenCalledTimes(1);
  });

  it('does not replace credits after another worker completes the same backfill', async () => {
    const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId: scope.workspaceId } });
    const purchase = await prisma.adPulsePurchase.create({ data: {
      workspaceId: scope.workspaceId, profileId: profile.id, provider: 'fixture', purchaseKind: 'one_time',
      externalId: 'purchase', amount: 10, currency: 'USD', occurredAt: new Date('2026-07-15'),
    } });
    const read = prisma.adPulsePurchase.findMany.bind(prisma.adPulsePurchase);
    const entered = deferred();
    const resume = deferred();
    jest.spyOn(prisma.adPulsePurchase, 'findMany').mockImplementationOnce((async (args) => {
      const rows = await read(args);
      entered.resolve();
      await resume.promise;
      return rows;
    }) as typeof prisma.adPulsePurchase.findMany);

    const service = new PurchaseAttributionBackfillService();
    const slow = service.backfillPurchaseAttributionCredits();
    await entered.promise;
    try {
      await service.backfillPurchaseAttributionCredits();
      await prisma.adPulsePurchase.update({
        where: { id: purchase.id }, data: { attributionCreditsBackfilledAt: new Date('2026-07-16') },
      });
    } finally {
      resume.resolve();
    }
    await slow;
    expect((await prisma.adPulsePurchase.findUniqueOrThrow({ where: { id: purchase.id } })).attributionCreditsBackfilledAt)
      .toEqual(new Date('2026-07-16'));
  });
});
