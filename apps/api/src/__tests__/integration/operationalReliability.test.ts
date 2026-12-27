import { PrismaPg } from '@prisma/adapter-pg';
import prisma from '../../lib/database';
import { PrismaClient } from '../../generated/prisma/client';
import { adPulseEventStoreService } from '../../modules/adPulse/events/eventStoreService';
import { CollectionStateStore } from '../../modules/adPulse/history/collectionState';
import type { CollectionRunOptions } from '../../modules/adPulse/history/collectionState';
import { AdPulseHistorySyncSchedulerService, scheduledCollectionDay } from '../../modules/adPulse/scheduling/historySyncSchedulerService';
import { PaymentReportingService } from '../../modules/adPulse/payments/paymentReportingService';
import { commitWithLease, runWithSchedulerLock, SchedulerLockLostError, schedulerLockKeys } from '../../lib/schedulerLock';
import { SmartLinkPagesService } from '../../modules/adPulse/smartLinks/smartLinkPagesService';
import { canonicalAttributionService } from '../../modules/adPulse/attribution/attributionService';

const scope = { userId: 'operations-owner', workspaceId: 'operations-workspace' };
const tenant = { tenantId: scope.userId, workspaceId: scope.workspaceId };
const lockName = (key: number) => `ad-pulse:${key}`;

let peer: PrismaClient;
beforeAll(() => { peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) }); });
afterAll(() => peer.$disconnect());

beforeEach(async () => {
  await prisma.user.create({ data: { id: scope.userId, name: 'Owner', preferredCurrency: 'EUR' } });
  await prisma.workspace.create({ data: { id: scope.workspaceId, name: 'Operations', ownerUserId: scope.userId, complimentaryAccessUntil: new Date('2099-01-01') } });
});

/** The first worker still believes in its lease: its heartbeat runs once a minute, and nothing has aborted it. */
async function takeOver(lockKey: number, work: () => Promise<unknown>) {
  await peer.adPulseSchedulerLock.update({ where: { name: lockName(lockKey) }, data: { expiresAt: new Date(0) } });
  await runWithSchedulerLock(lockKey, work, peer);
}

describe('a worker that lost its lease', () => {
  const buy = async (amount: number) => adPulseEventStoreService.recordPurchase({
    ...tenant, analyticsAnonymousId: 'buyer', provider: 'stripe', purchaseKind: 'one_time', externalId: 'order-1', amount, currency: 'EUR',
    occurredAt: new Date(Date.now() - 3_600_000), sourceApp: 'stripe',
  });
  const attribute = (signal?: AbortSignal) => canonicalAttributionService.processPendingConversions({
    projectId: scope.userId, workspaceId: scope.workspaceId, attributionModels: ['last_click', 'last_touch'], signal,
  });

  it('cannot replace the attribution of the worker that took over', async () => {
    await buy(100);
    const stale = Promise.withResolvers<void>();
    const staleRead = Promise.withResolvers<void>();
    let staleSignal: AbortSignal | undefined;

    const first = runWithSchedulerLock(schedulerLockKeys.attribution, async (signal) => {
      staleSignal = signal;
      staleRead.resolve();
      await stale.promise;
      return attribute(signal);
    }).catch((error: unknown) => error);
    await staleRead.promise;

    await takeOver(schedulerLockKeys.attribution, () => attribute());
    const written = () => prisma.attributedConversion.findMany({ orderBy: { attributionModel: 'asc' } });
    const current = await written();
    expect(current).toHaveLength(2);
    // Something is left for the stale worker to write.
    await prisma.attributedConversion.deleteMany({ where: { attributionModel: 'last_click' } });
    const beforeStale = await written();

    stale.resolve();
    expect(await first).toBeInstanceOf(SchedulerLockLostError);
    expect(staleSignal!.aborted).toBe(false);
    expect(await written()).toEqual(beforeStale);
  });

  it('makes a takeover wait for a commit that has already started', async () => {
    const inside = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const order: string[] = [];
    const first = runWithSchedulerLock(schedulerLockKeys.historySync, () => commitWithLease(prisma, async (tx) => {
      await tx.user.update({ where: { id: scope.userId }, data: { name: 'First worker' } });
      inside.resolve();
      await finish.promise;
      order.push('first commit');
    }));
    await inside.promise;

    const takeover = peer.adPulseSchedulerLock.update({ where: { name: lockName(schedulerLockKeys.historySync) }, data: { ownerId: 'second' } })
      .then(() => { order.push('takeover'); });
    // PostgreSQL itself reports that the takeover is waiting, so no sleep decides the result.
    for (;;) {
      const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>`
        SELECT COUNT(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%AdPulseSchedulerLock%'`;
      if (row!.waiting > 0) break;
    }
    finish.resolve();
    await Promise.all([first, takeover]);
    expect(order).toEqual(['first commit', 'takeover']);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: scope.userId } })).name).toBe('First worker');
  });

  it('writes an unchanged attribution result only once', async () => {
    await buy(100);
    await attribute();
    const stamps = async () => (await prisma.attributedConversion.findMany({ orderBy: { id: 'asc' } })).map(({ id, updatedAt }) => [id, updatedAt.getTime()]);
    const first = await stamps();
    await attribute();
    expect(await stamps()).toEqual(first);
    await prisma.adPulsePurchase.updateMany({ data: { amount: 80 } });
    await attribute();
    expect((await prisma.attributedConversion.findMany()).map(({ revenueAmount }) => Number(revenueAmount))).toEqual([80, 80]);
  });
});

