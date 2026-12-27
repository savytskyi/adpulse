import type { DailyInsight, InsightMetricName, InsightSeverity } from '../insights/types';
import {
  detectPaymentAnomalies,
  type OperationalAnomaly,
  type PaymentAnomalyInput,
} from '../insights/anomalyDetection';
import type { PaymentsReportResponse } from '../payments/paymentTypes';
import type { OperatorMinimumSeverity, ReportSummary } from '../types';

export type OperatorAlertRuleKey =
  | 'tracking_broken'
  | 'severe_spend_spike'
  | 'severe_spend_drop'
  | 'wasted_spend'
  | 'performance_collapse'
  | 'audience_churn_spike'
  | 'payment_revenue_anomaly'
  | 'no_meaningful_signal';

export type OperatorAlertCandidate = {
  ruleKey: OperatorAlertRuleKey;
  entityKey: string;
  severity: InsightSeverity;
  title: string;
  whatHappened: string;
  whyItMatters: string;
  recommendedAction: string;
  confidence: number;
  fingerprint: string;
  cooldownHours?: number;
};

export type OperatorAlertEvaluationSnapshot = {
  insights: DailyInsight[];
  anomalies?: OperationalAnomaly[];
  paymentsReport?: Pick<PaymentsReportResponse, 'currency' | 'summary' | 'comparison'> | null;
  reportSummary?: ReportSummary | null;
  comparisonSummary?: ReportSummary | null;
};

export type PaymentAlertInput = PaymentAnomalyInput;

const severityRank: Record<InsightSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const weakSignalBuckets = new Set(['low_volume', 'too_new', 'limited_trend', 'sparse_outcomes']);
const weakPrimaryGoals = new Set(['traffic', 'awareness', 'engagement', 'audience_growth']);
const collapseMetricNames: InsightMetricName[] = ['cpa', 'costPerInstagramFollow', 'costPerInstagramProfileVisit', 'roas', 'conversions', 'revenue'];

function round(value: number) {
  return Math.round(value);
}

function roundToBucket(value: number | null | undefined, bucketSize: number) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'n/a';
  }

  return String(Math.round(value / bucketSize) * bucketSize);
}

function sentence(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) {
    return '';
  }

  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export function meetsMinimumSeverity(severity: InsightSeverity, minimumSeverity: OperatorMinimumSeverity) {
  return severityRank[severity] >= severityRank[minimumSeverity];
}

function confidenceLevel(insight: DailyInsight) {
  if (insight.priority?.confidenceLevel) {
    return insight.priority.confidenceLevel;
  }

  if (insight.confidence >= 0.8) {
    return 'high';
  }

  if (insight.confidence >= 0.55) {
    return 'medium';
  }

  return 'low';
}

function entityKey(insight: DailyInsight) {
  return [
    insight.platform || 'all',
    insight.accountId || 'account',
    insight.entityLevel,
    insight.entityId,
  ].join(':');
}

function fingerprint(ruleKey: OperatorAlertRuleKey, insight: DailyInsight, extra: string) {
  return [ruleKey, entityKey(insight), extra].join('|');
}

function anomalyEntityKey(anomaly: OperationalAnomaly) {
  return [
    anomaly.platform || 'all',
    anomaly.accountId || anomaly.entityLevel,
    anomaly.entityLevel,
    anomaly.entityId,
  ].join(':');
}

function anomalyFingerprint(ruleKey: OperatorAlertRuleKey, anomaly: OperationalAnomaly) {
  const metricSignature = Object.entries(anomaly.relatedMetrics)
    .map(([metricName, metric]) => `${metricName}:${roundToBucket(metric.current, 25)}:${roundToBucket(metric.baseline, 25)}:${roundToBucket(metric.deltaPercentage, 10)}`)
    .sort()
    .join(',');
  return [ruleKey, anomalyEntityKey(anomaly), anomaly.type, metricSignature].join('|');
}

