import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { EmailService } from '../../../services/emailService';
import { TelegramService } from '../delivery/telegramService';
import { SlackNotificationService } from '../delivery/slackNotificationService';
import { FxRateService } from '../money/fxRateService';
import {
  buildEmailHtml,
  buildReportDetailsUrl,
  buildTelegramMessage,
} from '../reportMessages/deliveryFormatting';
import { isLegacySyntheticReportRun } from '../syntheticData/legacySyntheticData';
import type { ReportContentMode } from '../reportData/customReportTemplate';
import {
  getConfig as getReportConfig,
  updateConfig as updateReportConfig,
} from '../reportData/reportConfigService';
import { ReportRunsService } from './reportRunsService';
import { isPublishedReportRun } from '../reportData/reportRunKinds';
import { getReportBreakdown } from '../reportData/reportBreakdown';
import { getReportConversionBreakdown } from '../reportData/reportConversionBreakdown';
import { ReportDataReader } from '../reportData/reportDataReader';
import { buildInsightDeliveryContent } from '../reportMessages/reportDeliveryContent';
import { ReportDeliveryService } from '../reportMessages/reportDeliveryService';
import { ReportGenerationService } from './reportGenerationService';
import { getReportHourly } from '../reportData/reportHourly';
import type { ReportBreakdownInput, ReportComparisonInput, ReportViewInput } from '../reportData/reportReadContext';
import { getReportDistribution, getReportSummary, getReportTrend } from '../reportData/reportReadModels';
import { formatPeriodLabelFromRange, toUtcDate } from '../reportContract/reportRanges';
import {
  buildStoredRunRange,
  extractStoredReportSummary,
  formatStoredPeriodLabel,
  mapStoredRows,
} from '../reportData/storedRuns';
import { OperatorAlertService } from '../reportMessages/operatorAlertService';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope, tenantWhere } from '../workspace/workspaceTenant';
import {
  ComparisonModeSlug,
  DeliveryCadenceSlug,
  DeliveryChannelSlug,
  OperatorMinimumSeverity,
  ReportPeriodSlug,
  platformSlugToDb,
  reportPeriodSlugToDb,
} from '../types';

export { buildEmailHtml, buildReportDetailsUrl, buildTelegramMessage };
export { resolveReportRanges } from '../reportContract/reportRanges';
export { identifyIssues, summarizeRows } from '../reportData/reportSummaries';

function isReadableStoredReportRun(reportRun: { status?: string | null; campaignRows: Array<{ accountId: string; campaignId: string }> }) {
  return isPublishedReportRun(reportRun) && !isLegacySyntheticReportRun(reportRun);
}