describe('durable daily collection', () => {
  const day = () => new Date(`${scheduledCollectionDay(new Date())}T00:00:00Z`);
  const row = (stage: string) => prisma.adPulseCollectionState.findUniqueOrThrow({ where: { stage_scheduledFor: { stage, scheduledFor: day() } } });

  function replica(client: PrismaClient | typeof prisma, ads: (options: CollectionRunOptions) => Promise<string[]>) {
    const audience = jest.fn(async () => ['audience']);
    const payments = jest.fn(async () => ['workspace']);
    const collectAds = jest.fn(ads);
    const service = new AdPulseHistorySyncSchedulerService(
      { syncRecentForAll: async (_signal: AbortSignal, options: CollectionRunOptions) => ({ processedAccountIds: await collectAds(options), checkpointAgeMs: 0 }) } as any,
      { syncRecentMetricsForAll: audience } as any,
      { getRollingDays: () => 30, aggregateRecentForAll: payments } as any,
      (key, task) => runWithSchedulerLock(key, task, client as any),
      new CollectionStateStore(client as typeof prisma),
    );
    return { audience, payments, collectAds, poll: async () => { service.start(); await service.stop(); } };
  }

  it('keeps an incomplete result across a restart and collects only what is missing', async () => {
    const before = replica(prisma, async (options) => {
      options.onIncomplete!('account-2', Object.assign(new Error('secret-token-in-message'), { response: { status: 503 } }));
      return ['account-1'];
    });
    await before.poll();
    const incomplete = await row('ads');
    expect(incomplete).toMatchObject({ status: 'INCOMPLETE', attempts: 1, completeCount: 1, pendingTargetIds: ['account-2'], completedAt: null });
    expect(JSON.stringify(incomplete)).not.toContain('secret-token');
    expect(await row('payments')).toMatchObject({ status: 'COMPLETE', attempts: 1 });

    const restarted = replica(peer, async () => ['account-2']);
    await restarted.poll();
    expect(restarted.collectAds).not.toHaveBeenCalled();

    await prisma.adPulseCollectionState.updateMany({ where: { stage: 'ads' }, data: { nextAttemptAt: new Date(0) } });
    await restarted.poll();
    expect(restarted.collectAds).toHaveBeenCalledWith(expect.objectContaining({ onlyIds: ['account-2'] }));
    expect(restarted.audience).not.toHaveBeenCalled();
    expect(await row('ads')).toMatchObject({ status: 'COMPLETE', attempts: 2, pendingTargetIds: [], lastErrorCode: null, nextAttemptAt: null });
  });

  it('runs a scheduled day once when two replicas poll at the same time', async () => {
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const first = replica(prisma, async () => { entered.resolve(); await finish.promise; return ['account-1']; });
    const second = replica(peer, async () => ['account-1']);
    const running = first.poll();
    await entered.promise;
    await second.poll();
    finish.resolve();
    await running;
    await second.poll();
    expect(first.collectAds).toHaveBeenCalledTimes(1);
    expect(second.collectAds).not.toHaveBeenCalled();
  });

  it('repeats a stage whose process died, and refuses the outcome of the dead process', async () => {
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const paused = replica(prisma, async () => { entered.resolve(); await finish.promise; return ['stale-1', 'stale-2']; });
    const running = paused.poll();
    await entered.promise;
    expect(await row('ads')).toMatchObject({ status: 'RUNNING', attempts: 1 });

    await peer.adPulseSchedulerLock.update({ where: { name: lockName(schedulerLockKeys.historySync) }, data: { expiresAt: new Date(0) } });
    await replica(peer, async () => ['account-1']).poll();
    const completed = await row('ads');
    expect(completed).toMatchObject({ status: 'COMPLETE', attempts: 2, completeCount: 1 });

    finish.resolve();
    await running;
    expect(await row('ads')).toEqual(completed);
  });
});

