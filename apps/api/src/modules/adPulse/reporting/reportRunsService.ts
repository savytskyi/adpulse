import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { assertDeliverableChannels } from '../delivery/deliveryChannels';
import { isLegacySyntheticReportRun } from '../syntheticData/legacySyntheticData';
import { MoneyDecimal } from '../money/paymentMoney';
import { csvDecimal, joinCsvRow } from '../../../lib/csv';
import { paymentCoverageWarning } from '../payments/paymentCoverage';
import {
  buildStoredRunRange,
  extractStoredReportSummary,
  formatStoredPeriodLabel,
  readStoredRunState,
  resolveStoredProvenance,
} from '../reportData/storedRuns';
import { mapStoredRun } from './storedRunDetail';
import { isPublishedReportRun } from '../reportData/reportRunKinds';
import { buildStoredRunDeliveryContent, type InsightDeliveryContent } from '../reportMessages/storedRunMessages';
import {
  platformDbToSlug,
  type DeliveryChannelSlug,
  type GeneratedReport,
  type ReportSummary,
  type AudienceGrowthMetricSummary,
} from '../types';
import { type AdPulseTenantScope, resolveTenantWorkspaceScope, tenantWhere } from '../workspace/workspaceTenant';

function parseJsonStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === 'string');
}

function isReadableStoredRun(reportRun: { status?: string | null; campaignRows: Array<{ accountId: string; campaignId: string }> }) {
  return isPublishedReportRun(reportRun) && !isLegacySyntheticReportRun(reportRun);
}

type ReportRunListItem = Omit<ReturnType<typeof readStoredRunState>, 'status'> & {
  id: string;
  status: string;
  createdAt: string;
  periodStart: string;
  periodEnd: string;
  currency: string | null;
  summary: Pick<ReportSummary, 'spend' | 'roas' | 'cpa' | 'costPerInstagramFollow'>;
  conversionBreakdown?: {
    audienceGrowthMetric: Pick<AudienceGrowthMetricSummary, 'family' | 'kind' | 'costMetricLabel'>;
  };
};

type DeliverReport = (
  scope: AdPulseTenantScope,
  report: GeneratedReport,
  delivery: InsightDeliveryContent,
) => Promise<DeliveryChannelSlug[]>;

export class ReportRunsService {
  constructor(private readonly deliverReport: DeliverReport) {}