function metricDelta(insight: DailyInsight, metricName: InsightMetricName) {
  return insight.metrics?.[metricName]?.deltaPercentage ?? null;
}

function currentMetric(insight: DailyInsight, metricName: InsightMetricName) {
  return insight.metrics?.[metricName]?.current ?? null;
}

function baselineMetric(insight: DailyInsight, metricName: InsightMetricName) {
  return insight.metrics?.[metricName]?.baseline ?? null;
}

function hasWeakOrLearningSignal(insight: DailyInsight) {
  return Boolean(
    insight.isProvisional
    || insight.priorityGroup === 'learning'
    || insight.decisionReadiness === 'too_early'
    || (insight.signalBucket && weakSignalBuckets.has(insight.signalBucket)),
  );
}

function hasHighConfidenceActionableEvidence(insight: DailyInsight) {
  return confidenceLevel(insight) === 'high'
    && insight.confidence >= 0.8
    && insight.evidenceStrength === 'strong'
    && insight.decisionReadiness === 'actionable'
    && insight.actionability !== 'watch'
    && !hasWeakOrLearningSignal(insight);
}

function hasEnoughSpendEvidence(insight: DailyInsight, minimumSpend: number, minimumClicks = 0) {
  const spend = currentMetric(insight, 'spend') || 0;
  const clicks = currentMetric(insight, 'clicks') || 0;
  return spend >= minimumSpend && clicks >= minimumClicks;
}

function hasStrongAttributionContext(insight: DailyInsight) {
  const context = insight.context;
  if (!context) {
    return false;
  }

  return context.attributionQuality === 'strong'
    && !weakPrimaryGoals.has(context.primaryGoal)
    && context.evidenceQuality === 'strong';
}

function hasMajorCollapse(insight: DailyInsight) {
  return collapseMetricNames.some((metricName) => {
    const delta = metricDelta(insight, metricName);
    const baseline = baselineMetric(insight, metricName);
    if (delta === null) {
      return false;
    }

    if (metricName === 'cpa' || metricName === 'costPerInstagramFollow' || metricName === 'costPerInstagramProfileVisit') {
      return baseline !== null && baseline > 0 && delta >= 60;
    }

    return baseline !== null && baseline > 0 && delta <= -50;
  });
}

function hasNoMeaningfulSignal(insight: DailyInsight) {
  const results = [currentMetric(insight, 'conversions'), currentMetric(insight, 'instagramFollows'), currentMetric(insight, 'instagramProfileVisits')]
    .filter((value): value is number => value !== null && value !== undefined);
  // Without any reported result there is no evidence of zero results.
  return results.length > 0 && results.every((value) => value <= 0) && (currentMetric(insight, 'revenue') || 0) <= 0;
}

function buildInsightAlert(input: {
  ruleKey: OperatorAlertRuleKey;
  insight: DailyInsight;
  title: string;
  whyItMatters: string;
  recommendedAction?: string;
  fingerprintExtra: string;
  cooldownHours?: number;
}): OperatorAlertCandidate {
  const insight = input.insight;
  const scope = insight.entityName || insight.entityId;
  const happened = sentence(insight.whatHappened || insight.why || input.title);
  const recommendedAction = sentence(input.recommendedAction || insight.action || 'Review the latest report before changing spend.');

  return {
    ruleKey: input.ruleKey,
    entityKey: entityKey(insight),
    severity: insight.severity === 'critical' ? 'critical' : 'high',
    title: input.title,
    whatHappened: `${scope}: ${happened}`,
    whyItMatters: sentence(input.whyItMatters),
    recommendedAction,
    confidence: insight.confidence,
    fingerprint: fingerprint(input.ruleKey, insight, input.fingerprintExtra),
    cooldownHours: input.cooldownHours,
  };
}

