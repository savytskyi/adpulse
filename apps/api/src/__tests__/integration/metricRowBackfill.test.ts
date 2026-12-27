import prisma from '../../lib/database';
import { ReportMetricBackfillService } from '../../modules/adPulse/reportData/metricRowBackfillService';
import * as credentials from '../../modules/adPulse/adAccounts/platformCredentialRefresh';
import * as providers from '../../modules/adPulse/providers';

it('rebuilds metric rows from the stored campaign rows when the ad account is no longer connected', async () => {
  const user = await prisma.user.create({ data: { name: 'Owner', email: 'backfill@example.test' } });
  const workspace = await prisma.workspace.create({ data: { ownerUserId: user.id, name: 'Backfill' } });
  const run = await prisma.reportRun.create({ data: {
    userId: user.id, workspaceId: workspace.id, status: 'SUCCESS', summary: { currency: 'USD' },
    periodStart: new Date('2026-04-08T00:00:00.000Z'), periodEnd: new Date('2026-04-08T23:59:59.999Z'),
    campaignRows: { create: {
      workspaceId: workspace.id, platform: 'META', accountId: 'act_1', accountName: 'Account', campaignId: 'campaign-1', campaignName: 'Campaign',
      status: 'ACTIVE', startDate: new Date('2026-04-01T00:00:00.000Z'), endDate: new Date('2026-04-30T23:59:59.999Z'),
      spend: 12.5, impressions: 1000, clicks: 10, ctr: 1, cpc: 1.25, cpm: 12.5, conversions: 2, cpa: 6.25, revenue: 40, roas: 3.2,
    } },
  } });

  const summary = await new ReportMetricBackfillService().backfillMissingMetricRows({ runId: run.id });

  expect(summary).toMatchObject({ backfilledRuns: 1, fallbackAccounts: 1 });
  expect(await prisma.reportMetricRow.findMany({ where: { reportRunId: run.id } })).toEqual([expect.objectContaining({
    platform: 'META', campaignId: 'campaign-1', entityLevel: 'CAMPAIGN', spend: 12.5, revenue: 40,
    startDate: new Date('2026-04-01T00:00:00.000Z'), endDate: new Date('2026-04-30T23:59:59.999Z'),
  })]);
});

it('does not rebuild a report again when the provider only answers per campaign', async () => {
  const user = await prisma.user.create({ data: { name: 'Owner', email: 'coarse@example.test' } });
  const workspace = await prisma.workspace.create({ data: { ownerUserId: user.id, name: 'Coarse' } });
  const connection = await prisma.platformConnection.create({ data: {
    userId: user.id, workspaceId: workspace.id, platform: 'META', status: 'CONNECTED',
  } });
  await prisma.adAccount.create({ data: {
    userId: user.id, workspaceId: workspace.id, platformConnectionId: connection.id, externalAccountId: 'act_1', name: 'Account',
  } });
  const run = await prisma.reportRun.create({ data: {
    userId: user.id, workspaceId: workspace.id, status: 'SUCCESS', summary: {},
    periodStart: new Date('2026-04-08T00:00:00.000Z'), periodEnd: new Date('2026-04-08T23:59:59.999Z'),
    campaignRows: { create: {
      workspaceId: workspace.id, platform: 'META', accountId: 'act_1', accountName: 'Account', campaignId: 'campaign-1', campaignName: 'Campaign',
      status: 'ACTIVE', spend: 12.5, impressions: 1000, clicks: 10, ctr: 1, cpc: 1.25, cpm: 12.5, conversions: 2, cpa: 6.25, revenue: null, roas: null,
    } },
  } });
  jest.spyOn(credentials, 'refreshIfNeeded').mockResolvedValue({ platform: 'meta', credentialRevision: 0 } as never);
  jest.spyOn(providers, 'getAdsProvider').mockReturnValue({ fetchPerformanceRows: async () => [{
    platform: 'meta', accountId: '1', accountName: 'Account', entityLevel: 'campaign', entityId: 'campaign-1', entityName: 'Campaign',
    entityType: 'campaign', campaignId: 'campaign-1', campaignName: 'Campaign', status: 'ACTIVE',
    spend: 99, impressions: 1000, clicks: 10, ctr: 1, cpc: 9.9, cpm: 99, conversions: 2, cpa: 49.5, revenue: 500, roas: 5,
  }] } as never);
  const service = new ReportMetricBackfillService();

  await service.backfillMissingMetricRows({ runId: run.id });
  const second = await service.backfillMissingMetricRows({ runId: run.id });

  expect(second).toMatchObject({ backfilledRuns: 0, skippedRuns: 1 });
  expect(await prisma.reportMetricRow.findMany({ where: { reportRunId: run.id } }))
    .toEqual([expect.objectContaining({ entityType: 'campaign_degraded', spend: 12.5, revenue: null })]);
});
