import type { StoredDeliveryDecisionPayload } from '../reportData/deliveryDecision';
import { buildStoredRunRange, extractStoredReportSummary, formatStoredPeriodLabel } from '../reportData/storedRuns';
import type { DateRange, ReportBriefMetadata, ReportDataWarning } from '../types';
import {
  buildInsightsDetailsUrl,
  buildPlainTextEmailHtml,
  buildReportDetailsUrl,
  buildStoredDeliveryDecisionPayload,
  renderStoredDeliveryDecisionHtml,
  renderStoredDeliveryDecisionTelegram,
} from './deliveryFormatting';
import type { OperatorAlertEvaluationSnapshot } from './operatorAlertRules';

export type InsightDeliveryContent = {
  decision: StoredDeliveryDecisionPayload | null;
  message: string;
  html: string;
  range?: DateRange;
  brief?: ReportBriefMetadata;
  warnings?: ReportDataWarning[];
  urgentAlertSnapshot?: OperatorAlertEvaluationSnapshot;
};

type StoredRunDeliveryRecord = {
  id: string;
  summary: unknown;
  message: string | null;
  periodStart: Date;
  periodEnd: Date;
};

type StoredRunDeliverySource =
  | {
      kind: 'saved_decision';
      decision: StoredDeliveryDecisionPayload;
      detailsUrl: string | null;
    }
  | {
      kind: 'stored_message';
      message: string;
    }
  | {
      kind: 'snapshot_rebuild';
      decision: StoredDeliveryDecisionPayload;
      detailsUrl: string | null;
    };

function buildStoredRunDetailsUrl(
  reportRun: StoredRunDeliveryRecord,
  storedSummary = extractStoredReportSummary(reportRun.summary),
): string | null {
  return buildReportDetailsUrl(process.env.FRONTEND_URL, buildStoredRunRange(reportRun), reportRun.id, {
    attributionModel: storedSummary.attributionModel,
  });
}

// Saved-run preview and resend must stay anchored to the saved run itself, never fresh insight history.
function resolveStoredRunDeliverySource(
  reportRun: StoredRunDeliveryRecord,
  storedSummary = extractStoredReportSummary(reportRun.summary),
): StoredRunDeliverySource {
  const briefRange = storedSummary.brief?.provenance.range;
  const reportRange = buildStoredRunRange(reportRun);
  const detailsUrl = briefRange && (briefRange.start !== reportRange.start || briefRange.end !== reportRange.end)
    ? buildInsightsDetailsUrl(process.env.FRONTEND_URL, briefRange, {
        accountIds: storedSummary.brief?.provenance.accountIds,
        workspaceId: storedSummary.brief?.provenance.workspaceId,
        fullScope: true,
      })
    : buildStoredRunDetailsUrl(reportRun, storedSummary);

  if (storedSummary.deliveryDecision) {
    return {
      kind: 'saved_decision',
      decision: storedSummary.deliveryDecision,
      detailsUrl,
    };
  }

  if (reportRun.message) {
    return {
      kind: 'stored_message',
      message: reportRun.message,
    };
  }

  return {
    kind: 'snapshot_rebuild',
    decision: buildFallbackStoredRunDecision(reportRun, storedSummary),
    detailsUrl,
  };
}

export function resolveStoredRunPreviewMessage(
  reportRun: StoredRunDeliveryRecord,
  storedSummary = extractStoredReportSummary(reportRun.summary),
): string | null {
  const source = resolveStoredRunDeliverySource(reportRun, storedSummary);

  if (source.kind === 'stored_message') {
    return source.message;
  }

  return renderStoredDeliveryDecisionTelegram(source.decision, {
    detailsUrl: source.detailsUrl,
  });
}

function buildFallbackStoredRunDecision(
  reportRun: StoredRunDeliveryRecord,
  storedSummary = extractStoredReportSummary(reportRun.summary),
): StoredDeliveryDecisionPayload {
  return buildStoredDeliveryDecisionPayload(formatStoredPeriodLabel(reportRun.periodStart, reportRun.periodEnd), {
    summary: reportRun.message?.trim() || 'Saved delivery snapshot.',
    currency: storedSummary.currency,
    reportSummary: storedSummary.currency ? storedSummary.summary : null,
    comparisonSummary: null,
    conversionBreakdown: storedSummary.currency ? storedSummary.conversionBreakdown || null : null,
    warnings: storedSummary.warnings,
    insights: [],
  });
}

export function buildStoredRunDeliveryContent(reportRun: StoredRunDeliveryRecord): InsightDeliveryContent {
  const storedSummary = extractStoredReportSummary(reportRun.summary);
  const source = resolveStoredRunDeliverySource(reportRun, storedSummary);

  if (source.kind === 'stored_message') {
    return {
      decision: null,
      message: source.message,
      html: buildPlainTextEmailHtml(source.message),
      range: storedSummary.brief?.provenance.range,
      brief: storedSummary.brief,
    };
  }

  return {
    decision: source.decision,
    range: storedSummary.brief?.provenance.range,
    brief: storedSummary.brief,
    message: renderStoredDeliveryDecisionTelegram(source.decision, { detailsUrl: source.detailsUrl }),
    html: renderStoredDeliveryDecisionHtml(source.decision, { detailsUrl: source.detailsUrl }),
  };
}
