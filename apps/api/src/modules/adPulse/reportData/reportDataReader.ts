import { hasNoReadableAccount } from '../reportContract/reportProvenance';
import { getDailySpendRows } from './dailySpendRows';
import type { DailySpendRow, SpendProviderSlug, SpendSourceMetadata } from '../socialAudienceTypes';
import { getProviderSignal, withProviderWorkspace } from '../../../lib/providerRequests';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import { buildDailyAcquisitionMetricEvents } from './acquisitionMetricEvents';
import { FxRateService, type FxRateResolution } from '../money/fxRateService';
import { buildConversionBreakdownSummary, convertConversionBreakdownRowsSafely } from '../adMetrics/conversionBreakdown';
import { getAdsProvider, isProviderReconnectError } from '../providers';
import { fetchCampaignTimelinePoints, fetchPerformanceTimelinePoints } from '../providers/reportProviderTimeline';
import {
  buildMissingReportAccountMessage,
  filterReportMetricRowsForRequest,
  filterReportRowsForRequest,
  filterReportingAccountsForRequest,
  isNarrowedReportRequest,
  type ReportBreakdownFilters,
  type ReportRequestFilters,
} from '../reportContract/reportRequestFilters';
import {
  buildMissingFxRateWarnings,
  buildIncompleteProviderDataWarnings,
  buildPartialLiveDataWarnings,
  buildProvisionalFxRateWarnings,
  mergeReportDataWarnings,
} from '../reportContract/reportDataWarnings';
import {
  aggregateCampaignRows,
  aggregatePerformanceMetricRows,
  buildFxRateLookups,
  convertDatedCampaignRowsSafely,
  convertDatedPerformanceMetricRowsSafely,
  type DatedCampaignReportRow,
  type DatedPerformanceMetricRow,
} from '../adMetrics/reportRowCurrency';
import {
  applyAttributedRevenueToDatedCampaignRows,
  applyAttributedRevenueToPerformanceRows,
  buildAmbiguousRevenueWarnings,
  loadAttributedRevenueCredits,
  resolveUnverifiedOwners,
  reconcileAttributedRevenue,
  sumUnassignedRevenue,
  withKnownRevenue,
  type UnassignedRevenueEntry,
} from './attributedRevenue';
import { filterReportableAccounts, isSyntheticConnection } from '../syntheticData/syntheticData';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { legacyCampaignRowsToFallbackPerformanceRows } from '../adMetrics/metricRows';
import { getPlatformDisplayName, supportedAdPlatformDbValues } from '../adMetrics/platformCatalog';
import {
  AdPlatformSlug,
  AttributedRevenueReconciliation,
  CampaignReportRow,
  ConversionBreakdownRow,
  ConversionBreakdownSummary,
  DateRange,
  PerformanceMetricRow,
  PerformanceMetricTimelinePoint,
  ProviderAdAccount,
  ProviderCompleteness,
  ReportDataWarning,
  ReportTrendResponse,
  UnconvertedAdActivity,
  platformDbToSlug,
} from '../types';
import {
  assertReportableAccountCurrencies,
  buildAccountDataQualityWarnings,
  buildProviderAccount,
  buildReconnectAccountWarnings,
  buildReportingAccountLogContext,
  buildRowDataQualityWarnings,
  requireKnownAccountCurrency,
  type ReportingAccountRecord,
  type ReportReadMaintenanceOptions,
} from './reportingAccounts';
import { listDateRangeDays } from '../reportContract/reportRanges';
import { buildProviderErrorLogContext, classifyRecoverableLiveProviderError } from '../providers/providerErrors';
import { buildUnsupportedConversionBreakdownNote, summarizeRows } from './reportSummaries';
import { markPlatformReconnectRequired, refreshIfNeeded } from '../adAccounts/platformCredentialRefresh';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type DatedConversionBreakdownRow = {
  date: string;
  sourceCurrency: string;
  row: ConversionBreakdownRow;
};

function getReportingScope(accounts: ReportingAccountRecord[]): AdPulseTenantScope {
  return {
    userId: accounts[0].userId,
    workspaceId: accounts[0].platformConnection.workspaceId,
  };
}

/** Reads selected ad accounts, provider rows, exchange rates and attributed revenue. Every report view uses it. */
export class ReportDataReader {
  constructor(readonly fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService()) {}

