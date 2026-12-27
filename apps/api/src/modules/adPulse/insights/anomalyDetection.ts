import { normalizeReportCampaignStatus } from '../reportContract/reportRequestFilters';
import type { DateRange } from '../types';
import type { ResolvedAccountInterpretation } from '../adMetrics/accountInterpretation';
import { insightsConfig } from './config';
import type { CampaignDecisionContext } from './context';
import { assessEvidence } from './evidence';
import { dayCount, dayDifference, percentDelta, round } from './math';
import { formatDecimal } from './numberFormat';
import { resolveLowerLevel, selectScopeRows } from './rowScope';
import {
  metricCurrent,
  metricDelta,
  primaryResultCurrent,
  primaryResultDelta,
} from './ruleUtils';
import type {
  DailyMetricRow,
  EvaluatedEntity,
  InsightEntityLevel,
  InsightMetricDetails,
  InsightMetricName,
  InsightSeverity,
  RuleEvaluationContext,
} from './types';

export type OperationalAnomalyType =
  | 'tracking_broken'
  | 'spend_spike'
  | 'spend_drop'
  | 'budget_reset'
  | 'entity_paused'
  | 'entity_resumed'
  | 'learning_reset'
  | 'creative_fatigue'
  | 'attribution_lag'
  | 'conversion_drop'
  | 'revenue_payment_anomaly'
  | 'audience_churn_spike'
  | 'auction_pressure_spike'
  | 'delivery_volatility'
  | 'spend_pattern_changed'
  | 'possible_learning_instability';

export type OperationalAnomalyEntityLevel = InsightEntityLevel | 'payment' | 'audience';

export type OperationalAnomalyMetric = {
  current: number | null;
  baseline: number | null;
  deltaPercentage: number | null;
};

export type OperationalAnomaly = {
  type: OperationalAnomalyType;
  entityId: string;
  entityLevel: OperationalAnomalyEntityLevel;
  entityName?: string | null;
  platform?: string | null;
  accountId?: string | null;
  accountName?: string | null;
  severity: InsightSeverity;
  confidence: number;
  detectedAt: string;
  window: {
    current: DateRange;
    baseline: DateRange | null;
    comparison: string | null;
  };
  explanation: string;
  suggestedAction: string;
  relatedMetrics: Record<string, OperationalAnomalyMetric>;
};

type SnapshotField = string | number | null | undefined;

type EntitySnapshot = {
  key: string;
  entityId: string;
  entityLevel: InsightEntityLevel;
  entityName: string;
  platform: string | null;
  accountId: string | null;
  accountName: string | null;
  date: string;
  currency: string | null;
  status: string | null;
  dailyBudgetMinor: number | null;
  lifetimeBudgetMinor: number | null;
  bidStrategy: string | null;
  optimizationGoal: string | null;
  startDate: string | null;
  learningStatus: string | null;
};

type SnapshotPair = {
  current: EntitySnapshot | null;
  baseline: EntitySnapshot | null;
};

type DetectMetricAnomaliesInput = {
  rows: DailyMetricRow[];
  evaluatedEntities: EvaluatedEntity[];
  currentRange: DateRange;
  context: RuleEvaluationContext;
  referenceDate?: string;
  limit?: number;
};

export type PaymentAnomalyInput = {
  currency: string;
  current: {
    grossReceived: number;
    refunds: number;
    netReceived: number;
    paymentCount: number;
  };
  previous: {
    grossReceived: number;
    refunds: number;
    netReceived: number;
    paymentCount: number;
  } | null;
};

export type AudienceAnomalyInput = {
  sourceKey: string;
  sourceName: string;
  currentLoss: number;
  currentNewAudience: number;
  previousLoss: number;
};

const severityRank: Record<InsightSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const anomalyPriority: Record<OperationalAnomalyType, number> = {
  tracking_broken: 100,
  revenue_payment_anomaly: 94,
  audience_churn_spike: 92,
  budget_reset: 90,
  entity_paused: 88,
  learning_reset: 86,
  spend_spike: 82,
  spend_drop: 78,
  conversion_drop: 76,
  auction_pressure_spike: 72,
  creative_fatigue: 68,
  entity_resumed: 62,
  possible_learning_instability: 58,
  spend_pattern_changed: 54,
  delivery_volatility: 50,
  attribution_lag: 40,
};

