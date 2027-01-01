import prisma from '../../lib/database';
import type { Request, Response } from 'express';
import { AdAccountsService } from './adAccounts/adAccountsService';
import { ChangeMarkerService } from './insights/changeMarkers/changeMarkerService';
import { InsightsService } from './insights/service';
import { AudienceGrowthVsSpendService } from './funnel/audienceGrowthVsSpendService';
import { CrossFunnelAttributionService } from './funnel/crossFunnelAttributionService';
import { CoreFunnelDashboardService, type CoreFunnelGroupBy } from './funnel/coreFunnelDashboardService';
import { DomainRatingService } from './domainRating/domainRatingService';
import { LiveReportMetricReader } from './funnel/coreFunnelLiveMetricDataSource';
import { ReportingService } from './reporting/reportingService';
import { adPulseSchedulerService } from './scheduling/schedulerService';
import { TelegramService } from './delivery/telegramService';
import { assertTelegramWebhookAuthorized } from './telegram/telegramWebhookAuth';
import { audienceProviderSlugs, type AudienceProviderSlug, type SpendProviderSlug } from './socialAudienceTypes';
import { paymentProviderSlugs, type PaymentProviderSlug } from './payments/paymentTypes';
import type { AdPlatformSlug } from './types';
import { logger } from '../../lib/logger';
import { getWorkspaceTenantScope } from './workspace/workspaceScope';
import { isSyntheticDemoServer } from '../../serverExtension';

const reportingService = new ReportingService();
const crossFunnelAttributionService = new CrossFunnelAttributionService();
const adAccountsService = new AdAccountsService(reportingService);
const changeMarkerService = new ChangeMarkerService((scope, date) => reportingService.generateReport(scope, false, {
  startDate: date,
  endDate: date,
  disableComparison: true,
  purpose: 'daily_snapshot',
}));
const audienceGrowthVsSpendService = new AudienceGrowthVsSpendService(
  reportingService, undefined, undefined, undefined, crossFunnelAttributionService,
);
const insightsService = new InsightsService(
  undefined, undefined, undefined, undefined,
  (scope) => reportingService.bootstrapReportHistoryIfNeeded(scope),
);
const coreFunnelDashboardService = new CoreFunnelDashboardService({
  metricReader: new LiveReportMetricReader(reportingService),
  crossFunnelReader: crossFunnelAttributionService,
});
const domainRatingService = new DomainRatingService();
const telegramService = new TelegramService();

type InsightsQuery = {
  accountId?: string;
  accountIds?: string[];
  accountScopeKeys?: string[];
  debug?: boolean;
  endDate?: string;
  forceFresh?: boolean;
  limit?: number;
  platform?: string;
  startDate?: string;
};

type AudienceGrowthVsSpendQuery = {
  adAccountIds?: string[];
  aggregateAudience: boolean;
  aggregateSpend: boolean;
  audienceMetric: 'growth' | 'total';
  audienceProviders: AudienceProviderSlug[];
  audienceScopeMode: 'auto' | 'all' | 'custom';
  audienceSourceIds?: string[];
  campaignIds?: string[];
  dateFrom: string;
  dateTo: string;
  groupBy: 'day';
  paymentProviders: PaymentProviderSlug[];
  spendProviders: SpendProviderSlug[];
};

const coreFunnelPlatformValues = new Set<AdPlatformSlug>(['meta', 'google', 'tiktok', 'linkedin', 'reddit']);
const coreFunnelAudienceProviderValues = new Set<AudienceProviderSlug>(audienceProviderSlugs);
const coreFunnelPaymentProviderValues = new Set<PaymentProviderSlug>(paymentProviderSlugs);

function readStringArrayQuery(value: unknown) {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim());
  }

  return typeof value === 'string' && value.trim() ? [value.trim()] : undefined;
}

function readTypedQueryList<T extends string>(value: unknown, allowedValues: Set<T>) {
  return (readStringArrayQuery(value) || []).filter((item): item is T => allowedValues.has(item as T));
}

