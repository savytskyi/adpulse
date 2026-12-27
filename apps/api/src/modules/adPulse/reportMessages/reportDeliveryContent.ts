import { paymentCoverageWarning } from '../payments/paymentCoverage';
import { savePaymentReport, type PaymentsReportResponse } from '../payments/paymentTypes';
import { logger } from '../../../lib/logger';
import { hasPartialDataWarning } from '../reportContract/reportProvenance';
import {
  buildInsightsDetailsUrl,
  buildPlainTextEmailHtml,
  renderStoredDeliveryDecisionHtml,
  renderStoredDeliveryDecisionTelegram,
} from './deliveryFormatting';
import type { InsightDeliverySource } from './deliveryFormatting';
import {
  DEFAULT_CUSTOM_REPORT_TEMPLATE,
  buildCustomReportTemplateData,
  renderCustomReportTemplate,
  type ReportContentMode,
} from '../reportData/customReportTemplate';
import { buildOperatorBriefDecisionPayload } from './operatorBriefFormatting';
import { loadAudienceChannelDeliveryRows } from './audienceChannelDelivery';
import { buildOperationalAnomalyWarnings, mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import type {
  AdPlatformSlug,
  AttributedRevenueReconciliation,
  CampaignReportRow,
  ConversionBreakdownSummary,
  DateRange,
  ReportDataWarning,
  ReportSummary,
} from '../types';
import { formatPeriodLabelFromRange, shiftDateString } from '../reportContract/reportRanges';
import type { InsightDeliveryContent } from './storedRunMessages';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope } from '../workspace/workspaceTenant';

function buildLatestInsightsRange(anchorRange: DateRange): DateRange {
  return {
    start: shiftDateString(anchorRange.end, -13),
    end: anchorRange.end,
  };
}