const lagDaysByPlatform: Record<string, number> = insightsConfig.attributionLag.daysByPlatform;

function toMetric(details: InsightMetricDetails | undefined): OperationalAnomalyMetric {
  return {
    current: details?.current ?? null,
    baseline: details?.baseline ?? null,
    deltaPercentage: details?.deltaPercentage ?? null,
  };
}

function metricSet(entity: EvaluatedEntity, metricNames: InsightMetricName[]): Record<string, OperationalAnomalyMetric> {
  return metricNames.reduce<Record<string, OperationalAnomalyMetric>>((result, metricName) => {
    result[metricName] = toMetric(entity.metrics[metricName]);
    return result;
  }, {});
}

function customMetric(current: number | null, baseline: number | null): OperationalAnomalyMetric {
  return {
    current,
    baseline,
    deltaPercentage: percentDelta(current, baseline),
  };
}

function confidence(value: number) {
  return round(Math.max(0.15, Math.min(0.99, value)), 2);
}

function hasStableBaseline(entity: EvaluatedEntity) {
  return Boolean(
    entity.selectedBaseline
    && entity.selectedBaseline.window.daysWithData >= insightsConfig.guards.minBaselineDays,
  );
}

function hasMeaningfulCurrentEvidence(entity: EvaluatedEntity) {
  return entity.windows.current.daysWithData > 0
    && (
      entity.windows.current.metrics.spend >= insightsConfig.guards.minSpend
      || entity.windows.current.metrics.clicks >= insightsConfig.guards.minClicks
      || entity.windows.current.metrics.impressions >= insightsConfig.guards.minImpressions
    );
}

function entityWindow(entity: EvaluatedEntity, currentRange: DateRange) {
  return {
    current: currentRange,
    baseline: entity.selectedBaseline?.window.range || null,
    comparison: entity.selectedBaseline?.key || null,
  };
}

function buildMetricAnomaly(
  entity: EvaluatedEntity,
  input: DetectMetricAnomaliesInput,
  anomaly: Pick<OperationalAnomaly, 'type' | 'severity' | 'confidence' | 'explanation' | 'suggestedAction'> & {
    metrics: InsightMetricName[];
  },
): OperationalAnomaly {
  return {
    type: anomaly.type,
    entityId: entity.entityId,
    entityLevel: entity.entityLevel,
    entityName: entity.entityName,
    platform: entity.platform,
    accountId: entity.accountId,
    accountName: entity.accountName,
    severity: anomaly.severity,
    confidence: anomaly.confidence,
    detectedAt: entity.latestObservedDate || input.currentRange.end,
    window: entityWindow(entity, input.currentRange),
    explanation: anomaly.explanation,
    suggestedAction: anomaly.suggestedAction,
    relatedMetrics: metricSet(entity, anomaly.metrics),
  };
}

function snapshotKey(level: InsightEntityLevel, platform: string, accountId: string, campaignId: string, entityId?: string | null) {
  return level === 'campaign'
    ? `campaign:${platform}:${accountId}:${campaignId}`
    : `adset:${platform}:${accountId}:${campaignId}:${entityId}`;
}

function optionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function optionalNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readLearningStatus(row: DailyMetricRow) {
  const rowWithOptionalLearningStatus = row as DailyMetricRow & { learningStatus?: string | null };
  return optionalString(rowWithOptionalLearningStatus.learningStatus);
}

function buildSnapshot(row: DailyMetricRow, level: InsightEntityLevel, entityId: string, entityName: string): EntitySnapshot {
  return {
    key: snapshotKey(level, row.platform, row.accountId, row.campaignId, entityId),
    entityId,
    entityLevel: level,
    entityName,
    platform: row.platform,
    accountId: row.accountId,
    accountName: row.accountName,
    date: row.date,
    currency: row.currency || null,
    status: optionalString(row.status),
    dailyBudgetMinor: optionalNumber(row.dailyBudgetMinor),
    lifetimeBudgetMinor: optionalNumber(row.lifetimeBudgetMinor),
    bidStrategy: optionalString(row.bidStrategy),
    optimizationGoal: optionalString(row.optimizationGoal),
    startDate: optionalString(row.startDate),
    learningStatus: readLearningStatus(row),
  };
}

function pushSnapshot(target: Map<string, EntitySnapshot[]>, snapshot: EntitySnapshot) {
  const snapshots = target.get(snapshot.key);
  if (snapshots) snapshots.push(snapshot);
  else target.set(snapshot.key, [snapshot]);
}

