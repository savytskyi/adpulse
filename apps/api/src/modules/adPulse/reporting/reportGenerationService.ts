import { paymentReportingService } from '../payments/paymentReportingService';
import { savePaymentReport } from '../payments/paymentTypes';
import type { FxRateResolution } from '../money/fxRateService';
import { zonedDateString } from '../reportContract/reportCalendar';
import { withKnownRevenue } from '../reportData/attributedRevenue';
import { commitReportWrite, readSnapshotBase, type SnapshotBase } from './reportRunCommit';
import { commitWithLease, getSchedulerLeaseOwnerId, schedulerLockKeys, SchedulerLockLostError } from '../../../lib/schedulerLock';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { deliverScheduledReport, scheduledReportSlot } from '../delivery/scheduledReportDelivery';
import { withProviderSignal } from '../../../lib/providerRequests';
import { randomUUID } from 'node:crypto';
import { Prisma, type ReportConfig } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import { areReportPeriodsComparable, buildReportProvenance, hasMissingAdMetrics, incomparablePeriodsWarning } from '../reportContract/reportProvenance';
import { buildFiguresRevision, buildReadSnapshotInputRevision, readLedgerRevisions } from '../reportData/snapshotRefresh';
import { completenessToDb, reportRunKindToDb } from '../reportData/reportRunKinds';
import { buildScopeWarnings, resolveReportScope, toReportScopeStatus } from '../reportData/reportScope';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import { normalizeCustomReportTemplate, type ReportContentMode } from '../reportData/customReportTemplate';
import { readOptionalReportRange } from '../reportContract/reportDateRange';
import { assertDeliverableChannels, parseStoredChannels, withoutUnconfiguredEmail } from '../delivery/deliveryChannels';
import { buildDefaultReportConfigCreateInput } from '../delivery/reportConfigDefaults';
import { resolveAccountInterpretation } from '../adMetrics/accountInterpretation';
import {
  attachAudienceGrowthMetricToBreakdownSummary,
  usesAudienceGrowthMetric,
} from '../adMetrics/audienceGrowthMetrics';
import { mapPerformanceMetricRowToStorage } from '../adMetrics/metricRows';
import { filterRowsWithActivityInRange } from '../adMetrics/reportActivity';
import { mergeComparisonRows } from '../adMetrics/reportRowCurrency';
import { mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import { buildMissingReportAccountMessage, filterReportingAccountsForRequest, isNarrowedReportRequest, type ReportRequestFilters } from '../reportContract/reportRequestFilters';
import {
  AdPlatformSlug,
  AttributedRevenueReconciliation,
  CampaignReportRow,
  ComparisonModeSlug,
  comparisonModeSlugToDb,
  ConversionBreakdownSummary,
  DeliveryChannelSlug,
  GeneratedReport,
  PerformanceMetricRow,
  ReportDataWarning,
  ReportingProvenance,
  ReportPeriodSlug,
  ReportRunKindSlug,
  deliveryChannelSlugToDb,
  platformDbToSlug,
  platformSlugToDb,
  reportPeriodSlugToDb,
} from '../types';
import { bootstrapReportHistoryIfNeeded as bootstrapReportHistoryIfNeededForUser } from '../reportData/reportConfigService';
import { resolveMoneyCurrency } from '../money/reportCurrency';
import { type ReportDataReader } from '../reportData/reportDataReader';
import { assertReportableAccountCurrencies } from '../reportData/reportingAccounts';
import { buildInsightDeliveryContent } from '../reportMessages/reportDeliveryContent';
import { resolveReportRanges, toUtcDate } from '../reportContract/reportRanges';
import {
  identifyIssues,
  summarizeRows,
} from '../reportData/reportSummaries';
import { buildStoredReportSummaryPayload } from '../reportData/storedRuns';
import { type InsightDeliveryContent } from '../reportMessages/storedRunMessages';
import type { AttributionModel } from '../attribution/attributionModels';
import { type AdPulseTenantScope, type AdPulseWorkspaceScope, getTenantUserId, resolveTenantWorkspaceScope, tenantCreate, tenantWhere } from '../workspace/workspaceTenant';

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

type GeneratedReportSnapshot = GeneratedReport & { metricRows: PerformanceMetricRow[] };
type CompletedReportRunStatusValue = 'SUCCESS' | 'FAILED' | 'PARTIAL';

function resolveDeliveryReportRunStatus(
  requestedChannels: DeliveryChannelSlug[],
  deliveredChannels: DeliveryChannelSlug[],
): CompletedReportRunStatusValue {
  const requested = new Set(requestedChannels);
  const delivered = new Set(deliveredChannels.filter((channel) => requested.has(channel)));

  if (requested.size > 0 && delivered.size === requested.size) {
    return 'SUCCESS';
  }

  return delivered.size > 0 ? 'PARTIAL' : 'FAILED';
}

function readDeliveredChannelsFromError(error: unknown): DeliveryChannelSlug[] {
  const value = error && typeof error === 'object'
    ? (error as { deliveredChannels?: unknown }).deliveredChannels
    : null;

  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((channel): channel is DeliveryChannelSlug => channel === 'email' || channel === 'telegram' || channel === 'slack');
}

type ReportRunInput = {
  purpose?: 'daily_snapshot';
  startDate?: string;
  endDate?: string;
  scheduledAt?: Date;
};

/**
 * A report that is only shown. Nothing is stored or sent, and `settings` take the place of the saved ones for this one
 * report. Its id belongs to no saved run.
 */
export type UnsavedReport = {
  settings?: Partial<Pick<ReportConfig,
    'timezone' | 'reportPeriod' | 'comparisonMode' | 'funnelType' | 'primaryKpi' | 'includedPlatforms' | 'includedAccountIds' | 'reportContentMode' | 'customReportTemplate'>>;
};

/** The kind comes from how the server started the run. Request bodies cannot set it. */
function resolveReportRunKind(deliver: boolean, input: ReportRunInput | undefined, filters: ReportRequestFilters): ReportRunKindSlug {
  if (input?.purpose === 'daily_snapshot') {
    if (deliver || !input.startDate || input.startDate !== input.endDate || isNarrowedReportRequest(filters) || filters.attributionModel) {
      throw new Error('A daily snapshot covers one day of the full report scope and has no filters');
    }
    return 'daily_snapshot';
  }
  if (input?.scheduledAt) return 'scheduled_delivery';
  return deliver ? 'manual_delivery' : 'preview';
}

export type ReportGenerationDependencies = {
  reader: ReportDataReader;
  deliverReport: (
    scope: AdPulseTenantScope,
    report: GeneratedReport,
    delivery: InsightDeliveryContent,
    options?: { telegramForce?: boolean },
  ) => Promise<DeliveryChannelSlug[]>;
  afterReportDelivered: (
    scope: AdPulseTenantScope,
    report: GeneratedReport,
    delivery: InsightDeliveryContent,
    context: { reportRunId: string },
  ) => Promise<void>;
};

/** Builds a report, saves the run, then hands delivery to its collaborators. */
export class ReportGenerationService {
  constructor(private readonly dependencies: ReportGenerationDependencies) {}

  async bootstrapReportHistoryIfNeeded(scope: AdPulseTenantScope) {
    return bootstrapReportHistoryIfNeededForUser(scope, (nextScope, deliver, input) =>
      this.generateReport(nextScope, deliver, input));
  }

  /** Read before the figures. A sale that arrives in between is then noticed by the next pass. */
  private async readSnapshotLedger(scope: AdPulseWorkspaceScope, date: string) {
    const config = await prisma.reportConfig.findUnique({ where: { workspaceId: scope.workspaceId }, select: { timezone: true } });
    return readLedgerRevisions(scope, [date], config?.timezone || 'UTC');
  }

  private async recordFailedRefresh(snapshot: SnapshotBase, signal?: AbortSignal) {
    if (!snapshot.run) return;
    const { id } = snapshot.run;
    await commitReportWrite(signal, (tx) => tx.reportRun.update({
      where: { id }, data: { refreshFailedAt: new Date() },
    }), snapshot);
  }

  /**
   * Decides what a new reading of a day means. Changed figures become a new run and the old one stays as it was.
   * The same figures only confirm the current run. An incomplete reading never replaces a complete one.
   */
  private async settleDailySnapshot(snapshot: SnapshotBase, report: GeneratedReportSnapshot & { provenance: ReportingProvenance }, ledger: Awaited<ReturnType<typeof readLedgerRevisions>>, adRates: Map<string, FxRateResolution | null>, cashRates: Map<string, FxRateResolution | null>, inconsistentFxRead: boolean, signal?: AbortSignal) {
    const { date, run: current } = snapshot;
    const scopeKeys = report.provenance.accountScopeKeys;
    const covers = (keys: string[], required: string[]) => required.every((key) => keys.includes(key));
    if (report.provenance.completeness !== 'complete') {
      if (current && covers(current.accountScopeKeys, scopeKeys)) {
        await this.recordFailedRefresh(snapshot, signal);
        return { current, revisions: undefined };
      }
      return { current: null, revisions: undefined };
    }

    const revisions = {
      figuresRevision: buildFiguresRevision(report, ledger.get(date)?.cash),
      ...buildReadSnapshotInputRevision(date, ledger.get(date)!, report.currency!, adRates, cashRates),
      ...(inconsistentFxRead ? { inputRevision: null } : {}),
      sourceCheckedAt: new Date(report.provenance.generatedAt),
      refreshFailedAt: null,
      usesProvisionalRates: [...adRates.values(), ...cashRates.values()].some((rate) => rate?.status === 'provisional'),
    };
    const isSameScope = current && covers(current.accountScopeKeys, scopeKeys) && covers(scopeKeys, current.accountScopeKeys);
    if (isSameScope && current.figuresRevision === revisions.figuresRevision) {
      await commitReportWrite(signal, (tx) => tx.reportRun.update({ where: { id: current.id }, data: revisions }), snapshot);
      return { current, revisions };
    }
    return { current: null, revisions };
  }

  private async buildReportSnapshot(
    scope: AdPulseTenantScope,
    deliver: boolean,
    input?: {
      startDate?: string;
      endDate?: string;
      reportPeriod?: ReportPeriodSlug;
      deliveryChannels?: DeliveryChannelSlug[];
      disableComparison?: boolean;
      purpose?: 'daily_snapshot';
      includeComparison?: boolean;
      comparisonMode?: ComparisonModeSlug;
      status?: ReportRequestFilters['status'];
      scheduledAt?: Date;
      attributionModel?: AttributionModel;
      platform?: AdPlatformSlug;
      platforms?: AdPlatformSlug[];
      accountId?: string;
      accountIds?: string[];
      accountScopeKeys?: string[];
      unsaved?: UnsavedReport;
    },
    onAdFxResolution?: (key: string, rate: FxRateResolution | null) => void,
  ) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);

    await assertActiveWorkspaceSubscription({ id: resolvedScope.workspaceId, ownerUserId: userId });

    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw new BadRequestError('User not found');
    }

    const preferredCurrency = (user as typeof user & { preferredCurrency?: string | null }).preferredCurrency;

    const { config, accounts } = await workspaceTransaction(resolvedScope.workspaceId, (tx) => commitWithLease(tx, async () => {
      const config = input?.unsaved
        ? { ...await tx.reportConfig.findUniqueOrThrow({ where: { workspaceId: resolvedScope.workspaceId } }), ...input.unsaved.settings }
        : await tx.reportConfig.upsert({
          where: { workspaceId: resolvedScope.workspaceId },
          update: {},
          create: {
            ...buildDefaultReportConfigCreateInput({ userId, email: user.email }),
            ...tenantCreate(resolvedScope),
          },
        });
      const accounts = await tx.adAccount.findMany({
        where: {
          ...tenantWhere(resolvedScope),
        },
        include: {
          platformConnection: true,
        },
        orderBy: { createdAt: 'asc' },
      });

      return { config, accounts };
    }));
    const interpretation = resolveAccountInterpretation({
      funnelType: config.funnelType,
      primaryKpi: config.primaryKpi,
    });
    const reportContentMode: ReportContentMode = config.reportContentMode === 'custom' ? 'custom' : 'standard';
    const customReportTemplate = normalizeCustomReportTemplate(config.customReportTemplate);

    const selectedRange = readOptionalReportRange(input?.startDate, input?.endDate, 'before generating a report');
    const reportPeriod = input?.reportPeriod ? reportPeriodSlugToDb[input.reportPeriod] : config.reportPeriod;

    const comparisonMode = input?.disableComparison || input?.includeComparison === false
      ? 'NONE'
      : input?.comparisonMode ? comparisonModeSlugToDb[input.comparisonMode] : config.comparisonMode;

    const { currentRange, comparisonRange, periodLabel } = resolveReportRanges(
      config.timezone,
      reportPeriod,
      comparisonMode,
      input?.scheduledAt || new Date(),
      selectedRange,
    );


    const requestFilters: ReportRequestFilters = { platform: input?.platform, platforms: input?.platforms, accountId: input?.accountId, accountIds: input?.accountIds, accountScopeKeys: input?.accountScopeKeys, status: input?.status, attributionModel: input?.attributionModel };
    const kind = resolveReportRunKind(deliver, input, requestFilters);
    if (kind === 'daily_snapshot' && input!.startDate! >= zonedDateString(new Date(), config.timezone)) {
      throw new Error('A daily snapshot needs a day that has ended');
    }
    const reportScope = resolveReportScope(config, accounts);
    const isScopeBlocked = kind === 'scheduled_delivery' ? toReportScopeStatus(reportScope).blocksScheduledDelivery : reportScope.state === 'unavailable';
    if (isScopeBlocked && (reportScope.explicit || reportScope.unavailableAccounts.length > 0)) {
      throw new BadRequestError(reportScope.message || 'The report scope is not available');
    }
    const storedDeliveryChannels = parseStoredChannels(config.deliveryChannels);
    const availableDeliveryChannels = withoutUnconfiguredEmail(storedDeliveryChannels);
    // With no channel left, the stored ones go to the check below, which says what is missing.
    const configuredDeliveryChannels = input?.deliveryChannels
      ? Array.from(new Set(input.deliveryChannels))
      : availableDeliveryChannels.length > 0 ? availableDeliveryChannels : storedDeliveryChannels;
    const deliverableChannels = deliver && !input?.scheduledAt
      ? await assertDeliverableChannels(resolvedScope, configuredDeliveryChannels)
      : configuredDeliveryChannels;

    // The whole workspace reports on these accounts. A smaller set cannot place unassigned revenue.
    const usableAccounts = resolveReportScope(null, accounts).accounts;
    const hasRequestAccountScope = Boolean(input?.platform || (input?.platforms && input.platforms.length > 0) || input?.accountId || (input?.accountIds && input.accountIds.length > 0) || input?.accountScopeKeys);
    const filteredAccounts = hasRequestAccountScope
      ? filterReportingAccountsForRequest(reportScope.accounts, requestFilters)
      : reportScope.accounts;
    if (hasRequestAccountScope && filteredAccounts.length === 0) {
      throw new BadRequestError(buildMissingReportAccountMessage(requestFilters));
    }
    const reportCurrency = resolveMoneyCurrency(preferredCurrency);
    const requestedUnavailableAccounts = hasRequestAccountScope ? [] : reportScope.unavailableAccounts;

    let rows: CampaignReportRow[] = [];
    let metricRows: PerformanceMetricRow[] = [];
    let conversionBreakdown: ConversionBreakdownSummary | undefined;
    let comparisonRowsResult: Awaited<ReturnType<ReportDataReader['loadCampaignRowsForRange']>> | null = null;
    let warnings: ReportDataWarning[] = [];
    let currentWarnings: ReportDataWarning[] = [];
    let attribution: AttributedRevenueReconciliation | undefined;
    if (filteredAccounts.length > 0) {
      const readOptions = { reportingTimezone: config.timezone, narrowedAccounts: filteredAccounts.length < usableAccounts.length, onAdFxResolution };
      assertReportableAccountCurrencies(filteredAccounts);

      const [currentRowsResult, resolvedComparisonRowsResult, metricRowsResult, conversionBreakdownResult, comparisonConversionBreakdownResult] = await Promise.all([
        this.dependencies.reader.loadCampaignRowsForRange(
          filteredAccounts,
          currentRange,
          'Reconnect your ad platform accounts before generating reports',
          reportCurrency,
          requestFilters,
          readOptions,
        ),
        comparisonRange
          ? this.dependencies.reader.loadCampaignRowsForRange(
              filteredAccounts,
              comparisonRange,
              'Reconnect your ad platform accounts before generating reports',
              reportCurrency,
              requestFilters,
              readOptions,
            )
          : Promise.resolve(null),
        this.dependencies.reader.loadMetricRowsForRange(
          userId,
          filteredAccounts,
          currentRange,
          'Reconnect your ad platform accounts before generating reports',
          reportCurrency,
          requestFilters,
          readOptions,
        ),
        this.dependencies.reader.loadConversionBreakdownRowsForRange(
          filteredAccounts,
          currentRange,
          'Reconnect your ad platform accounts before generating reports',
          reportCurrency,
          requestFilters,
          readOptions,
        ),
        comparisonRange && usesAudienceGrowthMetric(interpretation)
          ? this.dependencies.reader.loadConversionBreakdownRowsForRange(
              filteredAccounts,
              comparisonRange,
              'Reconnect your ad platform accounts before generating reports',
              reportCurrency,
              requestFilters,
              readOptions,
            )
          : Promise.resolve(null),
      ]);

      comparisonRowsResult = resolvedComparisonRowsResult;
      attribution = currentRowsResult.attribution;
      currentWarnings = mergeReportDataWarnings(
        currentRowsResult.warnings,
        metricRowsResult.warnings,
        conversionBreakdownResult.warnings,
      );
      if (buildReportProvenance(
        resolvedScope.workspaceId, filteredAccounts, currentRange, reportCurrency, config.timezone, currentRowsResult.warnings,
      ).completeness === 'unavailable') {
        // Saving or sending this report would turn missing data into zero spend.
        throw new BadRequestError(`No ad account returned data for this report. ${currentRowsResult.warnings.map(({ message }) => message).join(' ')} Try again later.`);
      }
      const canCompare = !comparisonRowsResult || areReportPeriodsComparable(currentRowsResult.warnings, comparisonRowsResult.warnings);
      warnings = mergeReportDataWarnings(
        canCompare ? [] : [incomparablePeriodsWarning],
        currentRowsResult.warnings,
        comparisonRowsResult?.warnings || [],
        metricRowsResult.warnings,
        conversionBreakdownResult.warnings,
        comparisonConversionBreakdownResult?.warnings || [],
      );
      if (!canCompare) comparisonRowsResult = null;

      const currentBreakdown = attachAudienceGrowthMetricToBreakdownSummary(
        conversionBreakdownResult.summary,
        hasMissingAdMetrics([...currentRowsResult.warnings, ...conversionBreakdownResult.warnings]) || requestedUnavailableAccounts.length > 0
          ? null
          : currentRowsResult.rows.reduce((sum, row) => sum + row.spend, 0),
        interpretation,
      );
      const currentRows = filterRowsWithActivityInRange(currentRowsResult.rows);
      const nextComparisonRows = comparisonRowsResult
        ? filterRowsWithActivityInRange(comparisonRowsResult.rows)
        : null;

      rows = nextComparisonRows ? mergeComparisonRows(currentRows, nextComparisonRows) : currentRows;
      metricRows = filterRowsWithActivityInRange(metricRowsResult.rows);
      conversionBreakdown = currentBreakdown || undefined;
      comparisonRowsResult = comparisonRowsResult && nextComparisonRows
        ? {
            ...comparisonRowsResult,
            rows: nextComparisonRows,
          }
        : comparisonRowsResult;
    }

    const summary = attribution ? withKnownRevenue(summarizeRows(rows), attribution) : summarizeRows(rows);
    const comparisonSummary = comparisonRowsResult
      ? withKnownRevenue(summarizeRows(comparisonRowsResult.rows), comparisonRowsResult.attribution)
      : null;
    if (conversionBreakdown) {
      conversionBreakdown = {
        ...conversionBreakdown,
        totalConversions: summary.conversions,
      };
    }
    const issues = identifyIssues(
      rows,
      reportCurrency,
      conversionBreakdown?.audienceGrowthMetric?.resultPlural || 'conversions',
      conversionBreakdown?.audienceGrowthMetric?.family === 'followers' && rows.some((row) => row.instagramFollows !== null)
        ? 'instagramFollows'
        : 'conversions',
    );

    const scopeWarnings = buildScopeWarnings(requestedUnavailableAccounts);
    warnings = mergeReportDataWarnings(scopeWarnings, warnings);
    const provenance = {
      ...buildReportProvenance(
        resolvedScope.workspaceId, filteredAccounts, currentRange, reportCurrency, config.timezone,
        mergeReportDataWarnings(scopeWarnings, currentWarnings),
        { kind, statusFilter: requestFilters.status, attributionModel: requestFilters.attributionModel },
      ),
      warnings: warnings.map((warning) => warning.message),
    };
    const platforms = [...new Set(filteredAccounts.map((account) => platformDbToSlug[account.platformConnection.platform]))].sort();

    return {
      kind,
      configId: config.id as string,
      deliveryCadence: config.deliveryCadence,
      workspaceId: resolvedScope.workspaceId,
      filteredAccounts,
      preferredCurrency,
      reportContentMode,
      customReportTemplate,
      insightAccountScopeKeys: provenance.accountScopeKeys,
      insightPlatforms: platforms,
      comparisonSummary,
      report: {
        provenance,
        ...(attribution ? { attribution } : {}),
        rows,
        summary,
        currency: reportCurrency,
        timezone: config.timezone,
        conversionBreakdown,
        topCampaigns: rows.slice(0, 5),
        issues,
        message: '',
        ...(warnings.length > 0 ? { warnings } : {}),
        periodLabel,
        deliveryChannels: deliverableChannels,
        currentRange,
        comparisonRange,
        ...(comparisonSummary ? { comparisonSummary } : {}),
        metricRows,
      } satisfies GeneratedReportSnapshot,
    };
  }

  async generateReport(
    scope: AdPulseTenantScope,
    deliver: boolean,
    input?: {
      startDate?: string;
      endDate?: string;
      reportPeriod?: ReportPeriodSlug;
      deliveryChannels?: DeliveryChannelSlug[];
      disableComparison?: boolean;
      purpose?: 'daily_snapshot';
      includeComparison?: boolean;
      comparisonMode?: ComparisonModeSlug;
      status?: ReportRequestFilters['status'];
      scheduledAt?: Date;
      scheduledSlot?: string;
      attributionModel?: AttributionModel;
      platform?: AdPlatformSlug;
      platforms?: AdPlatformSlug[];
      accountId?: string;
      accountIds?: string[];
      accountScopeKeys?: string[];
      telegramForce?: boolean;
      unsaved?: UnsavedReport;
    },
    signal?: AbortSignal,
  ): Promise<GeneratedReport & {
    id: string;
    runId: string;
    createdAt: string;
    periodStart: string;
    periodEnd: string;
    comparisonStart: string | null;
    comparisonEnd: string | null;
  }> {
    signal?.throwIfAborted();
    if (input?.unsaved && (deliver || input.purpose)) throw new Error('An unsaved report is neither delivered nor a snapshot');
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);

    logger.info('report_generation_started', {
      userId,
      deliver,
      requestedReportPeriod: input?.reportPeriod || null,
      requestedChannels: input?.deliveryChannels || null,
    });
    const snapshotBase = input?.purpose === 'daily_snapshot' && input.startDate
      ? await readSnapshotBase(resolvedScope, input.startDate)
      : undefined;
    let snapshotInputs: Awaited<ReturnType<typeof readLedgerRevisions>> | undefined;
    const adRates = new Map<string, FxRateResolution | null>();
    const cashRates = new Map<string, FxRateResolution | null>();
    let inconsistentFxRead = false;
    const recordFx = (rates: typeof adRates, key: string, rate: FxRateResolution | null) => {
      const prior = rates.get(key);
      if (prior !== undefined && (prior?.rate !== rate?.rate || prior?.effectiveDate !== rate?.effectiveDate || prior?.status !== rate?.status)) {
        // A rate changed during this read. Recheck instead of marking the mixed read current.
        inconsistentFxRead = true;
      }
      rates.set(key, rate);
    };
    const {
      kind,
      configId,
      deliveryCadence,
      insightAccountScopeKeys,
      insightPlatforms,
      comparisonSummary,
      report: adReport,
      reportContentMode,
      customReportTemplate,
      workspaceId,
    } = await withProviderSignal(signal, async () => {
      if (!snapshotBase) return this.buildReportSnapshot(resolvedScope, deliver, input);
      try {
        snapshotInputs = await this.readSnapshotLedger(resolvedScope, snapshotBase.date);
        return await this.buildReportSnapshot(resolvedScope, deliver, input, (key, rate) => recordFx(adRates, key, rate));
      } catch (error) {
        await this.recordFailedRefresh(snapshotBase, signal);
        throw error;
      }
    });

    signal?.throwIfAborted();

    const paymentReport = await withProviderSignal(signal, () => paymentReportingService.getPaymentsReport(resolvedScope, {
      startDate: adReport.currentRange.start,
      endDate: adReport.currentRange.end,
      reportingCurrency: adReport.currency ?? undefined,
      reportingTimezone: adReport.timezone,
      comparisonRange: adReport.comparisonRange,
      onFxResolution: snapshotInputs ? (key, rate) => recordFx(cashRates, key, rate) : undefined,
    })).catch(async (error: unknown) => {
      if (snapshotBase) await this.recordFailedRefresh(snapshotBase, signal);
      throw error;
    });
    const report = { ...adReport, cash: savePaymentReport(paymentReport) };
    signal?.throwIfAborted();

    const snapshot = snapshotBase && snapshotInputs
      ? await this.settleDailySnapshot(snapshotBase, report, snapshotInputs, adRates, cashRates, inconsistentFxRead, signal)
      : null;
    if (snapshot?.current) {
      const { metricRows, ...publicReport } = report;
      return {
        ...publicReport,
        message: snapshot.current.message || '',
        id: snapshot.current.id,
        runId: snapshot.current.id,
        createdAt: snapshot.current.createdAt.toISOString(),
        periodStart: toUtcDate(report.currentRange.start).toISOString(),
        periodEnd: toUtcDate(report.currentRange.end, true).toISOString(),
        comparisonStart: null,
        comparisonEnd: null,
      };
    }

    const schedulerLeaseOwnerId = getSchedulerLeaseOwnerId(schedulerLockKeys.reports);
    const createRun = {
      data: {
        userId,
        workspaceId,
        reportConfigId: configId,
        status: 'RUNNING',
        ...(schedulerLeaseOwnerId ? { schedulerLeaseOwnerId } : {}),
        kind: reportRunKindToDb[kind],
        dataCompleteness: completenessToDb(report.provenance.completeness),
        accountScopeKeys: report.provenance.accountScopeKeys,
        ...snapshot?.revisions,
        periodStart: toUtcDate(report.currentRange.start),
        periodEnd: toUtcDate(report.currentRange.end, true),
        comparisonStart: report.comparisonRange ? toUtcDate(report.comparisonRange.start) : null,
        comparisonEnd: report.comparisonRange ? toUtcDate(report.comparisonRange.end, true) : null,
        summary: toJsonValue(buildStoredReportSummaryPayload({
          summary: report.summary,
          currency: report.currency,
          timezone: report.timezone,
          conversionBreakdown: report.conversionBreakdown || null,
          warnings: report.warnings || [],
          provenance: report.provenance,
          attribution: report.attribution,
          cash: report.cash,
          attributionModel: input?.attributionModel || null,
        })),
        message: null,
        deliveryChannels: report.deliveryChannels.map((channel) => deliveryChannelSlugToDb[channel]),
        campaignRows: {
          create: report.rows.map((row) => ({
            workspaceId,
            platform: platformSlugToDb[row.platform],
            accountId: row.accountId,
            accountName: row.accountName,
            campaignId: row.campaignId,
            campaignName: row.campaignName,
            status: row.status,
            objective: row.objective ?? null,
            optimizationGoal: row.optimizationGoal ?? null,
            bidStrategy: row.bidStrategy ?? null,
            dailyBudgetMinor: row.dailyBudgetMinor ?? null,
            lifetimeBudgetMinor: row.lifetimeBudgetMinor ?? null,
            startDate: row.startDate ? toUtcDate(row.startDate) : null,
            endDate: row.endDate ? toUtcDate(row.endDate, true) : null,
            spend: row.spend,
            impressions: row.impressions,
            clicks: row.clicks,
            partialMetrics: row.partialMetrics ?? [],
            ctr: row.ctr,
            cpc: row.cpc,
            cpm: row.cpm,
            conversions: row.conversions,
            cpa: row.cpa,
            instagramFollows: row.instagramFollows,
            costPerInstagramFollow: row.costPerInstagramFollow,
            instagramProfileVisits: row.instagramProfileVisits ?? null,
            costPerInstagramProfileVisit: row.costPerInstagramProfileVisit ?? null,
            revenue: row.revenue,
            roas: row.roas,
            providerConversionValue: row.providerConversionValue ?? null,
            deltas: toJsonValue(row.deltas),
            flags: toJsonValue(report.issues.filter((issue) => issue.campaignId === row.campaignId && issue.accountId === row.accountId && issue.platform === row.platform).map((issue) => issue.type)),
          })),
        },
        metricRows: {
          create: report.metricRows.map((row) => ({
            workspaceId,
            ...mapPerformanceMetricRowToStorage(row),
          })),
        },
      },
    } satisfies Prisma.ReportRunCreateArgs;
    const reportRun = input?.unsaved
      ? { id: randomUUID(), createdAt: new Date() }
      : await commitReportWrite(signal, (tx) => tx.reportRun.create(createRun), snapshotBase);

    let delivery: InsightDeliveryContent;
    let publishedContent: { message: string; summary: Prisma.InputJsonValue };

    try {
      delivery = await buildInsightDeliveryContent(resolvedScope, {
        range: report.currentRange,
        periodLabel: report.periodLabel,
        runId: reportRun.id,
        accountScopeKeys: insightAccountScopeKeys,
        platforms: insightPlatforms,
        paymentReport,
        reportSummary: report.provenance.completeness === 'unavailable' ? null : report.summary,
        comparisonSummary,
        comparisonRange: report.comparisonRange,
        conversionBreakdown: report.conversionBreakdown || null,
        currency: report.currency,
        reportingTimezone: report.timezone,
        customReportTemplate,
        reportContentMode,
        reportRows: report.rows,
        attribution: report.attribution,
        useLatestInsightsView: !input || Boolean(input.scheduledAt),
        // The demo is already generating and persisting this history.
        allowReadMaintenance: input?.unsaved ? false : kind === 'daily_snapshot' && report.provenance.source === 'synthetic' ? false : undefined,
        warnings: report.warnings || [],
      }, (nextScope) => this.bootstrapReportHistoryIfNeeded(nextScope));

      publishedContent = {
        message: delivery.message,
        summary: toJsonValue(buildStoredReportSummaryPayload({
          summary: report.summary,
          currency: report.currency,
          timezone: report.timezone,
          conversionBreakdown: report.conversionBreakdown || null,
          deliveryDecision: delivery.decision,
          warnings: report.warnings || [],
          provenance: report.provenance,
          attribution: report.attribution,
          cash: report.cash,
          brief: delivery.brief,
          attributionModel: input?.attributionModel || null,
        })),
      };
      if (!snapshotBase && !input?.unsaved) {
        // Store what will be sent before starting external delivery.
        await commitReportWrite(signal, (tx) => tx.reportRun.update({
          where: { id: reportRun.id }, data: publishedContent,
        }));
      }
      signal?.throwIfAborted();
    } catch (error) {
      if (error instanceof SchedulerLockLostError || input?.unsaved) throw error;
      await commitReportWrite(undefined, async (tx) => {
        await tx.reportRun.update({
          where: { id: reportRun.id },
          data: { status: 'FAILED', completedAt: new Date() },
        });
        if (snapshotBase?.run) {
          await tx.reportRun.update({
            where: { id: snapshotBase.run.id }, data: { refreshFailedAt: new Date() },
          });
        }
      }, snapshotBase);
      throw error;
    }

    let deliveredChannels: DeliveryChannelSlug[] = [];
    if (deliver) {
      let deliveryFailure: { error: unknown } | undefined;

      try {
        if (input?.scheduledAt) {
          const slot = input.scheduledSlot || scheduledReportSlot(input.scheduledAt, report.timezone || 'UTC', deliveryCadence);
          ({ deliveredChannels } = await deliverScheduledReport(
            workspaceId, slot, input.scheduledAt, report.deliveryChannels,
            async (channel) => (await this.dependencies.deliverReport(resolvedScope, { ...report, deliveryChannels: [channel] }, delivery)).includes(channel),
            { signal, configId },
          ));
        } else {
          deliveredChannels = await this.dependencies.deliverReport(resolvedScope, report, delivery, { telegramForce: input?.telegramForce });
        }
      } catch (error) {
        deliveryFailure = { error };
        deliveredChannels = readDeliveredChannelsFromError(error);
      }

      const status = resolveDeliveryReportRunStatus(report.deliveryChannels, deliveredChannels);
      const scheduledDeliveryCompleted = await commitReportWrite(undefined, async (tx) => {
        await tx.reportRun.update({
          where: { id: reportRun.id },
          data: { status, completedAt: new Date() },
        });
        const scheduledAt = input?.scheduledAt;
        if (!scheduledAt || status !== 'SUCCESS') return false;
        const completed = await tx.reportConfig.updateMany({
          where: { id: configId, OR: [{ lastDeliveredAt: null }, { lastDeliveredAt: { lt: scheduledAt } }] },
          data: { lastDeliveredAt: scheduledAt },
        });
        return completed.count > 0;
      });

      if (deliveryFailure) throw deliveryFailure.error;
      if (scheduledDeliveryCompleted || (!input && deliveredChannels.length > 0)) {
        try {
          await this.dependencies.afterReportDelivered(resolvedScope, report, delivery, {
            reportRunId: reportRun.id,
          });
        } catch (error) {
          logger.error('scheduled_urgent_alerts_failed', { userId, reportRunId: reportRun.id, error });
        }
      }

      if (input?.scheduledAt && status !== 'SUCCESS') {
        signal?.throwIfAborted();
        throw new Error('Scheduled report has incomplete channel delivery');
      }

      signal?.throwIfAborted();
    } else if (!input?.unsaved) {
      await commitReportWrite(signal, (tx) => tx.reportRun.update({
        where: { id: reportRun.id },
        data: { ...(snapshotBase ? publishedContent : {}), status: 'SUCCESS', completedAt: new Date() },
      }), snapshotBase);
    }

    const { metricRows, ...publicReport } = report;

    return {
      ...publicReport,
      ...(delivery.brief ? { brief: delivery.brief } : {}),
      // A send can finish without reaching anyone, for example when no email service is set up.
      ...(deliver ? { deliveredChannels } : {}),
      message: delivery.message,
      id: reportRun.id,
      runId: reportRun.id,
      createdAt: reportRun.createdAt.toISOString(),
      periodStart: toUtcDate(report.currentRange.start).toISOString(),
      periodEnd: toUtcDate(report.currentRange.end, true).toISOString(),
      comparisonStart: report.comparisonRange ? toUtcDate(report.comparisonRange.start).toISOString() : null,
      comparisonEnd: report.comparisonRange ? toUtcDate(report.comparisonRange.end, true).toISOString() : null,
    };
  }
}