function withReadOnlyWorkspaceOptions<T extends Record<string, unknown> | undefined>(req: Request, input: T) {
  const canPersistReadState = req.workspace?.canWrite !== false;

  return {
    ...(input || {}),
    allowReadMaintenance: canPersistReadState,
    createConfigIfMissing: canPersistReadState,
    persistSnapshot: canPersistReadState,
  } as (T extends undefined ? Record<string, unknown> : T) & {
    allowReadMaintenance: boolean;
    createConfigIfMissing: boolean;
    persistSnapshot: boolean;
  };
}

export async function getDashboard(req: Request, res: Response): Promise<void> {
  res.json(await adAccountsService.getDashboardOverview(getWorkspaceTenantScope(req), req.workspace || null));
}

export async function getCoreFunnelDashboard(req: Request, res: Response): Promise<void> {
  const platform = typeof req.query.platform === 'string' && coreFunnelPlatformValues.has(req.query.platform as AdPlatformSlug)
    ? req.query.platform as AdPlatformSlug
    : undefined;
  const readOptions = withReadOnlyWorkspaceOptions(req, {});

  res.json(await coreFunnelDashboardService.getDashboard(getWorkspaceTenantScope(req), {
    startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
    endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
    groupBy: typeof req.query.groupBy === 'string' ? req.query.groupBy as CoreFunnelGroupBy : undefined,
    comparisonMode: typeof req.query.comparisonMode === 'string' ? req.query.comparisonMode as 'previousPeriod' | 'previousDay' | 'none' : undefined,
    platform,
    platforms: readTypedQueryList(req.query.platforms, coreFunnelPlatformValues),
    accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
    accountIds: readStringArrayQuery(req.query.accountIds),
    accountScopeKeys: readStringArrayQuery(req.query.accountScopeKeys),
    audienceProviders: readTypedQueryList(req.query.audienceProviders, coreFunnelAudienceProviderValues),
    audienceSourceIds: readStringArrayQuery(req.query.audienceSourceIds),
    paymentProviders: readTypedQueryList(req.query.paymentProviders, coreFunnelPaymentProviderValues),
    allowReadMaintenance: readOptions.allowReadMaintenance,
    createConfigIfMissing: readOptions.createConfigIfMissing,
  }));
}

export async function listChangeMarkers(req: Request, res: Response): Promise<void> {
  res.json(await changeMarkerService.list(getWorkspaceTenantScope(req), {
    startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
    endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
    accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
    platform: typeof req.query.platform === 'string' ? req.query.platform as AdPlatformSlug : undefined,
    campaignId: typeof req.query.campaignId === 'string' ? req.query.campaignId : undefined,
    includeEvaluation: req.query.includeEvaluation === 'true',
    allowReadMaintenance: req.workspace?.canWrite !== false,
  }));
}

export async function listChangeMarkerCampaigns(req: Request, res: Response): Promise<void> {
  res.json(await changeMarkerService.listKnownCampaigns(getWorkspaceTenantScope(req)));
}

export async function createChangeMarker(req: Request, res: Response): Promise<void> {
  res.status(201).json(await changeMarkerService.create(getWorkspaceTenantScope(req), req.body, { includeEvaluation: true, allowReadMaintenance: req.workspace?.canWrite !== false }));
}

export async function updateChangeMarker(req: Request, res: Response): Promise<void> {
  res.json(await changeMarkerService.update(getWorkspaceTenantScope(req), req.params.markerId, req.body, { includeEvaluation: true, allowReadMaintenance: req.workspace?.canWrite !== false }));
}

export async function deleteChangeMarker(req: Request, res: Response): Promise<void> {
  await changeMarkerService.remove(getWorkspaceTenantScope(req), req.params.markerId);
  res.status(204).send();
}