function buildSnapshotMap(rows: DailyMetricRow[]) {
  const snapshots = new Map<string, EntitySnapshot[]>();

  rows.forEach((row) => {
    pushSnapshot(snapshots, buildSnapshot(row, 'campaign', row.campaignId, row.campaignName));

    const lowerLevel = resolveLowerLevel(row);
    if (lowerLevel.id && lowerLevel.name) {
      pushSnapshot(snapshots, buildSnapshot(row, 'adset', lowerLevel.id, lowerLevel.name));
    }
  });

  return snapshots;
}

function latestSnapshotInRange(snapshots: EntitySnapshot[], range: DateRange | null): EntitySnapshot | null {
  if (!range) {
    return null;
  }

  return snapshots
    .filter((snapshot) => snapshot.date >= range.start && snapshot.date <= range.end)
    .sort((left, right) => right.date.localeCompare(left.date))[0] || null;
}

function buildSnapshotPairs(rows: DailyMetricRow[], entities: EvaluatedEntity[]): Map<string, SnapshotPair> {
  const snapshots = buildSnapshotMap(rows);
  const pairs = new Map<string, SnapshotPair>();

  entities.forEach((entity) => {
    if (entity.entityLevel !== 'campaign' && entity.entityLevel !== 'adset') {
      return;
    }

    const entitySnapshots = snapshots.get(entity.key) || [];
    pairs.set(entity.key, {
      current: latestSnapshotInRange(entitySnapshots, entity.windows.current.range),
      baseline: latestSnapshotInRange(entitySnapshots, entity.selectedBaseline?.window.range || null),
    });
  });

  return pairs;
}

function formatMoneyMinor(value: number | null, currency: string | null) {
  if (value === null) {
    return 'unknown';
  }

  if (!currency) {
    return `${round(value / 100, 2)}`;
  }

  return formatDecimal(value / 100, 2, currency);
}

function hasHardFieldChange(current: SnapshotField, baseline: SnapshotField): boolean {
  return current !== null
    && current !== undefined
    && baseline !== null
    && baseline !== undefined
    && String(current).trim() !== String(baseline).trim();
}