describe('analytics over many rows', () => {
  it('adds Smart Link visits, starts and sales the same way for every kind of credit', async () => {
    const page = await prisma.smartLinkPage.create({ data: { ...scope, name: 'Launch', slug: 'launch' } });
    const other = await prisma.smartLinkPage.create({ data: { ...scope, name: 'Other', slug: 'other' } });
    const createVariant = (pageId: string, name: string) => prisma.smartLinkPageVariant.create({ data: { ...scope, pageId, name, contentJson: [] } });
    const variant = await createVariant(page.id, 'Main');
    const second = await createVariant(page.id, 'Second');
    const otherVariant = await createVariant(other.id, 'Elsewhere');
    const createCta = (label: string, type: 'TELEGRAM_BOT' | 'EXTERNAL_URL') => prisma.smartLinkPageCta.create({ data: {
      ...scope, pageId: page.id, variantId: variant.id, label, type, destinationUrl: 'https://example.test',
    } });
    const telegram = await createCta('Telegram', 'TELEGRAM_BOT');
    const messenger = await createCta('Messenger', 'EXTERNAL_URL');
    const profile = await prisma.adPulseIdentityProfile.create({ data: { workspaceId: scope.workspaceId } });
    const touch = (id: string) => prisma.adPulseAttributionTouch.create({ data: {
      id, ...tenant, profileId: profile.id, sourceApp: 'smart_link', sourceType: 'visit', fingerprint: id, occurredAt: new Date('2026-04-06T12:00:00Z'),
    } });
    for (const id of ['visit-touch', 'token-touch', 'second-touch', 'other-touch', 'legacy-touch']) await touch(id);
    const visit = (visitorId: string, variantId: string, pageId: string, data: object = {}) => prisma.smartLinkPageVisit.create({ data: {
      ...scope, pageId, variantId, visitorId, url: 'https://example.test', ...data,
    } });
    await visit('one', variant.id, page.id, { attributionTouchId: 'visit-touch', utmSource: 'google', utmCampaign: 'spring', device: ' Mobile ' });
    await visit('two', second.id, page.id, { attributionTouchId: 'second-touch', utmSource: '', userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0)' });
    await visit('three', variant.id, page.id, { attributionTouchId: 'legacy-touch', utmSource: 'google' });
    await visit('four', otherVariant.id, other.id, { attributionTouchId: 'other-touch' });
    const token = (id: string, ctaId: string, status: 'ACTIVE' | 'CONSUMED', data: object = {}) => prisma.smartLinkTrackingToken.create({ data: {
      token: id, ...scope, pageId: page.id, variantId: variant.id, ctaId, status, ...data,
    } });
    await token('a', telegram.id, 'CONSUMED', { attributionTouchId: 'token-touch' });
    await token('b', messenger.id, 'CONSUMED', { metadata: { destinationProvider: 'facebook_messenger' } });
    await token('c', messenger.id, 'CONSUMED', { metadata: { destinationProvider: 5 } });
    await token('d', telegram.id, 'ACTIVE');
    await prisma.smartLinkPageCtaClick.create({ data: { ...scope, pageId: page.id, variantId: variant.id, ctaId: telegram.id, destinationUrl: 'https://example.test' } });

    const sale = async (id: string, amount: number, touchpointId: string | null, credits: Array<[string | null, string]>, model = 'last_touch') => {
      const event = await prisma.adPulseEvent.create({ data: { ...tenant, profileId: profile.id, type: 'purchase', domain: 'payment', sourceApp: 'stripe', occurredAt: new Date('2026-04-07T12:00:00Z'), dedupeKey: `${id}-${model}` } });
      await prisma.attributedConversion.create({ data: {
        projectId: scope.userId, workspaceId: scope.workspaceId, userId: profile.id, conversionEventId: event.id, revenueAmount: amount, currency: 'EUR',
        attributionModel: model, attributionModelVersion: 'v2', source: 'smart_link', touchpointId, conversionTime: event.occurredAt, attributionWindowDays: 30,
        credits: { create: credits.map(([creditTouch, share], position) => ({ position, touchpointId: creditTouch, source: 'smart_link', share, revenueAmount: amount })) },
      } });
    };
    await sale('split', 100, 'visit-touch', [['visit-touch', '0.333333333333'], ['other-touch', '0.333333333333'], ['token-touch', '0.333333333334']]);
    await sale('second', 50, 'second-touch', [['second-touch', '1']]);
    await sale('legacy', 7, 'legacy-touch', []);
    await sale('elsewhere', 999, 'other-touch', [['other-touch', '1']]);
    await sale('linear', 20, 'token-touch', [['token-touch', '1']], 'linear');

    const result = await new SmartLinkPagesService().getPageAnalytics(scope as any, page.id);
    expect(result.summary).toEqual(expect.objectContaining({ visits: 3, clicks: 1, messagingStarts: 2, telegramStarts: 1, payments: 4, revenue: 123.67 }));
    expect(result.byVariant.map(({ label, visits, clicks, payments, revenue }) => [label, visits, clicks, payments, revenue])).toEqual([['Main', 2, 1, 2, 73.67], ['Second', 1, 0, 1, 50]]);
    expect(result.byCta.map(({ label, messagingStarts, telegramStarts, payments, revenue }) => [label, messagingStarts, telegramStarts, payments, revenue])).toEqual([['Telegram', 1, 1, 1, 33.33], ['Messenger', 1, 0, 0, 0]]);
    expect(result.byUtmSource).toEqual([{ label: 'google', visits: 2 }, { label: 'Direct / unknown', visits: 1 }]);
    expect(result.byUtmCampaign).toEqual([{ label: 'Unlabeled campaign', visits: 2 }, { label: 'spring', visits: 1 }]);
    expect(result.byDevice).toEqual([{ label: 'mobile', events: 1 }, { label: 'tablet', events: 1 }, { label: 'unknown', events: 1 }]);
    expect(result.attributionModels).toEqual([{ model: 'last_touch', payments: 3, revenue: 123.67 }, { model: 'linear', payments: 1, revenue: 20 }]);
  });

  it('counts every payment and refund once across pages, also when their times are equal', async () => {
    const integration = await prisma.paymentIntegration.create({ data: { ...scope, provider: 'STRIPE', status: 'CONNECTED' } });
    // 12,000 payments share four timestamps, so most page boundaries fall inside a tie.
    await prisma.$executeRaw`
      INSERT INTO "PaymentRecord" ("id", "userId", "workspaceId", "paymentIntegrationId", "provider", "paymentKind", "externalPaymentId", "amount", "currency", "occurredAt", "externalCustomerId", "productName", "updatedAt")
      SELECT 'payment-' || n, ${scope.userId}, ${scope.workspaceId}, ${integration.id}, 'stripe', 'one_time', 'external-' || n, 1.11, 'EUR',
        '2026-04-07T10:00:00Z'::timestamp + (n % 4) * interval '1 hour', 'buyer-' || (n % 700), 'Course', now()
      FROM generate_series(1, 12000) AS n`;
    await prisma.$executeRaw`
      INSERT INTO "PaymentRefund" ("id", "userId", "workspaceId", "paymentIntegrationId", "provider", "externalRefundId", "externalPaymentId", "amount", "currency", "occurredAt", "state", "updatedAt")
      SELECT 'refund-' || n, ${scope.userId}, ${scope.workspaceId}, ${integration.id}, 'stripe', 'refund-' || n, 'external-' || n, 1, 'EUR', '2026-04-07T18:00:00Z', 'SETTLED', now()
      FROM generate_series(1, 6000) AS n`;
    const service = new PaymentReportingService();
    const range = { startDate: '2026-04-07', endDate: '2026-04-07' };

    const report = await service.getPaymentsReport(scope, range);
    expect(report.summary).toMatchObject({ grossReceived: 13_320, refunds: 6_000, netReceived: 7_320, paymentCount: 12_000, refundCount: 6_000, uniquePayerCount: 700 });
    expect(report.sourceBreakdown).toEqual([expect.objectContaining({ label: 'Course', grossReceived: 13_320, refunds: 6_000 })]);
    const daily = await service.getDailyPaymentRows(scope, range);
    expect(daily.rows).toEqual([expect.objectContaining({ grossAmount: 13_320, refundAmount: 6_000, paymentCount: 12_000, refundCount: 6_000 })]);
  });
});