export async function getInsights(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as InsightsQuery;
  const debug = req.user?.isStaff === true && query.debug === true;
  // All visitors of a demo read one database. What one of them looks at must not become a stored answer for the others,
  // and must not fill in a missing day either.
  const canKeepWhatItReads = req.workspace?.canWrite !== false && !isSyntheticDemoServer();

  res.json(
    await insightsService.getDailyInsights(getWorkspaceTenantScope(req), {
      startDate: query.startDate,
      endDate: query.endDate,
      accountId: query.accountId,
      accountIds: query.accountIds,
      ...(query.accountScopeKeys ? { accountScopeKeys: query.accountScopeKeys } : {}),
      platform: query.platform,
      limit: query.limit,
      debug,
      forceFresh: query.forceFresh === true,
      allowReadMaintenance: canKeepWhatItReads,
      persistSnapshot: canKeepWhatItReads,
    }),
  );
}

export async function getIntegrations(req: Request, res: Response): Promise<void> {
  res.json(await adAccountsService.listIntegrations(getWorkspaceTenantScope(req), {
    allowReadMaintenance: req.workspace?.canWrite !== false,
  }));
}

export async function getAudienceGrowthVsSpend(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as AudienceGrowthVsSpendQuery;

  res.json(await audienceGrowthVsSpendService.getComparison(getWorkspaceTenantScope(req), {
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    spendProviders: query.spendProviders,
    adAccountIds: query.adAccountIds,
    campaignIds: query.campaignIds,
    createConfigIfMissing: req.workspace?.canWrite !== false,
    allowReadMaintenance: req.workspace?.canWrite !== false,
    audienceProviders: query.audienceProviders,
    audienceSourceIds: query.audienceSourceIds,
    audienceScopeMode: query.audienceScopeMode,
    paymentProviders: query.paymentProviders,
    audienceMetric: query.audienceMetric,
    groupBy: query.groupBy,
    aggregateSpend: query.aggregateSpend,
    aggregateAudience: query.aggregateAudience,
  }));
}

export async function getDomainRatingReport(req: Request, res: Response): Promise<void> {
  res.json(await domainRatingService.getWorkspaceDomainRatingReport(req.workspace!.id, {
    startDate: String(req.query.startDate),
    endDate: String(req.query.endDate),
  }));
}

export async function startIntegration(req: Request, res: Response): Promise<void> {
  const result = await adAccountsService.startPlatformConnection(
    getWorkspaceTenantScope(req),
    req.params.platform,
    req.body.redirectUri,
  );
  res.json(result);
}

export async function completeIntegration(req: Request, res: Response): Promise<void> {
  const result = await adAccountsService.completePlatformConnection(
    getWorkspaceTenantScope(req),
    req.params.platform,
    req.body.code,
    req.body.redirectUri,
    req.body.state,
  );
  res.json(result);
}

export async function disconnectIntegration(req: Request, res: Response): Promise<void> {
  res.json(await adAccountsService.disconnectPlatform(getWorkspaceTenantScope(req), req.params.platform));
}

export async function syncIntegrationAccounts(req: Request, res: Response): Promise<void> {
  res.json(await adAccountsService.syncPlatformAccounts(getWorkspaceTenantScope(req), req.params.platform));
}

export async function selectIntegrationAccounts(req: Request, res: Response): Promise<void> {
  res.json(await adAccountsService.selectAccounts(getWorkspaceTenantScope(req), req.params.platform, req.body.accountIds));
}

export async function getReportConfig(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getConfig(getWorkspaceTenantScope(req), { createIfMissing: req.workspace?.canWrite !== false }));
}

export async function updateReportConfig(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.updateConfig(getWorkspaceTenantScope(req), req.body));
}

export async function getReportAdStatus(req: Request, res: Response): Promise<void> {
  const { workspaceId, userId } = getWorkspaceTenantScope(req);
  const accounts = await prisma.adAccount.findMany({
    where: {
      workspaceId, userId, isSelected: true, status: 'ACTIVE',
      platformConnection: { status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] } },
    },
    select: { platformConnection: { select: { lastSyncedAt: true } } },
  });
  const lastSyncedAt = accounts.reduce<string | null>((latest, { platformConnection }) => {
    const syncedAt = platformConnection.lastSyncedAt?.toISOString();
    return syncedAt && (!latest || syncedAt > latest) ? syncedAt : latest;
  }, null);
  res.json({ selectedAccountCount: accounts.length, lastSyncedAt });
}