function buildProviderFieldAnomalies(
  entity: EvaluatedEntity,
  input: DetectMetricAnomaliesInput,
  snapshotPair: SnapshotPair | undefined,
): OperationalAnomaly[] {
  const current = snapshotPair?.current;
  const baseline = snapshotPair?.baseline;
  if (!current || !baseline) {
    return [];
  }

  const anomalies: OperationalAnomaly[] = [];
  const base = {
    entityId: entity.entityId,
    entityLevel: entity.entityLevel,
    entityName: entity.entityName,
    platform: entity.platform,
    accountId: entity.accountId,
    accountName: entity.accountName,
    detectedAt: current.date,
    window: entityWindow(entity, input.currentRange),
  } satisfies Pick<OperationalAnomaly, 'entityId' | 'entityLevel' | 'entityName' | 'platform' | 'accountId' | 'accountName' | 'detectedAt' | 'window'>;
  const baselineStatus = normalizeReportCampaignStatus(baseline.status || '');
  const currentStatus = normalizeReportCampaignStatus(current.status || '');

  if (
    baselineStatus !== 'unknown'
    && currentStatus !== 'unknown'
    && baselineStatus !== currentStatus
  ) {
    const resumed = currentStatus === 'enabled';
    anomalies.push({
      ...base,
      type: resumed ? 'entity_resumed' : 'entity_paused',
      severity: resumed ? 'medium' : 'high',
      confidence: confidence(0.94),
      explanation: `${entity.entityName} changed status from ${baseline.status} to ${current.status}.`,
      suggestedAction: resumed
        ? 'Confirm the resumed delivery was intentional and watch the next full data window.'
        : 'Confirm this pause/removal was intentional before judging performance changes.',
      relatedMetrics: {
        spend: toMetric(entity.metrics.spend),
        impressions: toMetric(entity.metrics.impressions),
        clicks: toMetric(entity.metrics.clicks),
      },
    });
  }

  const budgetField = hasHardFieldChange(current.dailyBudgetMinor, baseline.dailyBudgetMinor)
    ? 'dailyBudgetMinor'
    : hasHardFieldChange(current.lifetimeBudgetMinor, baseline.lifetimeBudgetMinor)
      ? 'lifetimeBudgetMinor'
      : null;

  if (budgetField) {
    const currentBudget = current[budgetField];
    const baselineBudget = baseline[budgetField];
    anomalies.push({
      ...base,
      type: 'budget_reset',
      severity: 'high',
      confidence: confidence(0.92),
      explanation: `${entity.entityName} ${budgetField === 'dailyBudgetMinor' ? 'daily' : 'lifetime'} budget changed from ${formatMoneyMinor(baselineBudget, current.currency)} to ${formatMoneyMinor(currentBudget, current.currency)}.`,
      suggestedAction: 'Confirm this budget change was intentional before acting on performance movement.',
      relatedMetrics: {
        budgetMinor: customMetric(currentBudget, baselineBudget),
        spend: toMetric(entity.metrics.spend),
      },
    });
  }

  if (hasHardFieldChange(current.learningStatus, baseline.learningStatus)) {
    anomalies.push({
      ...base,
      type: 'learning_reset',
      severity: 'medium',
      confidence: confidence(0.9),
      explanation: `${entity.entityName} learning status changed from ${baseline.learningStatus} to ${current.learningStatus}.`,
      suggestedAction: 'Treat the next reads as a fresh learning period until the provider status stabilizes.',
      relatedMetrics: {
        spend: toMetric(entity.metrics.spend),
        clicks: toMetric(entity.metrics.clicks),
      },
    });
  }

  if (
    hasHardFieldChange(current.bidStrategy, baseline.bidStrategy)
    || hasHardFieldChange(current.optimizationGoal, baseline.optimizationGoal)
    || hasHardFieldChange(current.startDate, baseline.startDate)
  ) {
    anomalies.push({
      ...base,
      type: 'possible_learning_instability',
      severity: 'medium',
      confidence: confidence(0.84),
      explanation: `${entity.entityName} had a provider configuration change that can restart delivery learning.`,
      suggestedAction: 'Do not label this as a learning reset unless the provider learning status confirms it; monitor the next full window.',
      relatedMetrics: {
        spend: toMetric(entity.metrics.spend),
        clicks: toMetric(entity.metrics.clicks),
        conversions: toMetric(entity.metrics.conversions),
      },
    });
  }

  return anomalies;
}

function lagSensitiveActivityShare(rows: DailyMetricRow[], entity: EvaluatedEntity, currentRange: DateRange, referenceDate: string): number {
  const lagDays = entity.platform ? lagDaysByPlatform[entity.platform] || 0 : 0;
  if (lagDays <= 0) {
    return 0;
  }

  const scopedRows = selectScopeRows(rows, currentRange, entity);
  const weightedRows = scopedRows
    .map((row) => ({
      ageInDays: dayDifference(row.date, referenceDate),
      weight: row.clicks > 0 ? row.clicks : row.spend > 0 ? row.spend : row.impressions,
    }))
    .filter((row) => row.weight > 0);

  if (weightedRows.length === 0) {
    return 0;
  }

  if (dayCount(currentRange) <= lagDays) {
    return 1;
  }

  const recentWeight = weightedRows
    .filter((row) => row.ageInDays >= 0 && row.ageInDays < lagDays)
    .reduce((sum, row) => sum + row.weight, 0);
  const totalWeight = weightedRows.reduce((sum, row) => sum + row.weight, 0);

  return totalWeight > 0 ? recentWeight / totalWeight : 0;
}