/** Builds the brief for one report. It reads insights, payments and audience channels, and sends nothing. */
export async function buildInsightDeliveryContent(
  scope: AdPulseTenantScope,
  input: {
    range: DateRange;
    periodLabel: string;
    runId?: string;
    accountScopeKeys?: string[];
    platforms?: AdPlatformSlug[];
    reportSummary?: ReportSummary | null;
    paymentReport?: PaymentsReportResponse;
    comparisonSummary?: ReportSummary | null;
    comparisonRange?: DateRange | null;
    conversionBreakdown?: ConversionBreakdownSummary | null;
    currency?: string | null;
    reportingTimezone?: string;
    customReportTemplate?: string | null;
    reportContentMode?: ReportContentMode;
    reportRows?: CampaignReportRow[];
    attribution?: AttributedRevenueReconciliation;
    useLatestInsightsView?: boolean;
    allowReadMaintenance?: boolean;
    warnings?: ReportDataWarning[];
  },
  bootstrapReportHistory: (scope: AdPulseTenantScope) => Promise<boolean>,
): Promise<InsightDeliveryContent> {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const userId = getTenantUserId(resolvedScope);
  const { InsightsService } = await import('../insights/service');
  const insightsService = new InsightsService(
    undefined, undefined, undefined, undefined,
    bootstrapReportHistory,
  );
  const useLatestInsightsView = input.useLatestInsightsView === true && input.reportContentMode !== 'custom';
  const insightsRange = useLatestInsightsView ? buildLatestInsightsRange(input.range) : input.range;
  const deliveryPeriodLabel = useLatestInsightsView ? formatPeriodLabelFromRange(insightsRange) : input.periodLabel;
  const delivery = await insightsService.getDailyInsights(resolvedScope, {
    startDate: insightsRange.start,
    endDate: insightsRange.end,
    accountScopeKeys: input.accountScopeKeys,
    platforms: input.platforms,
    forceFresh: true,
    allowReadMaintenance: input.allowReadMaintenance,
    persistSnapshot: false,
    reportingTimezone: input.reportingTimezone,
  });
  const detailsUrl = buildInsightsDetailsUrl(process.env.FRONTEND_URL, insightsRange, {
    accountIds: delivery.provenance?.accountIds,
    workspaceId: resolvedScope.workspaceId,
    fullScope: useLatestInsightsView,
  });
  let paymentsReport: Awaited<ReturnType<typeof import('../payments/paymentReportingService').paymentReportingService.getPaymentsReport>> | null = null;
  let paymentsError: string | null = null;
  let audienceChannelRows: InsightDeliverySource['audienceChannelRows'] = [];
  const audienceWarnings: string[] = [];
  const audienceRows: InsightDeliverySource['audienceRows'] = [];

  try {
    const { paymentReportingService } = await import('../payments/paymentReportingService');
    paymentsReport = !useLatestInsightsView && input.paymentReport ? input.paymentReport : await paymentReportingService.getPaymentsReport(resolvedScope, {
      startDate: insightsRange.start,
      endDate: insightsRange.end,
      reportingCurrency: input.currency ?? undefined,
      ...(input.reportingTimezone ? { reportingTimezone: input.reportingTimezone } : {}),
    });
    const expectedTimezone = delivery.provenance?.timezone || input.reportingTimezone;
    if (paymentsReport.startDate !== insightsRange.start || paymentsReport.endDate !== insightsRange.end
      || (expectedTimezone && paymentsReport.timezone !== expectedTimezone)) {
      paymentsReport = null;
      throw new Error('Payments scope differs from the brief period or timezone');
    }
  } catch (error) {
    paymentsError = 'Payment data could not be loaded for this brief.';
    logger.warn('report_delivery_payments_failed', {
      userId,
      workspaceId: resolvedScope.workspaceId,
      range: insightsRange,
      error,
    });
  }

  if (input.reportContentMode !== 'custom') {
    try {
      audienceChannelRows = await loadAudienceChannelDeliveryRows(resolvedScope, insightsRange, useLatestInsightsView ? undefined : input.comparisonRange);
    } catch (error) {
      audienceWarnings.push('Audience channel data could not be loaded for this brief.');
      logger.warn('report_delivery_audience_channels_failed', {
        userId,
        workspaceId: resolvedScope.workspaceId,
        range: insightsRange,
        error,
      });
    }
  }

  const sourceWarnings = useLatestInsightsView ? [] : input.warnings || [];
  const warnings = mergeReportDataWarnings(
    sourceWarnings,
    buildOperationalAnomalyWarnings(delivery.anomalies || []),
  );
  const deliveryReportSummary = useLatestInsightsView ? null : input.reportSummary;
  const deliveryComparisonSummary = useLatestInsightsView ? null : input.comparisonSummary;
  const deliveryConversionBreakdown = useLatestInsightsView ? null : input.conversionBreakdown;
  const briefWarnings = [...new Set([
    ...(delivery.provenance?.warnings || []),
    ...warnings.map((warning) => warning.message),
    ...(paymentsError ? [paymentsError] : []),
    ...(paymentsReport?.provenance?.warnings || []),
    ...audienceWarnings,
  ])];
  const brief = {
    reportRunId: input.runId,
    ...(paymentsReport ? { cash: savePaymentReport(paymentsReport) } : {}),
    provenance: {
      workspaceId: resolvedScope.workspaceId,
      accountScopeKeys: delivery.provenance?.accountScopeKeys || input.accountScopeKeys || [],
      accountIds: delivery.provenance?.accountIds,
      attributionModel: delivery.provenance?.attributionModel,
      attributionModelVersion: delivery.provenance?.attributionModelVersion,
      financialDefinitions: delivery.provenance?.financialDefinitions,
      source: delivery.provenance?.source,
      range: insightsRange,
      currency: delivery.provenance?.currency ?? input.currency ?? null,
      timezone: delivery.provenance?.timezone || input.reportingTimezone || 'UTC',
      generatedAt: new Date().toISOString(),
      completeness: paymentsError || audienceWarnings.length || (paymentsReport?.provenance?.completeness === 'partial' || paymentsReport?.provenance?.completeness === 'unavailable')
        || hasPartialDataWarning(sourceWarnings)
        ? 'partial' as const : delivery.provenance?.completeness ?? 'unknown' as const,
      warnings: briefWarnings,
    },
    warnings,
  };
  const deliverySource = {
    ...delivery,
    currency: useLatestInsightsView ? delivery.provenance?.currency ?? input.currency : input.currency,
    reportSummary: deliveryReportSummary,
    comparisonSummary: deliveryComparisonSummary,
    conversionBreakdown: deliveryConversionBreakdown,
    paymentsReport,
    paymentsError,
    audienceChannelRows,
    audienceRows,
    reportRows: useLatestInsightsView ? undefined : input.reportRows,
    dataCaveats: briefWarnings,
    sharedCaveats: delivery.sharedCaveats,
    warnings,
  };

  if (input.reportContentMode === 'custom') {
    const template = input.customReportTemplate || DEFAULT_CUSTOM_REPORT_TEMPLATE;
    const rendered = renderCustomReportTemplate(
      template,
      buildCustomReportTemplateData({
        audienceRows,
        currency: input.currency,
        deliverySource,
        periodLabel: input.periodLabel,
        range: input.range,
        rows: input.reportRows || [],
        attribution: input.attribution,
        summary: input.reportSummary ?? null,
      }),
    );

    const cashNote = paymentsReport?.availability ? paymentCoverageWarning(paymentsReport.availability) : paymentsError;
    const message = cashNote && /\{(?:cash\.|for\s+\w+\s+in\s+revenue\b)/.test(template)
      ? `${rendered}\n\n${cashNote}` : rendered;
    return {
      decision: null,
      html: buildPlainTextEmailHtml(message),
      message,
      warnings,
      brief,
      range: insightsRange,
      urgentAlertSnapshot: {
        insights: delivery.insights,
        anomalies: delivery.anomalies || [],
        paymentsReport,
        reportSummary: input.reportSummary || null,
        comparisonSummary: input.comparisonSummary || null,
      },
    };
  }

  const decision = buildOperatorBriefDecisionPayload(deliveryPeriodLabel, deliverySource);

  return {
    decision,
    message: renderStoredDeliveryDecisionTelegram(decision, { detailsUrl }),
    html: renderStoredDeliveryDecisionHtml(decision, { detailsUrl }),
    warnings,
    brief,
    range: insightsRange,
    urgentAlertSnapshot: {
      insights: delivery.insights,
      anomalies: delivery.anomalies || [],
      paymentsReport,
      reportSummary: deliveryReportSummary || null,
      comparisonSummary: deliveryComparisonSummary || null,
    },
  };
}