  async getDailySpendRows(
    scope: AdPulseTenantScope,
    input: {
      startDate: string;
      endDate: string;
      spendProviders?: SpendProviderSlug[];
      adAccountIds?: string[];
      campaignIds?: string[];
      createConfigIfMissing?: boolean;
      allowReadMaintenance?: boolean;
      allowMissingRates?: boolean;
    },
  ): Promise<{ currency: string; rows: DailySpendRow[]; sources: SpendSourceMetadata[]; warnings: ReportDataWarning[] }> {
    return getDailySpendRows(scope, input, {
      getRealReportingAccounts: (nextUserId, config) => this.getRealReportingAccounts(nextUserId, config),
      loadReconnectAccounts: async (nextUserId, config) => (await this.loadReportingAccounts(nextUserId, config)).reconnectAccounts,
      loadCampaignTimelineRowsForRange: (accounts, range, reconnectMessage, filters, options) =>
        this.loadCampaignTimelineRowsForRange(accounts, range, reconnectMessage, filters, options),
      getRatesForRows: (rows, targetCurrency, options) => this.getRatesForRows(rows, targetCurrency, options),
    });
  }

  async loadLiveAccountResponses<T>(
    accounts: ReportingAccountRecord[],
    reconnectMessage: string,
    loadForAccount: (
      context: Awaited<ReturnType<typeof refreshIfNeeded>>,
      providerAccount: ProviderAdAccount,
      account: ReportingAccountRecord,
    ) => Promise<T>,
    options: ReportReadMaintenanceOptions = {},
  ): Promise<{ values: Array<Awaited<T>>; warnings: ReportDataWarning[] }> {
    const canMaintainReadState = options.allowReadMaintenance !== false;
    const accountResults = await Promise.all(accounts.map((account) => withProviderWorkspace(account.platformConnection.workspaceId, async () => {
      let revision = account.platformConnection.credentialRevision;
      try {
        const context = await refreshIfNeeded(account.platformConnection, { allowRefresh: canMaintainReadState });
        revision = context.credentialRevision;
        return {
          kind: 'success' as const,
          value: await loadForAccount(context, buildProviderAccount(account), account),
        };
      } catch (error) {
        getProviderSignal()?.throwIfAborted();
        if (isProviderReconnectError(error)) {
          logger.warn('report_live_account_reconnect_required', {
            stage: 'report_live_read',
            outcome: 'unavailable',
            userId: account.userId,
            accountId: account.id,
            externalAccountId: account.externalAccountId,
            accountName: account.name,
            platform: platformDbToSlug[account.platformConnection.platform],
            connectionId: account.platformConnection.id,
            error,
          });
          if (canMaintainReadState) {
            await markPlatformReconnectRequired(account.platformConnection.id, revision);
          }
          return { kind: 'reconnect_required' as const, account };
        }

        const recoverableKind = classifyRecoverableLiveProviderError(error);
        if (recoverableKind) {
          logger.warn('report_live_account_recoverable_failure', {
            stage: 'report_live_read',
            outcome: 'unavailable',
            userId: account.userId,
            accountId: account.id,
            externalAccountId: account.externalAccountId,
            accountName: account.name,
            platform: platformDbToSlug[account.platformConnection.platform],
            connectionId: account.platformConnection.id,
            kind: recoverableKind,
            ...buildProviderErrorLogContext(error),
          });
          return { kind: recoverableKind, account };
        }

        logger.error('report_live_account_fetch_failed', {
            stage: 'report_live_read',
          outcome: 'failed',
          userId: account.userId,
          accountId: account.id,
          externalAccountId: account.externalAccountId,
          accountName: account.name,
          platform: platformDbToSlug[account.platformConnection.platform],
          connectionId: account.platformConnection.id,
          ...buildProviderErrorLogContext(error),
        });
        throw error;
      }
    })));

    const successfulResults: Array<Awaited<T>> = [];
    const reconnectAccounts: Array<{ accountId: string; accountName: string; platform: AdPlatformSlug }> = [];
    const providerUnavailableAccounts: Array<{ accountId: string; accountName: string; platform: AdPlatformSlug; reason: 'provider_unavailable' }> = [];

    accountResults.forEach((result) => {
      if (result.kind === 'success') {
        successfulResults.push(result.value);
        return;
      }

      if (result.kind === 'provider_unavailable') {
        providerUnavailableAccounts.push({
          accountId: result.account.externalAccountId,
          accountName: result.account.name,
          platform: platformDbToSlug[result.account.platformConnection.platform],
          reason: 'provider_unavailable',
        });
        return;
      }

      reconnectAccounts.push({
        accountId: result.account.externalAccountId,
        accountName: result.account.name,
        platform: platformDbToSlug[result.account.platformConnection.platform],
      });
    });

    if (
      successfulResults.length === 0
      && accountResults.some((result) => result.kind === 'reconnect_required')
      && !accountResults.some((result) => result.kind === 'provider_unavailable')
    ) {
      throw new BadRequestError(reconnectMessage);
    }

    return {
      values: successfulResults,
      warnings: buildPartialLiveDataWarnings([...reconnectAccounts, ...providerUnavailableAccounts]),
    };
  }