export async function listReportRuns(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.listRuns(getWorkspaceTenantScope(req)));
}

export async function getLatestReport(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getLatestRun(getWorkspaceTenantScope(req)));
}

export async function getReportRun(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getRun(getWorkspaceTenantScope(req), req.params.runId));
}

export async function previewReport(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.generateReport(getWorkspaceTenantScope(req), false, req.body));
}

export async function getReportTrend(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getReportTrend(getWorkspaceTenantScope(req), withReadOnlyWorkspaceOptions(req, req.body)));
}

export async function getReportHourly(req: Request, res: Response): Promise<void> {
  const tenantScope = getWorkspaceTenantScope(req);
  const requestContext = {
    requestId: req.requestId,
    userId: tenantScope.userId,
    workspaceId: tenantScope.workspaceId,
    requestedReportPeriod: req.body?.reportPeriod || null,
    startDate: req.body?.startDate || null,
    endDate: req.body?.endDate || null,
    platform: req.body?.platform || null,
    accountId: req.body?.accountId || null,
    status: req.body?.status || null,
  };

  logger.info('report_hourly_request_started', requestContext);

  try {
    const result = await reportingService.getReportHourly(tenantScope, withReadOnlyWorkspaceOptions(req, req.body));
    logger.info('report_hourly_request_succeeded', {
      ...requestContext,
      availabilityStatus: result.availability.status,
      cellsCount: result.cells.length,
      failedPlatforms: result.availability.failedPlatforms,
      unsupportedPlatforms: result.unsupportedPlatforms,
      warningCount: result.warnings?.length || 0,
    });
    res.json(result);
  } catch (error) {
    logger.error('report_hourly_request_failed', {
      ...requestContext,
      error,
    });
    throw error;
  }
}

export async function getReportSummary(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getReportSummary(getWorkspaceTenantScope(req), withReadOnlyWorkspaceOptions(req, req.body)));
}

export async function getReportDistribution(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getReportDistribution(getWorkspaceTenantScope(req), withReadOnlyWorkspaceOptions(req, req.body)));
}

export async function getReportConversionBreakdown(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getReportConversionBreakdown(getWorkspaceTenantScope(req), withReadOnlyWorkspaceOptions(req, req.body)));
}

export async function getReportBreakdown(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.getReportBreakdown(getWorkspaceTenantScope(req), withReadOnlyWorkspaceOptions(req, req.body)));
}

export async function sendReportNow(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.generateReport(getWorkspaceTenantScope(req), true, req.body));
}

export async function resendLatestReport(req: Request, res: Response): Promise<void> {
  res.json(await reportingService.resendLatestRun(getWorkspaceTenantScope(req)));
}

export async function exportReportCsv(req: Request, res: Response): Promise<void> {
  const csv = await reportingService.exportRunCsv(getWorkspaceTenantScope(req), req.params.runId);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ad-pulse-${req.params.runId}.csv"`);
  res.send(csv);
}

export async function connectTelegram(req: Request, res: Response): Promise<void> {
  res.json(await telegramService.createConnectLink(getWorkspaceTenantScope(req)));
}

export async function updateTelegram(req: Request, res: Response): Promise<void> {
  res.json(await telegramService.setEnabled(getWorkspaceTenantScope(req), req.body.isEnabled));
}

export async function testTelegram(req: Request, res: Response): Promise<void> {
  res.json(await telegramService.sendTestMessage(getWorkspaceTenantScope(req)));
}

export async function telegramWebhook(req: Request, res: Response): Promise<void> {
  assertTelegramWebhookAuthorized(req);

  res.json(await telegramService.handleWebhook(req.body, {
    onManualReportRequest: async ({ userId, workspaceId, reportPeriod }) => {
      await reportingService.sendTelegramOnDemandReport({ userId, workspaceId }, reportPeriod);
    },
  }));
}

export async function runScheduler(req: Request, res: Response): Promise<void> {
  res.json(await adPulseSchedulerService.runForWorkspace(req.workspace!));
}