function detectTrackingBroken(entity: EvaluatedEntity, input: DetectMetricAnomaliesInput): OperationalAnomaly | null {
  const spend = metricCurrent(entity, 'spend') || 0;
  const impressions = metricCurrent(entity, 'impressions') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const conversions = metricCurrent(entity, 'conversions');
  const decisionContext = input.context.decisionContexts?.get(entity.key);
  const baselineSpend = entity.selectedBaseline?.window.metrics.spend || 0;
  const baselineImpressions = entity.selectedBaseline?.window.metrics.impressions || 0;
  const baselineClicks = entity.selectedBaseline?.window.metrics.clicks || 0;

  if (spend >= insightsConfig.thresholds.dataTracking.minSpend && impressions === 0 && clicks === 0) {
    return buildMetricAnomaly(entity, input, {
      type: 'tracking_broken',
      severity: 'critical',
      confidence: confidence(0.93),
      explanation: `${entity.entityName} recorded spend but no impressions or clicks.`,
      suggestedAction: 'Fix reporting or tracking before trusting performance changes.',
      metrics: ['spend', 'impressions', 'clicks'],
    });
  }

  if (
    clicks > 0
    && conversions !== null
    && conversions > clicks * insightsConfig.thresholds.dataTracking.maxConversionsToClicksRatio
    && usesClickBoundConversionAttribution(decisionContext, input.context.interpretation)
  ) {
    return buildMetricAnomaly(entity, input, {
      type: 'tracking_broken',
      severity: 'critical',
      confidence: confidence(0.92),
      explanation: `${entity.entityName} recorded more conversions than clicks by an implausible margin.`,
      suggestedAction: 'Audit conversion tracking before acting on performance insights.',
      metrics: ['spend', 'clicks', 'conversions'],
    });
  }

  if (
    entity.entityLevel === 'account'
    && entity.accountId !== null
    && !input.context.activeCurrentAccountIds.has(entity.accountId)
    && spend === 0
    && impressions === 0
    && clicks === 0
    && (baselineSpend >= insightsConfig.thresholds.dataTracking.minSpend || baselineImpressions > 0 || baselineClicks > 0)
    && input.context.activeCurrentAccountIds.size > 0
  ) {
    return buildMetricAnomaly(entity, input, {
      type: 'tracking_broken',
      severity: 'critical',
      confidence: confidence(0.9),
      explanation: `${entity.entityName} stopped reporting while another selected account still has activity.`,
      suggestedAction: 'Check the provider sync and tracking connection first.',
      metrics: ['spend', 'impressions', 'clicks'],
    });
  }

  return null;
}

function usesClickBoundConversionAttribution(
  context: CampaignDecisionContext | undefined,
  interpretation: ResolvedAccountInterpretation,
): boolean {
  if (!context) {
    return !interpretation.delayedMonetization && interpretation.primaryKpi === 'purchase';
  }

  return context.conversionStrength === 'hard'
    && (context.primaryGoal === 'profit' || context.primaryGoal === 'purchases')
    && (context.funnelType === 'direct_response' || context.funnelType === 'ecommerce');
}

function detectSpendMovement(entity: EvaluatedEntity, input: DetectMetricAnomaliesInput): OperationalAnomaly | null {
  if (!hasStableBaseline(entity)) {
    return null;
  }

  const spend = metricCurrent(entity, 'spend') || 0;
  const baselineSpend = entity.metrics.spend.baseline || 0;
  const spendDelta = metricDelta(entity, 'spend');

  if (spendDelta === null || baselineSpend < 20) {
    return null;
  }

  if (spend >= 50 && spendDelta >= 85) {
    return buildMetricAnomaly(entity, input, {
      type: 'spend_spike',
      severity: spendDelta >= 150 || spend >= 200 ? 'high' : 'medium',
      confidence: confidence(0.72 + Math.min(spendDelta, 180) / 900),
      explanation: `${entity.entityName} spend jumped ${round(spendDelta, 1)}% versus its baseline.`,
      suggestedAction: 'Confirm this spend increase was intentional and check budget settings.',
      metrics: ['spend', 'impressions', 'clicks'],
    });
  }

  if (baselineSpend >= 50 && spend <= baselineSpend * 0.35 && spendDelta <= -65) {
    return buildMetricAnomaly(entity, input, {
      type: 'spend_drop',
      severity: baselineSpend >= 150 && spendDelta <= -80 ? 'high' : 'medium',
      confidence: confidence(0.7 + Math.min(Math.abs(spendDelta), 100) / 900),
      explanation: `${entity.entityName} spend dropped ${round(Math.abs(spendDelta), 1)}% versus its baseline.`,
      suggestedAction: 'Check delivery, budgets, provider status, and approvals before reading this as normal performance.',
      metrics: ['spend', 'impressions', 'clicks'],
    });
  }

  if (Math.abs(spendDelta) >= 45 && baselineSpend >= 30) {
    return buildMetricAnomaly(entity, input, {
      type: 'spend_pattern_changed',
      severity: 'low',
      confidence: confidence(0.62),
      explanation: `${entity.entityName} spend pattern changed ${round(spendDelta, 1)}% versus baseline.`,
      suggestedAction: 'Monitor one more full window unless provider budget/status evidence confirms an operational change.',
      metrics: ['spend', 'impressions', 'clicks'],
    });
  }

  return null;
}