  async resendLatestRun(scope: AdPulseTenantScope) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const reportRuns = await prisma.reportRun.findMany({
      // Daily snapshots feed the history. Nobody asked for them to be sent.
      where: { ...tenantWhere(resolvedScope), status: { not: 'INTERRUPTED' }, OR: [{ kind: null }, { kind: { not: 'DAILY_SNAPSHOT' } }] },
      include: { campaignRows: true },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    const reportRun = reportRuns.find(isReadableStoredRun);

    if (!reportRun) {
      throw new BadRequestError('No report run is available to resend');
    }

    const currentConfig = await prisma.reportConfig.findUnique({
      where: { workspaceId: resolvedScope.workspaceId },
      select: { deliveryChannels: true },
    });
    const configuredDeliveryChannels = parseJsonStringArray(currentConfig?.deliveryChannels ?? reportRun.deliveryChannels).map(
      (channel) => channel.toLowerCase() as DeliveryChannelSlug,
    );
    const deliveryChannels = await assertDeliverableChannels(resolvedScope, configuredDeliveryChannels);
    const detail = mapStoredRun(reportRun);
    const periodLabel = formatStoredPeriodLabel(reportRun.periodStart, reportRun.periodEnd);
    const currentRange = buildStoredRunRange(reportRun);
    const comparisonRange = reportRun.comparisonStart && reportRun.comparisonEnd
      ? {
          start: reportRun.comparisonStart.toISOString().slice(0, 10),
          end: reportRun.comparisonEnd.toISOString().slice(0, 10),
        }
      : null;

    const report = {
      provenance: detail.provenance,
      attribution: detail.attribution,
      cash: detail.cash,
      timezone: detail.provenance?.timezone,
      currency: detail.currency,
      rows: detail.rows,
      summary: detail.summary,
      topCampaigns: detail.topCampaigns,
      issues: detail.issues,
      warnings: detail.warnings,
      message: detail.message || '',
      periodLabel,
      deliveryChannels,
      currentRange,
      comparisonRange,
    } satisfies GeneratedReport;
    const delivery = buildStoredRunDeliveryContent(reportRun);

    const deliveredChannels = await this.deliverReport(resolvedScope, report, delivery);

    return {
      runId: reportRun.id,
      deliveredChannels,
      message: delivery.message,
    };
  }

  async listRuns(scope: AdPulseTenantScope): Promise<ReportRunListItem[]> {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const runs = await prisma.reportRun.findMany({
      where: { ...tenantWhere(resolvedScope), status: { not: 'INTERRUPTED' } },
      select: {
        id: true, status: true, kind: true, dataCompleteness: true,
        createdAt: true, periodStart: true, periodEnd: true, summary: true,
        campaignRows: { select: { accountId: true, campaignId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    return runs
      .filter(isReadableStoredRun)
      .slice(0, 10)
      .map((run) => {
        const { currency, conversionBreakdown, provenance, summary } = extractStoredReportSummary(run.summary);
        const { spend, roas, cpa, costPerInstagramFollow } = summary;
        const audienceMetric = conversionBreakdown?.audienceGrowthMetric;
        return {
          id: run.id,
          ...readStoredRunState(run, provenance),
          status: run.status,
          createdAt: run.createdAt.toISOString(),
          periodStart: run.periodStart.toISOString(),
          periodEnd: run.periodEnd.toISOString(),
          currency,
          summary: { spend, roas, cpa, costPerInstagramFollow },
          ...(audienceMetric && {
            conversionBreakdown: {
              audienceGrowthMetric: { family: audienceMetric.family, kind: audienceMetric.kind, costMetricLabel: audienceMetric.costMetricLabel },
            },
          }),
        };
      });
  }

  async getLatestRun(scope: AdPulseTenantScope) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const latestRuns = await prisma.reportRun.findMany({
      where: { ...tenantWhere(resolvedScope), status: { not: 'INTERRUPTED' } },
      include: { campaignRows: true },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    const latestRun = latestRuns.find(isReadableStoredRun);

    if (!latestRun) {
      return null;
    }

    return mapStoredRun(latestRun);
  }

  async getRun(scope: AdPulseTenantScope, runId: string) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const reportRun = await prisma.reportRun.findFirst({
      where: { id: runId, ...tenantWhere(resolvedScope) },
      include: { campaignRows: true },
    });

    if (!reportRun || !isReadableStoredRun(reportRun)) {
      throw new BadRequestError('Report run not found');
    }

    return mapStoredRun(reportRun);
  }

  async exportRunCsv(scope: AdPulseTenantScope, runId: string) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const reportRun = await prisma.reportRun.findFirst({
      where: { id: runId, ...tenantWhere(resolvedScope) },
      include: { campaignRows: true },
    });

    if (!reportRun || !isReadableStoredRun(reportRun)) {
      throw new BadRequestError('Report run not found');
    }

    const { timezone, warnings, currency, provenance: storedProvenance, attribution, attributionModel, cash } = extractStoredReportSummary(reportRun.summary);
    const provenance = resolveStoredProvenance(reportRun, storedProvenance);
    const range = buildStoredRunRange(reportRun);
    const calendarNotes = warnings.filter((warning) => warning.code === 'provider_calendar').map((warning) => warning.message).join(' ');
    const rows = reportRun.campaignRows.map((row) => [
      platformDbToSlug[row.platform],
      row.accountId,
      row.accountName,
      row.campaignId,
      row.campaignName,
      row.status,
      currency ? (row.spend ?? '') : '',
      row.impressions,
      row.clicks,
      row.ctr ?? '',
      currency ? (row.cpc ?? '') : '',
      currency ? (row.cpm ?? '') : '',
      row.conversions ?? '',
      currency ? (row.cpa ?? '') : '',
      row.instagramFollows ?? '',
      currency ? (row.costPerInstagramFollow ?? '') : '',
      row.instagramProfileVisits ?? '',
      currency ? (row.costPerInstagramProfileVisit ?? '') : '',
      currency ? (row.revenue ?? '') : '',
      currency ? (row.roas ?? '') : '',
      range.start,
      range.end,
      timezone ?? '',
      calendarNotes,
    ]);

    const runState = readStoredRunState(reportRun, provenance);
    const metadata = [
      resolvedScope.workspaceId,
      provenance ? JSON.stringify(provenance.accountScopeKeys) : '',
      currency ?? '',
      provenance?.generatedAt ?? reportRun.createdAt.toISOString(),
      runState.dataCompleteness,
      warnings.map((warning) => warning.message).join(' '),
      reportRun.comparisonStart?.toISOString().slice(0, 10) ?? '',
      reportRun.comparisonEnd?.toISOString().slice(0, 10) ?? '',
    ];
    const attributionStatus = !attribution
      ? 'unknown'
      : attribution.status === 'available' && attribution.unassigned === null ? 'filtered' : attribution.status;
    const attributionMetadata = [
      attributionStatus,
      attribution?.attributionModel ?? attributionModel ?? '',
      attribution ? attribution.attributionModelVersion ?? 'v1' : '',
    ];
    const runMetadata = [
      runState.kind ?? 'unknown',
      provenance?.source ?? 'unknown',
      provenance?.statusFilter ?? '',
      provenance?.unavailableAccountScopeKeys?.length ? JSON.stringify(provenance.unavailableAccountScopeKeys) : '',
      provenance?.financialDefinitions ?? '',
      provenance?.finality ?? 'unknown',
    ];
    const periodCells = [range.start, range.end, timezone ?? '', calendarNotes];
    const exportRows = rows.map((row, index) => [
      ...row, ...metadata, 'campaign', currency ? (reportRun.campaignRows[index]?.providerConversionValue ?? '') : '', ...attributionMetadata, ...runMetadata, reportRun.campaignRows[index]?.partialMetrics?.join('|') ?? '',
    ]);
    if (currency && attribution?.assignedIncomplete && attribution.assigned !== null) {
      // Keep converted amounts reconcilable when a campaign's full revenue is unavailable.
      const shown = reportRun.campaignRows.reduce((sum, row) => sum.plus(row.revenue ?? 0), new MoneyDecimal(0));
      const convertedSubtotal = new MoneyDecimal(attribution.assigned).minus(shown);
      if (!convertedSubtotal.isZero()) {
        exportRows.push([
          '', '', '', '', 'Converted subtotal from campaigns with incomplete revenue', '', ...Array<string>(12).fill(''), convertedSubtotal.toNumber(), '',
          ...periodCells, ...metadata, 'partial_assigned_revenue', '', ...attributionMetadata, ...runMetadata, 'revenue',
        ]);
      }
    }
    if (currency && attribution?.unassigned) {
      // Keeps the revenue column adding up to the credited total for the period.
      exportRows.push([
        '', '', '', '', 'Unassigned revenue', '', ...Array<string>(12).fill(''), attribution.unassigned, '',
        ...periodCells, ...metadata, 'unassigned_revenue', '', ...attributionMetadata, ...runMetadata, '',
      ]);
    }
    if (exportRows.length === 0) {
      exportRows.push([...Array<string>(20).fill(''), ...periodCells, ...metadata, '', '', ...attributionMetadata, ...runMetadata, '']);
    }
    const cashRows = cash ? [
      { section: 'cash', start: cash.startDate, end: cash.endDate, summary: cash.summary, coverage: cash.availability },
      ...(cash.comparisonAvailability ? [{
        section: 'cash_comparison', start: cash.comparisonAvailability.startDate, end: cash.comparisonAvailability.endDate,
        summary: cash.comparisonAvailability.summary, coverage: cash.comparisonAvailability.availability,
      }] : []),
    ].map(({ section, start, end, summary, coverage }) => {
      const cashCompleteness = coverage?.data === 'available' ? 'complete' : coverage?.data ?? 'unknown';
      const cashWarnings = section === 'cash' ? cash.provenance?.warnings.join(' ')
        : coverage ? paymentCoverageWarning(coverage) : null;
      return [
        ...Array<string>(20).fill(''), start, end, cash.timezone, '',
        resolvedScope.workspaceId, '', cash.currency, cash.provenance?.generatedAt, cashCompleteness, cashWarnings,
        cash.comparisonAvailability?.startDate, cash.comparisonAvailability?.endDate,
        section, '', ...Array<string>(attributionMetadata.length).fill(''), ...runMetadata, '',
        coverage?.state, csvDecimal(summary?.exact?.grossReceived, summary?.grossReceived),
        csvDecimal(summary?.exact?.refunds, summary?.refunds), csvDecimal(summary?.exact?.netReceived, summary?.netReceived),
        summary?.paymentCount, summary?.refundCount,
      ];
    }) : [];
    return [
      joinCsvRow([
        'platform', 'accountId', 'accountName', 'campaignId', 'campaignName', 'status',
        'spend', 'impressions', 'clicks', 'ctr', 'cpc', 'cpm', 'conversions', 'cpa', 'instagramFollows', 'costPerInstagramFollow',
        'instagramProfileVisits', 'costPerInstagramProfileVisit', 'revenue', 'roas',
        'startDate', 'endDate', 'workspaceTimezone', 'calendarNotes', 'workspaceId', 'accountScopeKeys',
        'currency', 'generatedAt', 'completeness', 'warnings', 'comparisonStart', 'comparisonEnd',
        'rowType', 'providerConversionValue', 'attributionStatus', 'attributionModel', 'attributionModelVersion',
        'reportKind', 'dataSource', 'statusFilter', 'unavailableAccountScopeKeys', 'financialDefinitions', 'finality', 'partialMetrics', 'cashAvailability', 'cashGross', 'cashRefunds', 'cashNet', 'cashPaymentCount', 'cashRefundCount',
      ]),
      ...exportRows.map((row) => joinCsvRow([...row, ...Array<string>(6).fill('')])),
      ...cashRows.map((row) => joinCsvRow(row)),
    ].join('\n');
  }
}