  async loadCampaignTimelineRowsForRange(
    accounts: ReportingAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    filters: ReportRequestFilters = {},
    options: ReportReadMaintenanceOptions = {},
  ): Promise<{ rows: DatedCampaignReportRow[]; warnings: ReportDataWarning[] }> {
    assertReportableAccountCurrencies(accounts);
    const canMaintainReadState = options.allowReadMaintenance !== false;

    const accountTimelinesResult = await this.loadLiveAccountResponses(accounts, reconnectMessage, async (context, providerAccount, account) => ({
      userId: account.userId,
      workspaceId: account.platformConnection.workspaceId,
      sourceCurrency: requireKnownAccountCurrency(account),
      isSynthetic: isSyntheticConnection(account.platformConnection),
      points: await fetchCampaignTimelinePoints(getAdsProvider(context.platform), context, providerAccount, range),
    }), options);

    const acquisitionMetricEvents = accountTimelinesResult.values.flatMap(({ userId, workspaceId, sourceCurrency, isSynthetic, points }) => (
      // The event store keeps what a provider reported.
      isSynthetic ? [] : buildDailyAcquisitionMetricEvents({
        userId,
        workspaceId,
        sourceCurrency,
        points,
      })));

    if (canMaintainReadState && acquisitionMetricEvents.length > 0) {
      try {
        await adPulseEventStoreService.recordEvents(acquisitionMetricEvents);
      } catch (error) {
        logger.warn('ad_metrics_event_sync_failed', {
          eventCount: acquisitionMetricEvents.length,
          dateRange: range,
          error,
        });
      }
    }

    return {
      rows: accountTimelinesResult.values.flatMap(({ sourceCurrency, points }) => points.flatMap((point) =>
        filterReportRowsForRequest(Array.isArray(point.rows) ? point.rows : [], filters).map((row) => ({
          date: point.date,
          sourceCurrency,
          row,
        })))),
      warnings: mergeReportDataWarnings(
        accountTimelinesResult.warnings,
        buildAccountDataQualityWarnings(accounts, range, options.reportingTimezone),
        buildRowDataQualityWarnings(accountTimelinesResult.values.flatMap(({ points }) => points.flatMap((point) =>
          filterReportRowsForRequest(Array.isArray(point.rows) ? point.rows : [], filters).map((row) => ({ row })),
        ))),
      ),
    };
  }