function detectConversionDrop(entity: EvaluatedEntity, input: DetectMetricAnomaliesInput): OperationalAnomaly | null {
  if (!hasStableBaseline(entity) || !hasMeaningfulCurrentEvidence(entity)) {
    return null;
  }

  const decisionContext = input.context.decisionContexts?.get(entity.key);
  const conversions = primaryResultCurrent(entity, input.context.interpretation, decisionContext);
  const conversionsDelta = primaryResultDelta(entity, input.context.interpretation, decisionContext);
  const baselineConversions = conversions !== null && conversionsDelta !== null && conversionsDelta !== -100
    ? round(conversions / (1 + conversionsDelta / 100), 2)
    : entity.metrics.conversions.baseline;
  const recentActivityShare = lagSensitiveActivityShare(
    input.rows,
    entity,
    input.currentRange,
    input.referenceDate || input.currentRange.end,
  );

  if (baselineConversions === null || baselineConversions < 3 || conversions === null || conversionsDelta === null || conversionsDelta > -45) {
    return null;
  }

  if (recentActivityShare >= 0.2) {
    return buildMetricAnomaly(entity, input, {
      type: 'attribution_lag',
      severity: 'low',
      confidence: confidence(0.66),
      explanation: `${entity.entityName} has a recent conversion drop, but a meaningful share of activity is still inside the attribution-lag window.`,
      suggestedAction: 'Wait for late conversions before treating this as a confirmed conversion drop.',
      metrics: ['spend', 'clicks', 'conversions', 'conversionRate'],
    });
  }

  return buildMetricAnomaly(entity, input, {
    type: 'conversion_drop',
    severity: baselineConversions >= 10 && conversionsDelta <= -65 ? 'high' : 'medium',
    confidence: confidence(0.72 + Math.min(Math.abs(conversionsDelta), 100) / 600),
    explanation: `${entity.entityName} conversions dropped ${round(Math.abs(conversionsDelta), 1)}% versus baseline.`,
    suggestedAction: 'Review tracking, traffic quality, and recent operational changes before changing budget.',
    metrics: ['spend', 'clicks', 'conversions', 'conversionRate'],
  });
}

function detectCreativeFatigue(entity: EvaluatedEntity, input: DetectMetricAnomaliesInput): OperationalAnomaly | null {
  if (!hasStableBaseline(entity)) {
    return null;
  }

  const impressions = metricCurrent(entity, 'impressions') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const ctrDelta = metricDelta(entity, 'ctr');
  const cpcDelta = metricDelta(entity, 'cpc');

  if (
    impressions < insightsConfig.thresholds.engagementDrop.minImpressions
    || clicks < insightsConfig.thresholds.engagementDrop.minClicks
    || ctrDelta === null
    || ctrDelta > -insightsConfig.thresholds.engagementDrop.ctrDropPct
    || (cpcDelta !== null && cpcDelta < insightsConfig.thresholds.engagementDrop.cpcRisePct)
  ) {
    return null;
  }

  const evidence = assessEvidence(entity);
  return buildMetricAnomaly(entity, input, {
    type: 'creative_fatigue',
    severity: evidence.readiness === 'actionable' ? 'medium' : 'low',
    confidence: confidence(0.68 + Math.min(Math.abs(ctrDelta), 60) / 700),
    explanation: `${entity.entityName} CTR fell while click costs rose, which is a conservative creative-fatigue signal.`,
    suggestedAction: 'Refresh or rotate creative before making a hard budget cut.',
    metrics: ['impressions', 'clicks', 'ctr', 'cpc'],
  });
}