function buildTrackingInsightAlert(insight: DailyInsight): OperatorAlertCandidate | null {
  const spend = currentMetric(insight, 'spend') || 0;
  const clicks = currentMetric(insight, 'clicks') || 0;
  if (confidenceLevel(insight) !== 'high' || insight.confidence < 0.85 || hasWeakOrLearningSignal(insight) || (spend < 30 && clicks < 20)) {
    return null;
  }

  return buildInsightAlert({
    ruleKey: 'tracking_broken',
    insight,
    title: 'Tracking broken',
    whyItMatters: 'Ad performance decisions are unsafe while reporting or conversion tracking is inconsistent.',
    recommendedAction: insight.action || 'Check provider sync and conversion tracking before changing budgets.',
    fingerprintExtra: `tracking:${roundToBucket(spend, 25)}:${roundToBucket(clicks, 25)}`,
    cooldownHours: 12,
  });
}

function buildWastedSpendAlert(insight: DailyInsight): OperatorAlertCandidate | null {
  const spend = currentMetric(insight, 'spend') || 0;
  const clicks = currentMetric(insight, 'clicks') || 0;
  if (!hasHighConfidenceActionableEvidence(insight) || spend < 100 || clicks < 80) {
    return null;
  }

  return buildInsightAlert({
    ruleKey: 'wasted_spend',
    insight,
    title: 'High-confidence wasted spend',
    whyItMatters: 'Enough spend and traffic have accumulated that leaving this unchanged is likely to keep wasting budget.',
    fingerprintExtra: `waste:${roundToBucket(spend, 50)}:${roundToBucket(clicks, 50)}`,
    cooldownHours: 48,
  });
}

function buildPerformanceCollapseAlert(insight: DailyInsight): OperatorAlertCandidate | null {
  if (!hasHighConfidenceActionableEvidence(insight) || !hasStrongAttributionContext(insight) || !hasEnoughSpendEvidence(insight, 75) || !hasMajorCollapse(insight)) {
    return null;
  }

  return buildInsightAlert({
    ruleKey: 'performance_collapse',
    insight,
    title: 'Major CPA/ROAS collapse',
    whyItMatters: 'This campaign has strong attribution and a large enough efficiency break to justify urgent review.',
    fingerprintExtra: `collapse:${collapseMetricNames.map((metricName) => roundToBucket(metricDelta(insight, metricName), 10)).join(':')}`,
    cooldownHours: 48,
  });
}

function buildNoMeaningfulSignalAlert(insight: DailyInsight): OperatorAlertCandidate | null {
  if (!['traffic_without_results', 'funnel_mismatch'].includes(insight.type)) {
    return null;
  }

  if (!hasHighConfidenceActionableEvidence(insight) || !hasEnoughSpendEvidence(insight, 100, 100) || !hasNoMeaningfulSignal(insight)) {
    return null;
  }

  if (insight.context && weakPrimaryGoals.has(insight.context.primaryGoal)) {
    return null;
  }

  return buildInsightAlert({
    ruleKey: 'no_meaningful_signal',
    insight,
    title: 'Active spend with no meaningful signal',
    whyItMatters: 'Spend is still active after enough evidence, but no meaningful outcome signal is present yet.',
    recommendedAction: insight.action || 'Review targeting, funnel, and tracking before allowing more spend.',
    fingerprintExtra: `no-signal:${roundToBucket(currentMetric(insight, 'spend'), 50)}:${roundToBucket(currentMetric(insight, 'clicks'), 50)}`,
    cooldownHours: 48,
  });
}

export function buildInsightAlertCandidates(input: {
  insights: DailyInsight[];
  minimumSeverity: OperatorMinimumSeverity;
  weakSignalAlertsEnabled: boolean;
}): OperatorAlertCandidate[] {
  const candidates: OperatorAlertCandidate[] = [];

  input.insights.forEach((insight) => {
    if (!meetsMinimumSeverity(insight.severity, input.minimumSeverity)) {
      return;
    }

    if (insight.type === 'data_tracking_issue') {
      const alert = buildTrackingInsightAlert(insight);
      if (alert) candidates.push(alert);
      return;
    }

    if (insight.type === 'wasted_spend') {
      const alert = buildWastedSpendAlert(insight);
      if (alert) candidates.push(alert);
      return;
    }

    if (insight.type === 'performance_drop' || insight.type === 'cost_increase') {
      const alert = buildPerformanceCollapseAlert(insight);
      if (alert) candidates.push(alert);
      return;
    }

    const noSignalAlert = buildNoMeaningfulSignalAlert(insight);
    if (noSignalAlert) {
      candidates.push(noSignalAlert);
    }
  });

  return candidates;
}