function buildAdminReportTestNotice(userId: string, recipientEmail: string) {
  const entities: Record<string, string> = {
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    '"': '&quot;',
  };
  const escapeHtml = (value: string) => value.replace(/[<>&"]/g, (character) => entities[character]);
  const escapedRecipient = escapeHtml(recipientEmail);
  const escapedUserId = escapeHtml(userId);

  return {
    html: `<div style="margin: 0 0 18px; padding: 12px 14px; border-radius: 12px; background: #fff7d6; color: #604500; font: 14px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;"><strong>Admin test email.</strong> This report preview was sent to ${escapedRecipient} for user ${escapedUserId}. Scheduled delivery settings were not changed.</div>`,
    text: `ADMIN TEST EMAIL\nThis report preview was sent to ${recipientEmail} for user ${userId}. Scheduled delivery settings were not changed.\n\n`,
  };
}

/**
 * The reporting entry point for routes, jobs and scripts. It wires the reporting parts together
 * and leaves the work to them.
 */
export class ReportingService {
  private readonly reader: ReportDataReader;
  private readonly delivery: ReportDeliveryService;
  private readonly generation: ReportGenerationService;
  private readonly runs: ReportRunsService;
  private readonly emailService: EmailService;

  constructor(
    telegramService = new TelegramService(),
    emailService = new EmailService(),
    fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService(),
    slackNotificationService = new SlackNotificationService(),
    operatorAlertService = new OperatorAlertService(),
  ) {
    this.emailService = emailService;
    this.reader = new ReportDataReader(fxRateService);
    this.delivery = new ReportDeliveryService(telegramService, emailService, slackNotificationService, operatorAlertService);
    this.generation = new ReportGenerationService({
      reader: this.reader,
      deliverReport: (...args) => this.delivery.deliverReport(...args),
      afterReportDelivered: (...args) => this.delivery.raiseUrgentAlerts(...args),
    });
    this.runs = new ReportRunsService((...args) => this.delivery.deliverReport(...args));
  }

  getReportTrend(scope: AdPulseTenantScope, input?: ReportViewInput & ReportComparisonInput) {
    return getReportTrend(this.reader, scope, input);
  }

  getReportSummary(scope: AdPulseTenantScope, input?: ReportViewInput & ReportComparisonInput) {
    return getReportSummary(this.reader, scope, input);
  }

  getReportDistribution(scope: AdPulseTenantScope, input?: ReportViewInput) {
    return getReportDistribution(this.reader, scope, input);
  }

  getReportBreakdown(scope: AdPulseTenantScope, input?: ReportBreakdownInput) {
    return getReportBreakdown(this.reader, scope, input);
  }

  getReportConversionBreakdown(scope: AdPulseTenantScope, input?: ReportViewInput) {
    return getReportConversionBreakdown(this.reader, scope, input);
  }

  getReportHourly(scope: AdPulseTenantScope, input?: ReportViewInput) {
    return getReportHourly(this.reader, scope, input);
  }

  getDailySpendRows(...args: Parameters<ReportDataReader['getDailySpendRows']>) {
    return this.reader.getDailySpendRows(...args);
  }

  generateReport(...args: Parameters<ReportGenerationService['generateReport']>) {
    return this.generation.generateReport(...args);
  }

  bootstrapReportHistoryIfNeeded(scope: AdPulseTenantScope) {
    return this.generation.bootstrapReportHistoryIfNeeded(scope);
  }

  async getConfig(scope: AdPulseTenantScope, options?: { createIfMissing?: boolean }) {
    return getReportConfig(scope, options);
  }

  async updateConfig(
    scope: AdPulseTenantScope,
    input: {
      timezone: string;
      deliveryTime: string;
      deliveryCadence: DeliveryCadenceSlug;
      deliveryWeekday: number;
      reportPeriod: keyof typeof reportPeriodSlugToDb;
      comparisonMode: ComparisonModeSlug;
      funnelType?: import('../adMetrics/accountInterpretation').FunnelType;
      primaryKpi?: import('../adMetrics/accountInterpretation').PrimaryKpi;
      primaryKpiMode?: 'auto' | 'manual';
      includedPlatforms: Array<keyof typeof platformSlugToDb>;
      includedAccountIds: string[];
      deliveryChannels: DeliveryChannelSlug[];
      reportContentMode?: ReportContentMode;
      customReportTemplate?: string | null;
      isEnabled: boolean;
      dailyBriefEnabled?: boolean;
      urgentAlertsEnabled?: boolean;
      quietHoursStart?: string | null;
      quietHoursEnd?: string | null;
      minimumSeverity?: OperatorMinimumSeverity;
      weakSignalAlertsEnabled?: boolean;
    },
  ) {
    return updateReportConfig(scope, input);
  }

  async sendTelegramOnDemandReport(scope: AdPulseTenantScope, reportPeriod: ReportPeriodSlug) {
    return this.generateReport(scope, true, {
      reportPeriod,
      deliveryChannels: ['telegram'],
      telegramForce: true,
    });
  }

  async sendLatestReportEmailTest(scope: AdPulseTenantScope, recipientEmail: string) {
    const resolvedScope = await resolveTenantWorkspaceScope(scope);
    const userId = getTenantUserId(resolvedScope);

    this.emailService.ensureConfigured();

    const reportRuns = await prisma.reportRun.findMany({
      where: { ...tenantWhere(resolvedScope), status: { not: 'INTERRUPTED' }, OR: [{ kind: null }, { kind: { not: 'DAILY_SNAPSHOT' } }] },
      include: { campaignRows: true },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    const reportRun = reportRuns.find(isReadableStoredReportRun);

    if (!reportRun) {
      throw new BadRequestError('No completed report run is available for this user');
    }

    const storedSummary = extractStoredReportSummary(reportRun.summary);
    const storedRange = buildStoredRunRange(reportRun);
    const delivery = await buildInsightDeliveryContent(resolvedScope, {
      range: storedRange,
      periodLabel: formatStoredPeriodLabel(reportRun.periodStart, reportRun.periodEnd),
      runId: reportRun.id,
      reportSummary: storedSummary.summary,
      conversionBreakdown: storedSummary.conversionBreakdown || null,
      currency: storedSummary.currency,
      reportRows: mapStoredRows(reportRun.campaignRows),
      useLatestInsightsView: true,
      allowReadMaintenance: false,
      warnings: storedSummary.warnings,
    }, (nextScope) => this.bootstrapReportHistoryIfNeeded(nextScope));
    const deliveryRange = delivery.range || storedRange;
    const periodLabel = formatPeriodLabelFromRange(deliveryRange);
    const subject = `[Test] AdPulse brief - ${periodLabel}`;
    const testNotice = buildAdminReportTestNotice(userId, recipientEmail);
    const sent = await this.emailService.sendAdPulseReportTestEmail({
      to: recipientEmail,
      subject,
      html: `${testNotice.html}${delivery.html}`,
      text: `${testNotice.text}${delivery.message}`,
    });

    if (!sent) {
      throw new BadRequestError('Report email test could not be sent');
    }

    return {
      sent,
      runId: reportRun.id,
      to: recipientEmail,
      subject,
      periodStart: toUtcDate(deliveryRange.start).toISOString(),
      periodEnd: toUtcDate(deliveryRange.end, true).toISOString(),
    };
  }

  async resendLatestRun(scope: AdPulseTenantScope) {
    return this.runs.resendLatestRun(scope);
  }

  async listRuns(scope: AdPulseTenantScope) {
    return this.runs.listRuns(scope);
  }

  async getLatestRun(scope: AdPulseTenantScope) {
    return this.runs.getLatestRun(scope);
  }

  async getRun(scope: AdPulseTenantScope, runId: string) {
    return this.runs.getRun(scope, runId);
  }

  async exportRunCsv(scope: AdPulseTenantScope, runId: string) {
    return this.runs.exportRunCsv(scope, runId);
  }
}