function detectAuctionPressure(entity: EvaluatedEntity, input: DetectMetricAnomaliesInput): OperationalAnomaly | null {
  if (!hasStableBaseline(entity)) {
    return null;
  }

  const spend = metricCurrent(entity, 'spend') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const impressions = metricCurrent(entity, 'impressions') || 0;
  const cpcDelta = metricDelta(entity, 'cpc');
  const cpmDelta = metricDelta(entity, 'cpm');
  const conversionsDelta = primaryResultDelta(
    entity,
    input.context.interpretation,
    input.context.decisionContexts?.get(entity.key),
  );
  const costJump = (cpcDelta !== null && cpcDelta >= 35) || (cpmDelta !== null && cpmDelta >= 35);
  const resultsNotBetter = conversionsDelta === null || conversionsDelta <= insightsConfig.thresholds.costIncrease.resultsFlatTolerancePct;

  if (
    spend < insightsConfig.thresholds.costIncrease.minSpend
    || clicks < insightsConfig.thresholds.costIncrease.minClicks
    || impressions < insightsConfig.thresholds.costIncrease.minImpressions
    || !costJump
    || !resultsNotBetter
  ) {
    return null;
  }

  return buildMetricAnomaly(entity, input, {
    type: 'auction_pressure_spike',
    severity: (cpcDelta || 0) >= 70 || (cpmDelta || 0) >= 70 ? 'high' : 'medium',
    confidence: confidence(0.72),
    explanation: `${entity.entityName} CPC/CPM rose sharply without a matching lift in results.`,
    suggestedAction: 'Check bids, placements, audience overlap, and competitor pressure before scaling.',
    metrics: ['spend', 'clicks', 'impressions', 'cpc', 'cpm', 'conversions'],
  });
}

function detectEntityMetricAnomalies(entity: EvaluatedEntity, input: DetectMetricAnomaliesInput): OperationalAnomaly[] {
  const trackingBroken = detectTrackingBroken(entity, input);
  if (trackingBroken) {
    return [trackingBroken];
  }

  const policy = input.context.recommendationPolicies?.get(entity.key);
  const softAnomalies = [
    detectSpendMovement(entity, input),
    detectConversionDrop(entity, input),
    detectCreativeFatigue(entity, input),
    detectAuctionPressure(entity, input),
  ].filter((anomaly): anomaly is OperationalAnomaly => Boolean(anomaly));

  if (!policy?.shouldShowWaitForMoreData) {
    return softAnomalies;
  }

  return softAnomalies.map((anomaly) => ({
    ...anomaly,
    severity: anomaly.severity === 'high' || anomaly.severity === 'critical' ? 'medium' : anomaly.severity,
    confidence: confidence(anomaly.confidence - 0.12),
    explanation: `${anomaly.explanation} Evidence is still early, so this is treated as directional.`,
  }));
}

function anomalyScopeKey(anomaly: OperationalAnomaly) {
  return [anomaly.platform || 'all', anomaly.accountId || 'account', anomaly.entityLevel, anomaly.entityId].join(':');
}

function trackingOverrides(left: OperationalAnomaly, right: OperationalAnomaly) {
  if (left.type !== 'tracking_broken' || right.type === 'tracking_broken') {
    return false;
  }

  if (left.accountId && right.accountId && left.accountId !== right.accountId) {
    return false;
  }

  if (left.platform && right.platform && left.platform !== right.platform) {
    return false;
  }

  if (left.entityLevel === 'account') {
    return true;
  }

  return left.entityLevel === right.entityLevel && left.entityId === right.entityId;
}

function dedupeAndSort(anomalies: OperationalAnomaly[], limit: number) {
  const nonRedundantAnomalies = anomalies.filter((anomaly) => {
    if (anomaly.type !== 'tracking_broken' || anomaly.entityLevel !== 'account' || !anomaly.explanation.includes('recorded spend')) {
      return true;
    }

    return !anomalies.some((candidate) => candidate.type === 'tracking_broken'
      && candidate.entityLevel !== 'account'
      && candidate.platform === anomaly.platform
      && candidate.accountId === anomaly.accountId);
  });
  const trackingAnomalies = nonRedundantAnomalies.filter((anomaly) => anomaly.type === 'tracking_broken');
  const withoutOverridden = nonRedundantAnomalies.filter((anomaly) => !trackingAnomalies.some((tracking) => trackingOverrides(tracking, anomaly)));
  const deduped = Array.from(
    withoutOverridden.reduce<Map<string, OperationalAnomaly>>((result, anomaly) => {
      const key = `${anomaly.type}:${anomalyScopeKey(anomaly)}`;
      const existing = result.get(key);
      if (!existing || severityRank[anomaly.severity] > severityRank[existing.severity] || anomaly.confidence > existing.confidence) {
        result.set(key, anomaly);
      }
      return result;
    }, new Map()).values(),
  );

  return deduped
    .sort((left, right) => {
      return severityRank[right.severity] - severityRank[left.severity]
        || anomalyPriority[right.type] - anomalyPriority[left.type]
        || right.confidence - left.confidence
        || left.entityId.localeCompare(right.entityId);
    })
    .slice(0, limit);
}