  async loadMetricTimelineRowsForRange(
    userId: string,
    accounts: ReportingAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    filters: ReportBreakdownFilters = {},
    options: ReportReadMaintenanceOptions = {},
  ): Promise<{ rows: DatedPerformanceMetricRow[]; warnings: ReportDataWarning[] }> {
    assertReportableAccountCurrencies(accounts);
    const canMaintainReadState = options.allowReadMaintenance !== false;

    const coarseAccounts: ReportingAccountRecord[] = [];
    const metricRowsResult = await this.loadLiveAccountResponses(accounts, reconnectMessage, async (context, providerAccount, account) => {
      const provider = getAdsProvider(context.platform);
      const sourceCurrency = requireKnownAccountCurrency(account);

      try {
        const points = await fetchPerformanceTimelinePoints(provider, context, providerAccount, range);
        if (points.some((point) => point.rows.length > 0)) {
          return { sourceCurrency, points };
        }

        logger.warn('report_metric_fetch_fallback', {
            stage: 'report_metric_fallback',
          outcome: 'incomplete',
          userId,
          accountId: account.id,
          platform: context.platform,
          reason: 'empty_metric_rows',
        });
      } catch (metricFetchError) {
        if (canMaintainReadState && isProviderReconnectError(metricFetchError)) {
          await markPlatformReconnectRequired(account.platformConnection.id, context.credentialRevision);
        }

        logger.warn('report_metric_fetch_fallback', {
            stage: 'report_metric_fallback',
          outcome: 'incomplete',
          userId,
          accountId: account.id,
          platform: context.platform,
          error: metricFetchError,
        });
        coarseAccounts.push(account);
      }

      const campaignPoints = await fetchCampaignTimelinePoints(provider, context, providerAccount, range);

      return {
        sourceCurrency,
        points: campaignPoints.map((point) => ({
          date: point.date,
          rows: legacyCampaignRowsToFallbackPerformanceRows(point.rows),
        } satisfies PerformanceMetricTimelinePoint)),
      };
    }, options);

    return {
      rows: metricRowsResult.values.flatMap(({ sourceCurrency, points }) => points.flatMap((point) =>
        filterReportMetricRowsForRequest(Array.isArray(point.rows) ? point.rows : [], filters).map((row) => ({
          date: point.date,
          sourceCurrency,
          row,
        })))),
      warnings: mergeReportDataWarnings(
        metricRowsResult.warnings,
        // An account whose fallback failed too is already reported as unavailable.
        buildIncompleteProviderDataWarnings(coarseAccounts.filter((account) => !hasNoReadableAccount([account], metricRowsResult.warnings)).map((account) => ({
          ...buildReportingAccountLogContext(account),
          dataQualityFlags: ['incomplete_retrieval'],
        }))),
        buildAccountDataQualityWarnings(accounts, range, options.reportingTimezone),
        buildRowDataQualityWarnings(metricRowsResult.values.flatMap(({ points }) => points.flatMap((point) =>
          filterReportMetricRowsForRequest(Array.isArray(point.rows) ? point.rows : [], filters).map((row) => ({ row })),
        ))),
      ),
    };
  }

  async getRealReportingAccounts(userId: string, config: { workspaceId: string }): Promise<ReportingAccountRecord[]> {
    return (await this.loadReportingAccounts(userId, config)).accounts;
  }