function anomalyMetric(anomaly: OperationalAnomaly, metricName: string) {
  return anomaly.relatedMetrics[metricName] || null;
}

function buildAnomalyAlert(input: {
  ruleKey: OperatorAlertRuleKey;
  anomaly: OperationalAnomaly;
  title: string;
  whyItMatters: string;
  severity?: InsightSeverity;
  cooldownHours?: number;
}): OperatorAlertCandidate {
  const anomaly = input.anomaly;
  const scope = anomaly.entityName || anomaly.entityId;
  return {
    ruleKey: input.ruleKey,
    entityKey: anomalyEntityKey(anomaly),
    severity: input.severity || anomaly.severity,
    title: input.title,
    whatHappened: `${scope}: ${sentence(anomaly.explanation)}`,
    whyItMatters: sentence(input.whyItMatters),
    recommendedAction: sentence(anomaly.suggestedAction),
    confidence: anomaly.confidence,
    fingerprint: anomalyFingerprint(input.ruleKey, anomaly),
    cooldownHours: input.cooldownHours,
  };
}

function buildTrackingAnomalyAlert(anomaly: OperationalAnomaly): OperatorAlertCandidate | null {
  const spend = anomalyMetric(anomaly, 'spend')?.current || 0;
  const clicks = anomalyMetric(anomaly, 'clicks')?.current || 0;
  if (anomaly.confidence < 0.9 || (spend < 30 && clicks < 20)) {
    return null;
  }

  return buildAnomalyAlert({
    ruleKey: 'tracking_broken',
    anomaly,
    title: 'Tracking broken',
    whyItMatters: 'Ad performance decisions are unsafe while reporting or conversion tracking is inconsistent.',
    cooldownHours: 12,
  });
}

function buildSpendSpikeAnomalyAlert(anomaly: OperationalAnomaly): OperatorAlertCandidate | null {
  const spend = anomalyMetric(anomaly, 'spend');
  const currentSpend = spend?.current || 0;
  const delta = spend?.deltaPercentage ?? null;
  if (delta === null || anomaly.confidence < 0.85) {
    return null;
  }

  const severeSpike = (currentSpend >= 100 && delta >= 150) || (currentSpend >= 250 && delta >= 100);
  if (!severeSpike) {
    return null;
  }

  return buildAnomalyAlert({
    ruleKey: 'severe_spend_spike',
    anomaly,
    title: 'Severe spend spike',
    whyItMatters: 'Spend has moved far enough to create budget risk if this was not intentional.',
    severity: anomaly.severity === 'critical' ? 'critical' : 'high',
    cooldownHours: 24,
  });
}

function buildSpendDropAnomalyAlert(anomaly: OperationalAnomaly): OperatorAlertCandidate | null {
  const spend = anomalyMetric(anomaly, 'spend');
  const currentSpend = spend?.current || 0;
  const baselineSpend = spend?.baseline || 0;
  const delta = spend?.deltaPercentage ?? null;
  if (delta === null || anomaly.confidence < 0.78) {
    return null;
  }

  const severeDrop = baselineSpend >= 100 && currentSpend <= baselineSpend * 0.3 && delta <= -70;
  if (!severeDrop) {
    return null;
  }

  return buildAnomalyAlert({
    ruleKey: 'severe_spend_drop',
    anomaly,
    title: 'Severe spend drop',
    whyItMatters: 'Delivery may have stopped or throttled enough to invalidate normal performance reads.',
    severity: anomaly.severity === 'critical' ? 'critical' : 'high',
    cooldownHours: 24,
  });
}