export function detectOperationalAnomalies(input: DetectMetricAnomaliesInput): OperationalAnomaly[] {
  const snapshotPairs = buildSnapshotPairs(input.rows, input.evaluatedEntities);
  const anomalies = input.evaluatedEntities.flatMap((entity) => [
    ...buildProviderFieldAnomalies(entity, input, snapshotPairs.get(entity.key)),
    ...detectEntityMetricAnomalies(entity, input),
  ]);

  return dedupeAndSort(anomalies, input.limit ?? 12);
}

export function detectPaymentAnomalies(input: PaymentAnomalyInput): OperationalAnomaly[] {
  if (!input.previous) {
    return [];
  }

  const anomalies: OperationalAnomaly[] = [];
  const previousNet = input.previous.netReceived;
  const currentNet = input.current.netReceived;
  const netDrop = previousNet - currentNet;
  const window = { current: { start: '', end: '' }, baseline: null, comparison: 'previous_window' };

  if (input.previous.paymentCount >= 3 && previousNet >= 20 && currentNet <= previousNet * 0.6 && netDrop >= 20) {
    anomalies.push({
      type: 'revenue_payment_anomaly',
      entityId: 'net_received',
      entityLevel: 'payment',
      entityName: 'Payments',
      severity: previousNet >= 100 && currentNet <= previousNet * 0.4 ? 'critical' : 'high',
      confidence: confidence(0.88),
      detectedAt: new Date().toISOString().slice(0, 10),
      window,
      explanation: `Net received dropped from ${formatMoneyMinor(previousNet * 100, input.currency)} to ${formatMoneyMinor(currentNet * 100, input.currency)} versus the comparison range.`,
      suggestedAction: 'Check payment provider health, checkout errors, refunds, and attribution before judging ad performance.',
      relatedMetrics: {
        netReceived: customMetric(currentNet, previousNet),
        paymentCount: customMetric(input.current.paymentCount, input.previous.paymentCount),
      },
    });
  }

  const refundSpikeFloor = Math.max(input.previous.refunds * 2, input.current.grossReceived * 0.25, 20);
  if (input.current.refunds >= refundSpikeFloor) {
    anomalies.push({
      type: 'revenue_payment_anomaly',
      entityId: 'refunds',
      entityLevel: 'payment',
      entityName: 'Refunds',
      severity: input.current.refunds >= Math.max(input.current.grossReceived * 0.4, 100) ? 'critical' : 'high',
      confidence: confidence(0.86),
      detectedAt: new Date().toISOString().slice(0, 10),
      window,
      explanation: `Refunds reached ${formatMoneyMinor(input.current.refunds * 100, input.currency)} in the latest range.`,
      suggestedAction: 'Check payment disputes, product issues, and refund reasons before scaling acquisition.',
      relatedMetrics: {
        refunds: customMetric(input.current.refunds, input.previous.refunds),
        grossReceived: customMetric(input.current.grossReceived, input.previous.grossReceived),
      },
    });
  }

  return anomalies;
}

export function detectAudienceAnomalies(inputs: AudienceAnomalyInput[]): OperationalAnomaly[] {
  return inputs.flatMap((input) => {
    const lossIsMaterial = input.currentLoss >= 10
      && input.currentLoss >= Math.max(input.previousLoss * 2, input.currentNewAudience * 0.75, 10);
    if (!lossIsMaterial) {
      return [];
    }

    return [{
      type: 'audience_churn_spike' as const,
      entityId: input.sourceKey,
      entityLevel: 'audience' as const,
      entityName: input.sourceName,
      severity: input.currentLoss >= Math.max(50, input.previousLoss * 3) ? 'critical' as const : 'high' as const,
      confidence: confidence(0.86),
      detectedAt: new Date().toISOString().slice(0, 10),
      window: { current: { start: '', end: '' }, baseline: null, comparison: 'previous_window' },
      explanation: `${input.sourceName} lost ${input.currentLoss} people in the latest range versus ${input.previousLoss} before.`,
      suggestedAction: 'Check community/content changes, provider sync, and acquisition quality before scaling.',
      relatedMetrics: {
        audienceLoss: customMetric(input.currentLoss, input.previousLoss),
        newAudience: customMetric(input.currentNewAudience, null),
      },
    }];
  });
}