  /** Selected accounts, split into the ones that can be read and the ones that need a reconnect. */
  async loadReportingAccounts(userId: string, config: { workspaceId: string }): Promise<{
    accounts: ReportingAccountRecord[];
    reconnectAccounts: ReportingAccountRecord[];
  }> {
    if (!config.workspaceId) {
      throw new Error('Active workspace selection is required');
    }

    // Live report reads use current selected accounts; saved report scopes are applied during report generation.
    const accounts = await prisma.adAccount.findMany({
      where: {
        userId,
        workspaceId: config.workspaceId,
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: {
          platform: {
            in: supportedAdPlatformDbValues,
          },
          status: {
            in: ['CONNECTED', 'RECONNECT_REQUIRED'],
          },
        },
      },
      include: {
        platformConnection: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const reportable = filterReportableAccounts(accounts);
    return {
      accounts: reportable.filter((account) => account.platformConnection.status === 'CONNECTED'),
      reconnectAccounts: reportable.filter((account) => account.platformConnection.status === 'RECONNECT_REQUIRED'),
    };
  }

  /** Accounts for one live view. Selected accounts that cannot be read are reported, never dropped in silence. */
  async resolveRequestAccounts(
    userId: string,
    config: { workspaceId: string },
    filters: ReportRequestFilters,
    viewName: string,
  ): Promise<{ allAccounts: ReportingAccountRecord[]; filteredAccounts: ReportingAccountRecord[]; scopeWarnings: ReportDataWarning[] }> {
    const { accounts: allAccounts, reconnectAccounts } = await this.loadReportingAccounts(userId, config);
    const missingAccounts = reconnectAccounts.length > 0 ? filterReportingAccountsForRequest(reconnectAccounts, filters) : [];
    const reconnectMessage = `Reconnect your ad platform accounts before using the ${viewName}`;
    if (allAccounts.length === 0) {
      throw new BadRequestError(reconnectAccounts.length > 0
        ? reconnectMessage
        : `Select at least one connected live ad account before using the ${viewName}`);
    }

    const filteredAccounts = filterReportingAccountsForRequest(allAccounts, filters);
    if (filteredAccounts.length === 0) {
      throw new BadRequestError(missingAccounts.length > 0 ? reconnectMessage : buildMissingReportAccountMessage(filters));
    }

    assertReportableAccountCurrencies(filteredAccounts);
    return { allAccounts, filteredAccounts, scopeWarnings: buildReconnectAccountWarnings(missingAccounts) };
  }

  /** Rows without a rate have no entry in `rates`. The caller leaves them out and adds a `missing_fx_rate` warning. */
  async getRatesForRows(
    rows: Array<{ date: string; sourceCurrency: string }>,
    targetCurrency: string,
    options: { allowMissing?: boolean; allowRateOutage?: boolean; onAdFxResolution?: ReportReadMaintenanceOptions['onAdFxResolution'] } = {},
  ) {
    const provisional: FxRateResolution[] = [];
    const rates = rows.length > 0
      ? await this.fxRateService.getRates(buildFxRateLookups(rows, targetCurrency), {
          allowMissing: options.allowMissing ?? true,
          allowOutage: options.allowRateOutage,
          onProvisional: (resolution) => provisional.push(resolution),
          onResolution: options.onAdFxResolution,
        })
      : new Map<string, number>();
    return { rates, warnings: buildProvisionalFxRateWarnings(provisional) };
  }

  /** The one source of campaign money for trend points, range rows and saved reports. */
  private async loadAttributedCampaignRows(
    accounts: ReportingAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    targetCurrency: string,
    filters: ReportRequestFilters,
    options: ReportReadMaintenanceOptions,
  ): Promise<{
    rows: DatedCampaignReportRow[];
    unassigned: UnassignedRevenueEntry[];
    available: boolean;
    narrowed: boolean;
    attribution: AttributedRevenueReconciliation;
    unconvertedActivity: UnconvertedAdActivity[];
    warnings: ReportDataWarning[];
  }> {
    const [timeline, attributed] = await Promise.all([
      this.loadCampaignTimelineRowsForRange(accounts, range, reconnectMessage, filters, options),
      loadAttributedRevenueCredits({
        aggregation: 'day',
        scope: getReportingScope(accounts),
        range,
        timezone: options.reportingTimezone,
        targetCurrency,
        fxRateService: this.fxRateService,
        allowRateOutage: options.allowRateOutage,
        attributionModel: filters.attributionModel,
      }),
    ]);
    const { rates, warnings: rateWarnings } = await this.getRatesForRows(timeline.rows, targetCurrency, options);
    const converted = convertDatedCampaignRowsSafely(timeline.rows, rates, targetCurrency);
    const ownership = resolveUnverifiedOwners(attributed, accounts, timeline.warnings);
    const { rows, unassigned, assigned, assignedIncomplete } = applyAttributedRevenueToDatedCampaignRows(converted.rows, ownership.credits, attributed.available);
    const narrowed = Boolean(options.narrowedAccounts) || isNarrowedReportRequest(filters);

    return {
      rows,
      unassigned,
      available: attributed.available,
      narrowed,
      unconvertedActivity: converted.unconvertedRows.map(({ date, row }) => ({
        date,
        platform: row.platform,
        clicks: row.clicks,
        conversions: row.conversions,
        instagramProfileVisits: row.instagramProfileVisits ?? null,
      })),
      attribution: reconcileAttributedRevenue({
        assigned,
        assignedIncomplete,
        unassigned,
        available: attributed.available,
        narrowed,
        attributionModel: filters.attributionModel,
      }),
      warnings: mergeReportDataWarnings(
        timeline.warnings,
        rateWarnings,
        buildMissingFxRateWarnings(converted.missingFxRates),
        attributed.warnings,
        ownership.warnings.length > 0 ? ownership.warnings : buildAmbiguousRevenueWarnings(unassigned, narrowed),
      ),
    };
  }

  async loadTrendPointsForRange(
    accounts: ReportingAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    targetCurrency: string,
    filters: ReportRequestFilters = {},
    options: ReportReadMaintenanceOptions = {},
  ): Promise<{
    points: ReportTrendResponse['points'];
    unconvertedActivity: UnconvertedAdActivity[];
    attribution: AttributedRevenueReconciliation;
    warnings: ReportDataWarning[];
  }> {
    const result = await this.loadAttributedCampaignRows(accounts, range, reconnectMessage, targetCurrency, filters, options);
    const canPlaceUnassigned = result.available && !result.narrowed;

    return {
      points: listDateRangeDays(range).map((date) => {
        const rows = result.rows
          .filter((entry) => entry.date === date)
          .map(({ row }) => row)
          .sort((left, right) => right.spend - left.spend);
        return {
          date,
          rows,
          summary: withKnownRevenue(summarizeRows(rows), result.attribution),
          unassignedRevenue: canPlaceUnassigned
            ? sumUnassignedRevenue(result.unassigned.filter((entry) => entry.date === date))
            : null,
        };
      }),
      unconvertedActivity: result.unconvertedActivity,
      attribution: result.attribution,
      warnings: result.warnings,
    };
  }

  async loadCampaignRowsForRange(
    accounts: ReportingAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    targetCurrency: string,
    filters: ReportRequestFilters = {},
    options: ReportReadMaintenanceOptions = {},
  ): Promise<{ rows: CampaignReportRow[]; attribution: AttributedRevenueReconciliation; warnings: ReportDataWarning[] }> {
    const result = await this.loadAttributedCampaignRows(accounts, range, reconnectMessage, targetCurrency, filters, options);

    return {
      rows: aggregateCampaignRows(result.rows.map(({ row }) => row)).sort((left, right) => right.spend - left.spend),
      attribution: result.attribution,
      warnings: result.warnings,
    };
  }

  async loadMetricRowsForRange(
    userId: string,
    accounts: ReportingAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    targetCurrency: string,
    filters: ReportBreakdownFilters = {},
    options: ReportReadMaintenanceOptions = {},
  ): Promise<{ rows: PerformanceMetricRow[]; warnings: ReportDataWarning[] }> {
    const metricTimelineRowsResult = await this.loadMetricTimelineRowsForRange(userId, accounts, range, reconnectMessage, filters, options);
    const { rates, warnings: rateWarnings } = await this.getRatesForRows(metricTimelineRowsResult.rows, targetCurrency, options);
    const convertedRowsResult = convertDatedPerformanceMetricRowsSafely(metricTimelineRowsResult.rows, rates, targetCurrency);
    const attributed = await loadAttributedRevenueCredits({
      aggregation: 'entity',
      scope: getReportingScope(accounts),
      range,
      timezone: options.reportingTimezone,
      targetCurrency,
      fxRateService: this.fxRateService,
      allowRateOutage: options.allowRateOutage,
      attributionModel: filters.attributionModel,
    });
    const ownership = resolveUnverifiedOwners(attributed, accounts, metricTimelineRowsResult.warnings);
    const rows = applyAttributedRevenueToPerformanceRows(
      aggregatePerformanceMetricRows(convertedRowsResult.rows),
      ownership.credits,
      attributed.available,
    );

    return {
      rows: rows.sort((left, right) => right.spend - left.spend || left.entityName.localeCompare(right.entityName)),
      warnings: mergeReportDataWarnings(
        metricTimelineRowsResult.warnings,
        rateWarnings,
        buildMissingFxRateWarnings(convertedRowsResult.missingFxRates),
        attributed.warnings,
        ownership.warnings,
      ),
    };
  }

  async loadConversionBreakdownRowsForRange(
    accounts: ReportingAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    targetCurrency: string,
    filters: ReportRequestFilters & { campaignId?: string } = {},
    options: ReportReadMaintenanceOptions = {},
  ): Promise<{ summary: ConversionBreakdownSummary; warnings: ReportDataWarning[] }> {
    assertReportableAccountCurrencies(accounts);

    const supportedPlatforms = new Set<AdPlatformSlug>();
    const unsupportedPlatforms = new Set<AdPlatformSlug>();
    const partialPlatforms = new Set<AdPlatformSlug>();
    const notes: string[] = [];
    const incompleteAccounts: ReportDataWarning['affectedAccounts'] = [];
    const supportedAccounts = accounts.filter((account) => {
      const platform = platformDbToSlug[account.platformConnection.platform];
      const provider = getAdsProvider(platform);
      if (provider.fetchConversionBreakdown) {
        supportedPlatforms.add(platform);
        return true;
      }

      unsupportedPlatforms.add(platform);
      return false;
    });

    if (supportedAccounts.length === 0) {
      const unavailableNote = buildUnsupportedConversionBreakdownNote(Array.from(unsupportedPlatforms));
      return {
        summary: buildConversionBreakdownSummary({
          partialPlatforms: [],
          rows: [],
          supportedPlatforms: [],
          notes: unavailableNote ? [unavailableNote] : [],
          unsupportedPlatforms: Array.from(unsupportedPlatforms),
        }),
        warnings: [],
      };
    }

    const rowsResult = await this.loadLiveAccountResponses(supportedAccounts, reconnectMessage, async (context, providerAccount, account) => {
      const provider = getAdsProvider(context.platform);
      const result = await provider.fetchConversionBreakdown!(context, providerAccount, range);

      if (result.availability === 'partial' || result.completeness === 'partial') {
        partialPlatforms.add(context.platform);
      }

      if (result.completeness === 'partial' || (result.completeness === undefined && result.availability === 'partial')) {
        incompleteAccounts.push({
          accountId: account.externalAccountId,
          accountName: account.name,
          platform: context.platform,
          reason: 'provider_unavailable',
        });
        notes.push(`${getPlatformDisplayName(context.platform)} returned incomplete conversion data for ${account.name}.`);
      }

      if (result.notes?.length) {
        notes.push(...result.notes);
      }

      const filteredRows = filterReportRowsForRequest<ConversionBreakdownRow>(result.rows, filters)
        .filter((row) => !filters.campaignId || row.campaignId === filters.campaignId);

      const sourceCurrency = requireKnownAccountCurrency(account);

      return {
        date: range.end,
        sourceCurrency,
        rows: filteredRows.map((row) => ({
          row,
          date: range.end,
          sourceCurrency,
        } satisfies DatedConversionBreakdownRow)),
      };
    }, options);
    for (const warning of rowsResult.warnings) {
      for (const account of warning.affectedAccounts) partialPlatforms.add(account.platform);
      if (warning.code === 'partial_live_data') notes.push(warning.message);
    }
    const datedRows = rowsResult.values.flatMap((value) => value.rows);
    const hasMoney = datedRows.some(({ row }) => row.value !== null || row.attributedCostPerConversion != null);
    const { rates: fxRates, warnings: rateWarnings } = await this.getRatesForRows(hasMoney ? datedRows : [], targetCurrency, options);
    const convertedRowsResult = datedRows.length > 0
      ? convertConversionBreakdownRowsSafely(datedRows, fxRates, targetCurrency)
      : { rows: [], missingFxRates: [] };
    const unsupportedPlatformsList = Array.from(unsupportedPlatforms);
    const unsupportedNote = buildUnsupportedConversionBreakdownNote(unsupportedPlatformsList);
    if (unsupportedNote) {
      notes.push(unsupportedNote);
    }

    const retrievalCompleteness: ProviderCompleteness = rowsResult.values.length === 0
      ? 'failed'
      : rowsResult.warnings.length || incompleteAccounts.length || unsupportedPlatforms.size
        ? 'partial'
        : 'complete';
    const summary = buildConversionBreakdownSummary({
      partialPlatforms: Array.from(partialPlatforms),
      rows: convertedRowsResult.rows,
      supportedPlatforms: Array.from(supportedPlatforms),
      notes,
      unsupportedPlatforms: unsupportedPlatformsList,
    });
    if (retrievalCompleteness !== 'complete' && summary.rows.length === 0) summary.totalConversions = null;
    return {
      summary: { ...summary, retrievalCompleteness },
      warnings: mergeReportDataWarnings(
        rowsResult.warnings,
        incompleteAccounts.length ? [{
          code: 'incomplete_provider_data',
          message: 'Some ad accounts returned incomplete conversion data for this period.',
          affectedAccounts: incompleteAccounts,
        }] : [],
        buildAccountDataQualityWarnings(supportedAccounts, range, options.reportingTimezone),
        buildRowDataQualityWarnings(datedRows.map((row) => ({ row: row.row }))),
        rateWarnings,
        buildMissingFxRateWarnings(convertedRowsResult.missingFxRates),
      ),
    };
  }
}