export function buildAnomalyAlertCandidates(input: {
  anomalies: OperationalAnomaly[];
  minimumSeverity: OperatorMinimumSeverity;
  weakSignalAlertsEnabled: boolean;
}): OperatorAlertCandidate[] {
  return input.anomalies.flatMap((anomaly) => {
    let alert: OperatorAlertCandidate | null = null;
    if (anomaly.type === 'tracking_broken') {
      alert = buildTrackingAnomalyAlert(anomaly);
    } else if (anomaly.type === 'spend_spike') {
      alert = buildSpendSpikeAnomalyAlert(anomaly);
    } else if (anomaly.type === 'spend_drop') {
      alert = buildSpendDropAnomalyAlert(anomaly);
    }

    return alert && meetsMinimumSeverity(alert.severity, input.minimumSeverity) ? [alert] : [];
  });
}

function paymentDropIsMaterial(input: PaymentAlertInput) {
  if (!input.previous) {
    return false;
  }

  const drop = input.previous.netReceived - input.current.netReceived;
  return input.previous.paymentCount >= 3
    && input.previous.netReceived >= 100
    && input.current.netReceived <= input.previous.netReceived * 0.5
    && drop >= 75;
}

function refundSpikeIsMaterial(input: PaymentAlertInput) {
  if (!input.previous) {
    return false;
  }

  return input.current.refunds >= Math.max(input.previous.refunds * 3, input.current.grossReceived * 0.35, 75);
}

export function buildPaymentAlertCandidates(input: PaymentAlertInput): OperatorAlertCandidate[] {
  const paymentDrop = paymentDropIsMaterial(input);
  const refundSpike = refundSpikeIsMaterial(input);

  return detectPaymentAnomalies(input).flatMap((anomaly) => {
    if (anomaly.entityId === 'net_received') {
      if (!paymentDrop) {
        return [];
      }

      return [{
        ruleKey: 'payment_revenue_anomaly' as const,
        entityKey: 'payments:net_received',
        severity: anomaly.severity,
        title: 'Payment/revenue anomaly',
        whatHappened: sentence(anomaly.explanation),
        whyItMatters: 'Revenue or checkout data changed enough to make ad-performance decisions unreliable until payment health is checked.',
        recommendedAction: sentence(anomaly.suggestedAction),
        confidence: anomaly.confidence,
        fingerprint: anomalyFingerprint('payment_revenue_anomaly', anomaly),
        cooldownHours: 12,
      } satisfies OperatorAlertCandidate];
    }

    if (!refundSpike) {
      return [];
    }

    return [{
      ruleKey: 'payment_revenue_anomaly' as const,
      entityKey: 'payments:refunds',
      severity: anomaly.severity,
      title: 'Refund spike',
      whatHappened: sentence(anomaly.explanation),
      whyItMatters: 'Refund pressure can hide real acquisition performance and should be checked before scaling.',
      recommendedAction: sentence(anomaly.suggestedAction),
      confidence: anomaly.confidence,
      fingerprint: anomalyFingerprint('payment_revenue_anomaly', anomaly),
      cooldownHours: 12,
    } satisfies OperatorAlertCandidate];
  });
}

