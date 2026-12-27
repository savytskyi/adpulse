import { BadRequestError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import { getAdsProvider, isProviderReconnectError } from '../providers';
import { filterReportRowsForRequest } from '../reportContract/reportRequestFilters';
import {
  buildMissingFxRateWarnings,
  buildPartialLiveDataWarnings,
  mergeReportDataWarnings,
} from '../reportContract/reportDataWarnings';
import {
  convertDatedHourlyCampaignRowsSafely,
  type DatedHourlyCampaignRow,
} from '../adMetrics/reportRowCurrency';
import {
  AdPlatformSlug,
  CampaignReportHourlyPoint,
  CampaignReportRow,
  ReportHourlyAvailabilityStatus,
  ReportHourlyResponse,
  platformDbToSlug,
} from '../types';
import { buildProviderErrorLogContext, classifyRecoverableHourlyProviderError } from '../providers/providerErrors';
import { summarizeRows } from './reportSummaries';
import { applyAttributedRevenueToHourlyCampaignRows, loadAttributedRevenueCredits, resolveUnverifiedOwners } from './attributedRevenue';
import { type ReportDataReader } from './reportDataReader';
import {
  buildAccountDataQualityWarnings,
  buildProviderAccount,
  buildReportingAccountLogContext,
  buildRowDataQualityWarnings,
  requireKnownAccountCurrency,
} from './reportingAccounts';
import { buildViewProvenance, resolveReportReadContext, type ReportViewInput } from './reportReadContext';
import { markPlatformReconnectRequired, refreshIfNeeded } from '../adAccounts/platformCredentialRefresh';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export async function getReportHourly(
  reader: ReportDataReader,
  scope: AdPulseTenantScope,
  input: ReportViewInput = {},
): Promise<ReportHourlyResponse> {
  const context = await resolveReportReadContext(reader, scope, input, { event: 'report_hourly_requested', name: 'hourly view' });
  const { accounts, currency, filters, range, scopeWarnings, userId } = context;

  logger.info('report_hourly_context_resolved', {
    userId,
    currentRange: range,
    reportCurrency: currency,
    requestFilters: filters,
    totalAccountCount: context.allAccounts.length,
    filteredAccountCount: accounts.length,
    accounts: accounts.map((account) => buildReportingAccountLogContext(account)),
  });

  const unsupportedPlatforms = new Set<AdPlatformSlug>();
  const temporaryFailurePlatforms = new Set<AdPlatformSlug>();
  const reconnectAccounts: Array<{ accountId: string; accountName: string; platform: AdPlatformSlug }> = [];
  const canMaintainReadState = input.allowReadMaintenance !== false;
  const accountResults = await Promise.all(accounts.map(async (account) => {
    const accountLogContext = { userId, ...buildReportingAccountLogContext(account), startDate: range.start, endDate: range.end };

    try {
      const connection = await refreshIfNeeded(account.platformConnection, { allowRefresh: canMaintainReadState });
      const provider = getAdsProvider(connection.platform);
      if (!provider.supportsHourlyBreakdown()) {
        logger.info('report_hourly_account_unsupported', { ...accountLogContext, reason: 'provider_does_not_support_hourly_breakdown' });
        return { kind: 'unsupported' as const, platform: connection.platform };
      }

      try {
        const points = await provider.fetchCampaignInsightsHourly(connection, buildProviderAccount(account), range);
        logger.info('report_hourly_account_succeeded', { ...accountLogContext, pointCount: points.length });
        return { kind: 'success' as const, value: { account, sourceCurrency: requireKnownAccountCurrency(account), points } };
      } catch (error) {
        if (isProviderReconnectError(error)) {
          if (canMaintainReadState) {
            await markPlatformReconnectRequired(account.platformConnection.id, connection.credentialRevision);
          }
          logger.warn('report_hourly_account_reconnect_required', { ...accountLogContext, stage: 'fetch_hourly', ...buildProviderErrorLogContext(error) });
          return { kind: 'reconnect_required' as const, account };
        }

        const recoverableKind = classifyRecoverableHourlyProviderError(error);
        if (recoverableKind) {
          logger.warn('report_hourly_account_recoverable_failure', { ...accountLogContext, kind: recoverableKind, stage: 'fetch_hourly', ...buildProviderErrorLogContext(error) });
          return { kind: recoverableKind, platform: connection.platform } as const;
        }

        logger.error('report_hourly_account_failed', { ...accountLogContext, stage: 'fetch_hourly', ...buildProviderErrorLogContext(error) });
        throw error;
      }
    } catch (error) {
      if (isProviderReconnectError(error)) {
        if (canMaintainReadState) {
          await markPlatformReconnectRequired(account.platformConnection.id, account.platformConnection.credentialRevision);
        }
        logger.warn('report_hourly_account_reconnect_required', { ...accountLogContext, stage: 'prepare_hourly_fetch', ...buildProviderErrorLogContext(error) });
        return { kind: 'reconnect_required' as const, account };
      }

      logger.error('report_hourly_account_failed', { ...accountLogContext, stage: 'prepare_hourly_fetch', ...buildProviderErrorLogContext(error) });
      throw error;
    }
  }));

  const successfulHourlyResults: Array<{ account: (typeof accounts)[number]; sourceCurrency: string; points: CampaignReportHourlyPoint[] }> = [];
  accountResults.forEach((result) => {
    if (result.kind === 'success') {
      successfulHourlyResults.push(result.value);
      return;
    }

    if (result.kind === 'reconnect_required') {
      reconnectAccounts.push({
        accountId: result.account.externalAccountId,
        accountName: result.account.name,
        platform: platformDbToSlug[result.account.platformConnection.platform],
      });
      return;
    }

    if (result.kind === 'unsupported') {
      unsupportedPlatforms.add(result.platform);
      return;
    }

    temporaryFailurePlatforms.add(result.platform);
  });

  if (successfulHourlyResults.length === 0 && reconnectAccounts.length > 0 && unsupportedPlatforms.size === 0 && temporaryFailurePlatforms.size === 0) {
    logger.warn('report_hourly_reconnect_required', { userId, currentRange: range, reconnectAccounts, filteredAccountCount: accounts.length });
    throw new BadRequestError('Reconnect your ad platform accounts before using the hourly view');
  }

  const datedRows = successfulHourlyResults.flatMap(({ sourceCurrency, points }) => points.flatMap((point) =>
    filterReportRowsForRequest(point.rows, filters).map((row) => ({
      date: point.date || range.start,
      dayOfWeek: point.dayOfWeek,
      hour: point.hour,
      sourceCurrency,
      row,
    } satisfies DatedHourlyCampaignRow))));
  const { rates, warnings: rateWarnings } = await reader.getRatesForRows(datedRows, currency, context.readOptions);
  const convertedRowsResult = convertDatedHourlyCampaignRowsSafely(datedRows, rates, currency);
  const attributed = await loadAttributedRevenueCredits({
    aggregation: 'hour',
    scope: context.scope,
    range,
    timezone: context.config.timezone,
    targetCurrency: currency,
    fxRateService: reader.fxRateService,
    allowRateOutage: context.readOptions.allowRateOutage,
    attributionModel: filters.attributionModel,
  });
  const ownership = resolveUnverifiedOwners(attributed, successfulHourlyResults.map(({ account }) => account), []);
  const { rows: attributedRows } = applyAttributedRevenueToHourlyCampaignRows(
    convertedRowsResult.rows,
    ownership.credits,
    attributed.available,
  );

  const rowsByBucket = new Map<string, CampaignReportRow[]>();
  attributedRows.forEach(({ dayOfWeek, hour, row }) => {
    const key = `${dayOfWeek}:${hour}`;
    rowsByBucket.set(key, [...(rowsByBucket.get(key) || []), row]);
  });

  const cells = Array.from(rowsByBucket.entries()).map(([key, rows]) => {
    const [dayOfWeek, hour] = key.split(':').map(Number);
    const sortedRows = [...rows].sort((left, right) => right.spend - left.spend);
    return { dayOfWeek, dayLabel: weekdayLabels[dayOfWeek] || String(dayOfWeek), hour, rows: sortedRows, summary: summarizeRows(sortedRows) };
  }).sort((left, right) => left.dayOfWeek - right.dayOfWeek || left.hour - right.hour);

  const availabilityStatus: ReportHourlyAvailabilityStatus = cells.length > 0
    ? 'available'
    : temporaryFailurePlatforms.size > 0
      ? 'temporary_failure'
      : unsupportedPlatforms.size > 0
        ? 'unsupported'
        : 'no_data';
  const warnings = mergeReportDataWarnings(
    scopeWarnings,
    buildPartialLiveDataWarnings(reconnectAccounts),
    buildAccountDataQualityWarnings(accounts, range, context.config.timezone),
    buildRowDataQualityWarnings(datedRows.map((row) => ({ row: row.row }))),
    rateWarnings,
    buildMissingFxRateWarnings(convertedRowsResult.missingFxRates),
    attributed.warnings,
    ownership.warnings,
  );
  const failedPlatforms = Array.from(temporaryFailurePlatforms).sort();
  const unsupportedPlatformList = Array.from(unsupportedPlatforms).sort();

  logger.info('report_hourly_completed', {
    userId,
    currentRange: range,
    availabilityStatus,
    filteredAccountCount: accounts.length,
    successfulAccountCount: successfulHourlyResults.length,
    reconnectAccountCount: reconnectAccounts.length,
    cellsCount: cells.length,
    failedPlatforms,
    unsupportedPlatforms: unsupportedPlatformList,
    warningCount: warnings.length,
  });

  return {
    provenance: buildViewProvenance(context, warnings, {
      completeness: temporaryFailurePlatforms.size === 0 && unsupportedPlatformList.length === 0 ? undefined : 'partial',
    }),
    startDate: range.start,
    endDate: range.end,
    currency,
    cells,
    availability: { status: availabilityStatus, failedPlatforms },
    unsupportedPlatforms: unsupportedPlatformList,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