export function buildAudienceSummaryAlertCandidates(input: {
  current: ReportSummary | null | undefined;
  previous: ReportSummary | null | undefined;
  currency?: string | null;
}): OperatorAlertCandidate[] {
  const currentLoss = input.current?.audienceLoss ?? 0;
  const previousLoss = input.previous?.audienceLoss ?? 0;
  const currentNewAudience = input.current?.newAudience ?? 0;
  const lossIsMaterial = currentLoss >= 25
    && currentLoss >= Math.max(previousLoss * 2.5, currentNewAudience, 25);

  if (!lossIsMaterial) {
    return [];
  }

  const severity: InsightSeverity = currentLoss >= Math.max(75, previousLoss * 3) ? 'critical' : 'high';
  const confidence = severity === 'critical' ? 0.9 : 0.86;

  return [{
    ruleKey: 'audience_churn_spike',
    entityKey: 'audience:summary',
    severity,
    title: 'Major audience churn spike',
    whatHappened: `Audience loss reached ${round(currentLoss)} versus ${round(previousLoss)} in the comparison snapshot.`,
    whyItMatters: 'Audience churn is large enough to reduce downstream performance and can make spend look inefficient for the wrong reason.',
    recommendedAction: 'Check audience source health, content/community changes, and acquisition quality before scaling spend.',
    confidence,
    fingerprint: `audience_churn_spike|summary|${roundToBucket(currentLoss, 10)}:${roundToBucket(previousLoss, 10)}`,
    cooldownHours: 48,
  }];
}

export function buildOperatorAlertCandidates(input: {
  snapshot: OperatorAlertEvaluationSnapshot;
  minimumSeverity: OperatorMinimumSeverity;
  weakSignalAlertsEnabled: boolean;
}): OperatorAlertCandidate[] {
  const paymentReport = input.snapshot.paymentsReport;
  const alerts = [
    ...buildInsightAlertCandidates({
      insights: input.snapshot.insights,
      minimumSeverity: input.minimumSeverity,
      weakSignalAlertsEnabled: input.weakSignalAlertsEnabled,
    }),
    ...buildAnomalyAlertCandidates({
      anomalies: input.snapshot.anomalies || [],
      minimumSeverity: input.minimumSeverity,
      weakSignalAlertsEnabled: input.weakSignalAlertsEnabled,
    }),
    ...(paymentReport?.summary && paymentReport.comparison ? buildPaymentAlertCandidates({
      currency: paymentReport.currency,
      current: paymentReport.summary,
      previous: paymentReport.comparison?.summary || null,
    }) : []),
    ...buildAudienceSummaryAlertCandidates({
      current: input.snapshot.reportSummary,
      previous: input.snapshot.comparisonSummary,
    }),
  ];

  return dedupeAlertCandidates(alerts)
    .filter((alert) => meetsMinimumSeverity(alert.severity, input.minimumSeverity));
}

function dedupeAlertCandidates(alerts: OperatorAlertCandidate[]) {
  return Array.from(alerts.reduce<Map<string, OperatorAlertCandidate>>((result, alert) => {
    const key = `${alert.ruleKey}:${alert.entityKey}`;
    const existing = result.get(key);
    if (!existing
      || severityRank[alert.severity] > severityRank[existing.severity]
      || (severityRank[alert.severity] === severityRank[existing.severity] && alert.confidence > existing.confidence)
    ) {
      result.set(key, alert);
    }

    return result;
  }, new Map()).values());
}

function formatConfidence(confidence: number) {
  return `${Math.round(Math.max(0, Math.min(1, confidence)) * 100)}%`;
}

function formatAlert(alert: OperatorAlertCandidate) {
  return [
    `${alert.severity.toUpperCase()}: ${alert.title}`,
    `What happened: ${sentence(alert.whatHappened)}`,
    `Why it matters: ${sentence(alert.whyItMatters)}`,
    `Recommended action: ${sentence(alert.recommendedAction)}`,
    `Confidence: ${formatConfidence(alert.confidence)}`,
  ].join('\n');
}

export function renderOperatorAlertMessage(alerts: OperatorAlertCandidate[], detailsUrl: string | null) {
  const orderedAlerts = [...alerts].sort((left, right) => severityRank[right.severity] - severityRank[left.severity]);
  const lines = [
    'AdPulse urgent alert',
    ...orderedAlerts.slice(0, 5).map(formatAlert),
    orderedAlerts.length > 5 ? `And ${orderedAlerts.length - 5} more urgent signals were grouped to avoid spam.` : null,
    detailsUrl ? `Link to Insights/Reports: ${detailsUrl}` : null,
  ].filter((line): line is string => Boolean(line));

  return lines.join('\n\n');
}
