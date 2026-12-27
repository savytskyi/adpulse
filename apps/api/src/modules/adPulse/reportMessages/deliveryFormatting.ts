import type { AudienceMovementStatus } from '../audienceMovementPolicy';
import { getEffectiveInsightPriorityGroup } from '../insights/classification';
import { buildInsightsSituationSummary } from '../insights/formatters';
import { resolvePositivePerformanceStrength } from '../insights/performanceStrength';
import { buildRecommendationSelection } from '../insights/recommendationSelection';
import type { DailyInsight, DailyInsightsResponse, InsightMetricName } from '../insights/types';
import {
  resolveAccountInterpretation,
  type AccountInterpretationSummary,
  type ResolvedAccountInterpretation,
} from '../adMetrics/accountInterpretation';
import { buildGuardedMetricChangeNarrative } from '../insights/narrativeChange';
import {
  buildConversionOutcomeInterpretation,
  buildConversionOutcomeNarrativeLines,
  type ConversionOutcomeInterpretation,
} from '../adMetrics/conversionOutcomeInterpretation';
import {
  formatAudienceGrowthPrimaryResults,
  resolveAudienceGrowthCostMetricLabel,
} from '../adMetrics/audienceGrowthMetrics';
import type { CampaignReportRow, ConversionBreakdownSummary, DateRange, ReportDataWarning, ReportSummary } from '../types';
import { CANONICAL_ATTRIBUTION_MODEL } from '../attribution/attributionModels';
import type { PaymentsReportResponse } from '../payments/paymentTypes';
import type {
  StoredDeliveryDecisionPayload,
  StoredDeliveryDecisionSection,
  StoredDeliveryDecisionTable,
  StoredDeliveryDecisionTableCell,
} from '../reportData/deliveryDecision';
import type { CustomReportAudienceRow } from '../reportData/customReportTemplate';

export type AudienceChannelDeliveryMetrics = {
  audienceLoss: number;
  audienceSize: number | null;
  engagements: number;
  followerCount: number | null;
  followerDelta: number;
  impressions: number;
  netAudienceChange: number;
  movementStatus?: AudienceMovementStatus;
  newAudience: number;
  postsPublished: number;
  profileViews: number | null;
  reach: number;
  repliesReceived: number;
  repliesSent: number;
};

export type AudienceChannelDeliveryRow = {
  comparisonMetrics?: AudienceChannelDeliveryMetrics | null;
  metrics: AudienceChannelDeliveryMetrics;
  provider: string;
  providerLabel: string;
  sourceId: string;
  sourceName: string;
};

export type InsightDeliverySource = {
  summary: string;
  brief?: string;
  interpretation?: AccountInterpretationSummary;
  globalRecommendation?: DailyInsightsResponse['globalRecommendation'];
  accountDecisionSummary?: DailyInsightsResponse['accountDecisionSummary'];
  sharedCaveats?: DailyInsightsResponse['sharedCaveats'];
  groupDecision?: DailyInsightsResponse['groupDecision'];
  primaryRecommendation?: DailyInsightsResponse['primaryRecommendation'];
  overview?: DailyInsightsResponse['overview'];
  currency?: string | null;
  reportSummary?: ReportSummary | null;
  comparisonSummary?: ReportSummary | null;
  conversionBreakdown?: ConversionBreakdownSummary | null;
  paymentsReport?: Pick<PaymentsReportResponse, 'currency' | 'summary' | 'insights' | 'comparison'> & Partial<Pick<PaymentsReportResponse, 'providerBreakdown' | 'sourceBreakdown'>> | null;
  paymentsError?: string | null;
  dataCaveats?: string[];
  audienceChannelRows?: AudienceChannelDeliveryRow[];
  audienceRows?: CustomReportAudienceRow[];
  reportRows?: CampaignReportRow[];
  warnings?: ReportDataWarning[];
  insights: Array<Pick<
    DailyInsight,
    | 'action'
    | 'actionability'
    | 'attributionMode'
    | 'confidence'
    | 'context'
    | 'currency'
    | 'decisionReadiness'
     | 'evidenceStrength'
     | 'financialImpactEstimate'
    | 'isOngoing'
    | 'isProvisional'
    | 'metrics'
    | 'narrative'
    | 'platform'
      | 'priority'
      | 'priorityGroup'
      | 'relatedChanges'
      | 'signalBucket'
     | 'signalReason'
     | 'severity'
     | 'sharedCaveats'
     | 'statusLabel'
     | 'trustExplanation'
     | 'type'
     | 'whatHappened'
     | 'why'
  > & Partial<Pick<DailyInsight, 'accountId' | 'entityId' | 'entityLabel' | 'entityLevel' | 'entityName' | 'externalAccountId' | 'id' | 'nextCheckReason' | 'parentCampaignId' | 'platform' | 'score'>>>;
};

export type InsightDeliveryFormattingOptions = {
  detailsUrl?: string | null;
};

type DeliveryInsight = InsightDeliverySource['insights'][number];

type DeliveryModel = StoredDeliveryDecisionPayload & {
  callToAction: string | null;
};

type DeliveryComparisonState = 'existing' | 'newlyActive' | 'inactiveNow';
type OpportunityStrength = 'absolute' | 'relative' | 'emerging' | 'newlyActive';
type RecommendationLeadOpportunity = NonNullable<NonNullable<InsightDeliverySource['globalRecommendation']>['leadOpportunity']>;
type OpportunityCopyMode = 'clearest_upside' | 'measured_budget_test' | 'best_current_performer' | 'current_efficiency_winner' | 'newly_active';

const platformLabels: Record<NonNullable<DailyInsight['platform']>, string> = {
  meta: 'Meta',
  google: 'Google',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  reddit: 'Reddit',
};

function round(value: number, precision = 2): number {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function isAccountLevelInsight(insight: DeliveryInsight) {
  return insight.entityLevel === 'account' || insight.entityLabel?.trim().toLowerCase() === 'account';
}

function resolveOpportunityStrength(insight: DeliveryInsight): OpportunityStrength {
  if (resolveInsightComparisonState(insight) === 'newlyActive') {
    return 'newlyActive';
  }

  const strength = resolvePositivePerformanceStrength(insight);

  if (strength === 'absolute') {
    return 'absolute';
  }

  if (strength === 'relative') {
    return 'relative';
  }

  return 'emerging';
}

function resolveInsightPriorityGroup(insight: DeliveryInsight) {
  return getEffectiveInsightPriorityGroup(insight);
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function cloneStoredDecisionSections(sections: StoredDeliveryDecisionSection[]): StoredDeliveryDecisionSection[] {
  return sections.map((section) => ({
    heading: section.heading,
    lines: [...section.lines],
    ...(section.listItems && section.listItems.length > 0 ? { listItems: [...section.listItems] } : {}),
    ...(section.table ? {
      table: {
        headers: [...section.table.headers],
        rows: section.table.rows.map((row) => row.map((cell) => ({ ...cell }))),
      },
    } : {}),
  }));
}

function formatMoney(amount: number | null, currency = 'EUR'): string {
  if (amount === null) {
    return 'n/a';
  }

  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency,
    ...(Number.isInteger(amount) ? { minimumFractionDigits: 0 } : {}),
  }).format(amount);
}

function formatCount(value: number | null): string {
  if (value === null) {
    return 'n/a';
  }

  const precision = Number.isInteger(value) ? 0 : 1;
  return new Intl.NumberFormat('en-IE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: precision,
  }).format(value);
}

function formatRatio(value: number | null): string {
  if (value === null) {
    return 'n/a';
  }

  return new Intl.NumberFormat('en-IE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.abs(value) < 1 ? 1 : 1,
  }).format(round(value, 1));
}

function currentMetric(insight: DeliveryInsight, metric: InsightMetricName): number | null {
  return insight.metrics?.[metric]?.current ?? null;
}

function baselineMetric(insight: DeliveryInsight, metric: InsightMetricName): number | null {
  return insight.metrics?.[metric]?.baseline ?? null;
}

function hasActiveSpend(value: number | null) {
  return (value ?? 0) > 0;
}

function resolveInsightComparisonState(insight: DeliveryInsight): DeliveryComparisonState {
  const currentActive = hasActiveSpend(currentMetric(insight, 'spend'));
  const previousActive = hasActiveSpend(baselineMetric(insight, 'spend'));

  if (currentActive && !previousActive) {
    return 'newlyActive';
  }

  if (!currentActive && previousActive) {
    return 'inactiveNow';
  }

  return 'existing';
}

function countNewlyActiveCampaignInsights(delivery: InsightDeliverySource) {
  return delivery.insights.filter((insight) => !isAccountLevelInsight(insight) && resolveInsightComparisonState(insight) === 'newlyActive').length;
}

function resolveRecommendationLeadOpportunity(delivery: InsightDeliverySource): RecommendationLeadOpportunity | null {
  const entityName = delivery.globalRecommendation?.leadOpportunity?.entityName?.trim();
  const mode = delivery.globalRecommendation?.leadOpportunity?.mode;

  if (!entityName || !mode) {
    return null;
  }

  return {
    entityName,
    mode,
  };
}

function recommendationMatchesOpportunity(
  insight: DeliveryInsight | null,
  recommendationLeadOpportunity: RecommendationLeadOpportunity | null,
) {
  const insightName = insight?.entityName?.trim().toLowerCase();
  const recommendationName = recommendationLeadOpportunity?.entityName?.trim().toLowerCase();
  return Boolean(insightName && recommendationName && insightName === recommendationName);
}

function hasSoftOutcomeWeight(outcomeInterpretation: ConversionOutcomeInterpretation | null) {
  if (!outcomeInterpretation) {
    return false;
  }

  return outcomeInterpretation.mode === 'intent_heavy'
    || outcomeInterpretation.mode === 'engagement_heavy'
    || outcomeInterpretation.mode === 'noisy_heavy'
    || (outcomeInterpretation.mode === 'mixed' && outcomeInterpretation.hasSofterOutcomes);
}

function shouldGuardOpportunityBudgetAction(outcomeInterpretation: ConversionOutcomeInterpretation | null) {
  if (!outcomeInterpretation) {
    return false;
  }

  return !outcomeInterpretation.hasHardConversions || outcomeInterpretation.dominantStrength !== 'hard';
}

function resolveOpportunityCopyMode(input: {
  insight: DeliveryInsight | null;
  recommendationLeadOpportunity: RecommendationLeadOpportunity | null;
  accountInterpretation: ResolvedAccountInterpretation;
  outcomeInterpretation: ConversionOutcomeInterpretation | null;
}): OpportunityCopyMode {
  if (!input.insight) {
    if (input.recommendationLeadOpportunity?.mode === 'measured_budget_test') {
      return 'measured_budget_test';
    }

    if (input.recommendationLeadOpportunity?.mode === 'current_efficiency_winner') {
      return 'current_efficiency_winner';
    }

    return 'best_current_performer';
  }

  const strength = resolveOpportunityStrength(input.insight);
  if (strength === 'newlyActive') {
    return 'newly_active';
  }

  if (
    input.recommendationLeadOpportunity?.mode === 'measured_budget_test'
    && recommendationMatchesOpportunity(input.insight, input.recommendationLeadOpportunity)
  ) {
    return 'measured_budget_test';
  }

  const useMeasuredLanguage = input.accountInterpretation.delayedMonetization
    || currentMetric(input.insight, 'roas') === null
    || hasSoftOutcomeWeight(input.outcomeInterpretation);

  if (strength === 'absolute') {
    return useMeasuredLanguage ? 'measured_budget_test' : 'clearest_upside';
  }

  return useMeasuredLanguage ? 'current_efficiency_winner' : 'best_current_performer';
}

function buildOpportunityOverallFragment(scope: string, copyMode: OpportunityCopyMode, guardBudgetAction = false) {
  if (guardBudgetAction && (copyMode === 'measured_budget_test' || copyMode === 'clearest_upside')) {
    return `${scope} is the strongest directional performer to review`;
  }

  switch (copyMode) {
    case 'measured_budget_test':
      return `${scope} is the next measured budget test`;
    case 'current_efficiency_winner':
      return `${scope} is the clearest current efficiency winner`;
    case 'newly_active':
      return `${scope} is newly active in this range`;
    case 'best_current_performer':
      return `${scope} is the best current performer in the account`;
    default:
      return `${scope} is the clearest upside in the account`;
  }
}

function resolveCurrency(delivery: InsightDeliverySource, insight?: DeliveryInsight | null) {
  return insight?.currency || delivery.currency || delivery.insights.find((candidate) => candidate.currency)?.currency || 'EUR';
}

function resolveDeliveryInterpretation(delivery: InsightDeliverySource): ResolvedAccountInterpretation {
  return resolveAccountInterpretation(delivery.interpretation || undefined);
}

function formatPrimaryResults(
  interpretation: ResolvedAccountInterpretation,
  value: number | null,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  return formatAudienceGrowthPrimaryResults(interpretation, value, formatCount(value), audienceGrowthMetric);
}

function resolvePrimaryResultValue(
  interpretation: ResolvedAccountInterpretation,
  input: { conversions: number | null; instagramFollows?: number | null },
) {
  return interpretation.primaryKpi === 'costPerFollower' && input.instagramFollows !== null && input.instagramFollows !== undefined
    ? input.instagramFollows
    : input.conversions;
}

function resolvePrimaryCostMetricValue(
  interpretation: ResolvedAccountInterpretation,
  input: { cpa: number | null; costPerInstagramFollow?: number | null },
) {
  return interpretation.primaryKpi === 'costPerFollower' && input.costPerInstagramFollow !== null && input.costPerInstagramFollow !== undefined
    ? input.costPerInstagramFollow
    : input.cpa;
}

function buildMetricFragments(input: {
  spend: number | null;
  clicks: number | null;
  conversions: number | null;
  cpa: number | null;
  instagramFollows?: number | null;
  costPerInstagramFollow?: number | null;
  roas: number | null;
  currency: string;
  interpretation: ResolvedAccountInterpretation;
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null;
}) {
  const fragments: string[] = [];
  const primaryResults = resolvePrimaryResultValue(input.interpretation, input);
  const primaryCostMetric = resolvePrimaryCostMetricValue(input.interpretation, input);

  if (input.spend !== null) {
    fragments.push(`Spend ${formatMoney(input.spend, input.currency)}`);
  }

  if (input.clicks !== null) {
    fragments.push(`${formatCount(input.clicks)} clicks`);
  }

  if (primaryResults !== null) {
    fragments.push(formatPrimaryResults(input.interpretation, primaryResults, input.audienceGrowthMetric));
  }

  if (primaryCostMetric !== null) {
    fragments.push(`${formatMoney(primaryCostMetric, input.currency)} ${resolveAudienceGrowthCostMetricLabel(input.interpretation, input.audienceGrowthMetric)}`);
  }

  if (input.roas !== null) {
    fragments.push(`${formatRatio(input.roas)} ROAS`);
  }

  return fragments;
}

function buildSummaryMetricLine(
  label: string,
  summary: ReportSummary | null | undefined,
  currency: string,
  interpretation: ResolvedAccountInterpretation,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  if (!summary) {
    return null;
  }

  const fragments = buildMetricFragments({
    spend: summary.spend,
    clicks: summary.clicks,
    conversions: summary.conversions,
    cpa: summary.cpa,
    instagramFollows: summary.instagramFollows,
    costPerInstagramFollow: summary.costPerInstagramFollow,
    roas: summary.roas,
    currency,
    interpretation,
    audienceGrowthMetric,
  });

  if (fragments.length === 0) {
    return null;
  }

  return `${label}: ${fragments.join(', ')}.`;
}

function buildSpendContext(currentSpend: number | null, previousSpend: number | null) {
  if (currentSpend === null || previousSpend === null || previousSpend <= 0) {
    return '';
  }

  const spendDelta = round(((currentSpend - previousSpend) / previousSpend) * 100);
  if (Math.abs(spendDelta) <= 20) {
    return ' on similar spend';
  }

  if (spendDelta > 20) {
    return ' despite higher spend';
  }

  return ' with lower spend';
}

function buildInsightEvidenceLine(delivery: InsightDeliverySource, insight: DeliveryInsight) {
  const interpretation = resolveDeliveryInterpretation(delivery);
  const fragments = buildMetricFragments({
    spend: currentMetric(insight, 'spend'),
    clicks: currentMetric(insight, 'clicks'),
    conversions: currentMetric(insight, 'conversions'),
    cpa: currentMetric(insight, 'cpa'),
    instagramFollows: currentMetric(insight, 'instagramFollows'),
    costPerInstagramFollow: currentMetric(insight, 'costPerInstagramFollow'),
    roas: currentMetric(insight, 'roas'),
    currency: resolveCurrency(delivery, insight),
    interpretation,
    audienceGrowthMetric: delivery.conversionBreakdown?.audienceGrowthMetric || null,
  });

  if (fragments.length === 0) {
    return insight.whatHappened.trim() ? `Evidence: ${insight.whatHappened.trim()}` : null;
  }

  return `Evidence: ${fragments.join(', ')}.`;
}

function buildPreviousPeriodLine(delivery: InsightDeliverySource, insight: DeliveryInsight) {
  const interpretation = resolveDeliveryInterpretation(delivery);
  const comparisonState = resolveInsightComparisonState(insight);
  const previousSpend = baselineMetric(insight, 'spend');
  const fragments = buildMetricFragments({
    spend: previousSpend,
    clicks: baselineMetric(insight, 'clicks'),
    conversions: baselineMetric(insight, 'conversions'),
    cpa: baselineMetric(insight, 'cpa'),
    instagramFollows: baselineMetric(insight, 'instagramFollows'),
    costPerInstagramFollow: baselineMetric(insight, 'costPerInstagramFollow'),
    roas: baselineMetric(insight, 'roas'),
    currency: resolveCurrency(delivery, insight),
    interpretation,
    audienceGrowthMetric: delivery.conversionBreakdown?.audienceGrowthMetric || null,
  });

  if (comparisonState === 'newlyActive') {
    return `Previous period: No prior baseline is available; ${(buildDeliveryScope(insight) || 'this campaign')} was not active in the comparison range.`;
  }

  if (fragments.length === 0) {
    return insight.why?.trim() ? `Context: ${insight.why.trim()}` : null;
  }

  return comparisonState === 'inactiveNow'
    ? `Previous period: ${fragments.join(', ')}. It is no longer active in the selected range.`
    : `Previous period: ${fragments.join(', ')}${buildSpendContext(currentMetric(insight, 'spend'), previousSpend)}.`;
}

function formatDeliverySentence(value: string) {
  const trimmed = value.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function buildTrustExplanationLines(insight: DeliveryInsight) {
  const explanation = insight.trustExplanation;
  if (!explanation) {
    return [];
  }

  const missingEvidence = explanation.missingEvidence.find((item) => item.trim()) || null;
  const caveat = explanation.caveats.find((item) => item.trim()) || null;

  return [
    explanation.why.trim() ? `Why: ${formatDeliverySentence(explanation.why)}` : null,
    explanation.confidenceReason.trim() ? `Confidence: ${formatDeliverySentence(explanation.confidenceReason)}` : null,
    missingEvidence ? `Missing evidence: ${formatDeliverySentence(missingEvidence)}` : null,
    explanation.expectedOutcome.trim() ? `Expected outcome: ${formatDeliverySentence(explanation.expectedOutcome)}` : null,
    explanation.whatWouldChangeThis.trim() ? `What would change this: ${formatDeliverySentence(explanation.whatWouldChangeThis)}` : null,
    caveat ? `Caveat: ${formatDeliverySentence(caveat)}` : null,
  ].filter((line): line is string => Boolean(line));
}

function buildOverviewCounts(delivery: InsightDeliverySource) {
  if (delivery.overview) {
    return delivery.overview;
  }

  return delivery.insights.reduce(
    (counts, insight) => {
      switch (resolveInsightPriorityGroup(insight)) {
        case 'fix_now':
          counts.fixNow += 1;
          break;
        case 'opportunity':
          counts.opportunities += 1;
          break;
        case 'watch':
          if (insight.type !== 'stable_performance') {
            counts.watch += 1;
          }
          break;
        case 'learning':
          counts.learning += 1;
          break;
        default:
          break;
      }

      if (insight.type === 'stable_performance') {
        counts.stable += 1;
      }

      counts.evaluatedCampaigns += 1;
      return counts;
    },
    {
      evaluatedCampaigns: 0,
      fixNow: 0,
      opportunities: 0,
      watch: 0,
      learning: 0,
      stable: 0,
    },
  );
}

function buildLearningSituationLine(delivery: InsightDeliverySource, count: number) {
  const learningInsights = delivery.insights.filter((insight) => resolveInsightPriorityGroup(insight) === 'learning');
  const lowVolumeCount = learningInsights.filter((insight) => insight.signalBucket === 'low_volume' || insight.statusLabel === 'Low volume').length;
  const tooNewCount = learningInsights.filter((insight) => insight.signalBucket === 'too_new' || insight.statusLabel === 'Too new').length;
  const limitedTrendCount = learningInsights.filter((insight) => insight.signalBucket === 'limited_trend' || insight.statusLabel === 'Limited trend data' || insight.statusLabel === 'Limited recent signal').length;
  const sparseOutcomeCount = learningInsights.filter((insight) => insight.signalBucket === 'sparse_outcomes' || insight.statusLabel === 'Sparse outcomes').length;

  if (count <= 0) {
    return null;
  }

  if (lowVolumeCount === count) {
    return count === 1
      ? 'Nothing urgent stands out, but one campaign is low volume and still too quiet to judge.'
      : `Nothing urgent stands out, but ${count} campaigns are low volume and still too quiet to judge.`;
  }

  if (tooNewCount === count) {
    return count === 1
      ? 'Nothing urgent stands out, but one campaign is still too new to judge.'
      : `Nothing urgent stands out, but ${count} campaigns are still too new to judge.`;
  }

  if (limitedTrendCount === count) {
    return count === 1
      ? 'Nothing urgent stands out, but one campaign still needs a bit more trend history.'
      : `Nothing urgent stands out, but ${count} campaigns still need a bit more trend history.`;
  }

  if (sparseOutcomeCount === count) {
    return count === 1
      ? 'Nothing urgent stands out, but one campaign is getting traffic faster than outcomes.'
      : `Nothing urgent stands out, but ${count} campaigns are getting traffic faster than outcomes.`;
  }

  return count === 1
    ? 'Nothing urgent stands out, but one campaign is still low signal and not ready for a firm call.'
    : `Nothing urgent stands out, but ${count} campaigns are still low signal and not ready for a firm call.`;
}

function buildSharedSituationLine(delivery: InsightDeliverySource, insights: DeliveryInsight[]) {
  return buildInsightsSituationSummary(
    insights as DailyInsight[],
    resolveDeliveryInterpretation(delivery),
  );
}

function resolvePrimaryPlatformLabel(delivery: InsightDeliverySource) {
  const platforms = Array.from(new Set(
    delivery.insights
      .map((insight) => insight.platform)
      .filter((platform): platform is NonNullable<DeliveryInsight['platform']> => Boolean(platform)),
  ));

  if (platforms.length !== 1) {
    return null;
  }

  return platformLabels[platforms[0]] || null;
}

function buildOverallSituationLine(
  delivery: InsightDeliverySource,
  situationInsights: DeliveryInsight[],
  topIssue: DeliveryInsight | null,
  topOpportunity: DeliveryInsight | null,
  recommendationLeadOpportunity: RecommendationLeadOpportunity | null,
  accountInterpretation: ResolvedAccountInterpretation,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  const counts = buildOverviewCounts(delivery);
  const issueScope = topIssue ? buildDeliveryScope(topIssue) : null;
  const opportunityScope = topOpportunity ? buildDeliveryScope(topOpportunity) : recommendationLeadOpportunity?.entityName || null;
  const opportunityStrength = topOpportunity ? resolveOpportunityStrength(topOpportunity) : null;
  const opportunityCopyMode = resolveOpportunityCopyMode({
    insight: topOpportunity,
    recommendationLeadOpportunity,
    accountInterpretation,
    outcomeInterpretation,
  });
  const guardBudgetAction = shouldGuardOpportunityBudgetAction(outcomeInterpretation);
  const newlyActiveCount = countNewlyActiveCampaignInsights(delivery);

  if (
    (
      !topOpportunity
        ? !recommendationLeadOpportunity
        : opportunityStrength !== 'newlyActive'
          && (opportunityCopyMode === 'clearest_upside' || opportunityCopyMode === 'best_current_performer')
    )
  ) {
    const sharedSummary = buildSharedSituationLine(delivery, situationInsights);
    if (sharedSummary) {
      return sharedSummary;
    }
  }

  if (issueScope && opportunityScope) {
    if (opportunityStrength === 'newlyActive') {
      return newlyActiveCount > 1
        ? `Mixed picture: ${issueScope} is the main drag, while ${newlyActiveCount} campaigns are newly active and still only first reads.`
        : `Mixed picture: ${issueScope} is the main drag, while ${opportunityScope} is newly active in this range.`;
    }

    return `Mixed picture: ${issueScope} is the main drag, while ${buildOpportunityOverallFragment(opportunityScope, opportunityCopyMode, guardBudgetAction)}.`;
  }

  if (issueScope) {
    return `The account is under pressure right now. ${issueScope} is the clearest drag on results.`;
  }

  if (opportunityScope) {
    if (opportunityStrength === 'newlyActive') {
      return newlyActiveCount > 1
        ? `No urgent drag stands out. ${newlyActiveCount} campaigns are newly active in this range, so treat the account as a first read rather than a budget call.`
        : `No urgent drag stands out. ${opportunityScope} is newly active in this range, so treat it as a first read rather than a proven upside.`;
    }

    return `No urgent drag stands out. ${buildOpportunityOverallFragment(opportunityScope, opportunityCopyMode, guardBudgetAction)}.`;
  }

  if (counts.fixNow > 0 && counts.opportunities > 0) {
    return `The account is mixed right now. ${counts.fixNow} ${pluralize(counts.fixNow, 'issue')} ${counts.fixNow === 1 ? 'needs' : 'need'} attention before the next budget move.`;
  }

  if (counts.fixNow > 0) {
    return counts.fixNow === 1
      ? 'The account is under pressure right now. One issue needs attention first.'
      : `The account is under pressure right now. ${counts.fixNow} issues need attention first.`;
  }

  if (counts.opportunities > 0) {
    return counts.opportunities === 1
      ? 'One clear opportunity stands out without another urgent issue crowding it out.'
      : `${counts.opportunities} clear opportunities stand out without another urgent issue crowding them out.`;
  }

  if (counts.watch > 0) {
    return counts.watch === 1
      ? 'Nothing urgent stands out, but one campaign still needs watching.'
      : `Nothing urgent stands out, but ${counts.watch} campaigns still need watching.`;
  }

  if (counts.learning > 0) {
    return buildLearningSituationLine(delivery, counts.learning) || 'Nothing urgent stands out in this range.';
  }

  return delivery.summary.trim() || 'Nothing urgent stands out in this range.';
}

function buildOutcomeIssueContextLine(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretation: ResolvedAccountInterpretation,
) {
  if (!interpretation) {
    return null;
  }

  switch (interpretation.mode) {
    case 'intent_heavy':
      return 'Tracked results here are mainly medium conversions such as leads, signups, or trials, so confirm they continue through to purchases or revenue.';
    case 'engagement_heavy':
      if (interpretation.dominantStrength === 'soft') {
        return accountInterpretation.engagementSignalsCountAsSuccess
          ? 'Tracked results here are mainly soft conversions, and those match the selected primary KPI for this account.'
          : 'Tracked results here are mainly soft conversions, so confirm this efficiency still maps to business goals.';
      }

      return accountInterpretation.engagementSignalsCountAsSuccess
        ? 'Tracked results here are mainly diagnostic engagement events, and those match the selected primary KPI for this account.'
        : 'Tracked results here are mainly diagnostic engagement events, so do not treat this as purchase-quality efficiency.';
    case 'noisy_heavy':
      return 'Tracked results here are mainly diagnostic conversions, so do not treat them as purchase-quality outcomes.';
    case 'mixed':
      return interpretation.hasPrimaryBusinessOutcomes && interpretation.hasSofterOutcomes
        ? 'Hard conversions are present, but medium, soft, or diagnostic signals also contribute to the total.'
        : accountInterpretation.engagementSignalsCountAsSuccess
          ? 'Non-hard conversions are carrying much of this total, and that can still be valid for the selected KPI.'
          : 'Non-hard conversions are carrying much of this total, so read the result in context.';
    default:
      return null;
  }
}

function buildOutcomeOpportunityContextLine(
  interpretation: ConversionOutcomeInterpretation | null,
  accountInterpretation: ResolvedAccountInterpretation,
) {
  if (!interpretation) {
    return null;
  }

  switch (interpretation.mode) {
    case 'intent_heavy':
      return 'Treat this as directional because tracked results are mainly medium conversions, not purchases.';
    case 'engagement_heavy':
      if (interpretation.dominantStrength === 'soft') {
        return accountInterpretation.engagementSignalsCountAsSuccess
          ? 'Treat this as directional because results are driven mainly by soft conversions, even though that matches the selected primary KPI here.'
          : 'Do not make profit-style scaling decisions from soft conversions alone.';
      }

      return accountInterpretation.engagementSignalsCountAsSuccess
        ? 'Treat this as directional because results are driven mainly by diagnostic engagement events, even though that matches the selected primary KPI here.'
        : 'Do not make profit-style scaling decisions from diagnostic engagement events.';
    case 'noisy_heavy':
      return 'Do not make profit-style scaling decisions from diagnostic conversions alone.';
    case 'mixed':
      return interpretation.hasPrimaryBusinessOutcomes && interpretation.hasSofterOutcomes
        ? 'Scale carefully only after separating hard conversions from the medium, soft, or diagnostic signals also contributing to results.'
        : accountInterpretation.engagementSignalsCountAsSuccess
          ? 'Treat this as directional because non-hard conversions are carrying much of the volume, even though that can still be valid for the selected primary KPI.'
          : 'Do not make profit-style scaling decisions while non-hard conversions are carrying much of the volume.';
    default:
      return null;
  }
}

function buildIssueTitle(insight: DeliveryInsight) {
  const scope = buildDeliveryScope(insight) || 'This campaign';
  const canSpeakFirmly = insight.decisionReadiness === 'actionable' && (insight.evidenceStrength === 'strong' || insight.priority?.confidenceLevel === 'high');

  switch (insight.type) {
    case 'wasted_spend':
      return canSpeakFirmly
        ? `${scope} is spending without converting.`
        : `${scope} is the clearest spend risk to review first.`;
    case 'traffic_without_results':
      return canSpeakFirmly
        ? `${scope} is attracting traffic but not enough results.`
        : `${scope} is the clearest funnel risk to review first.`;
    case 'funnel_mismatch':
    case 'data_tracking_issue':
      return `${scope} may be leaking performance after the click.`;
    case 'performance_drop':
      return canSpeakFirmly
        ? `${scope} is losing efficiency versus the previous period.`
        : `${scope} is the clearest performance drop to review first.`;
    case 'cost_increase':
      return `${scope} is getting more expensive without better output.`;
    case 'engagement_drop':
      return `${scope} is losing click response.`;
    case 'traffic_quality_issue':
      return `${scope} is bringing in weaker traffic.`;
    case 'change_worsened':
      return `${scope} weakened after the recent change.`;
    default:
      return `${scope} needs attention first.`;
  }
}

function buildOpportunityTitle(
  insight: DeliveryInsight,
  copyMode: OpportunityCopyMode,
  newlyActiveCount: number,
  guardBudgetAction = false,
) {
  const scope = buildDeliveryScope(insight) || 'This campaign';
  const strength = resolveOpportunityStrength(insight);

  if (strength === 'newlyActive') {
    return newlyActiveCount > 1
      ? `${scope} is the clearest first read among several newly active campaigns.`
      : `${scope} is newly active in this range.`;
  }

  if (copyMode === 'current_efficiency_winner') {
    switch (insight.type) {
      case 'change_improved':
        return `${scope} is the clearest current efficiency winner after the recent change.`;
      default:
        return `${scope} is the clearest current efficiency winner right now.`;
    }
  }

  if (copyMode === 'measured_budget_test') {
    if (guardBudgetAction) {
      return `${scope} is the strongest directional performer to review.`;
    }

    return `${scope} is the next measured budget test.`;
  }

  if (strength !== 'absolute') {
    switch (insight.type) {
      case 'change_improved':
        return `${scope} is the best current performer in the account after the recent change.`;
      default:
        return `${scope} is the best current performer in the account right now.`;
    }
  }

  switch (insight.type) {
    case 'scaling_opportunity':
      if (guardBudgetAction) {
        return `${scope} is the strongest directional performer to review.`;
      }

      return `${scope} is the clearest place to add budget.`;
    case 'positive_spike':
      return `${scope} is showing the strongest upside right now.`;
    case 'change_improved':
      return `${scope} is holding up better after the recent change.`;
    default:
      return `${scope} is the clearest place to lean in.`;
  }
}

function buildIssueRiskLine(insight: DeliveryInsight) {
  const canUseConsequenceLanguage = insight.decisionReadiness === 'actionable'
    && (insight.evidenceStrength === 'strong' || insight.priority?.confidenceLevel === 'high')
    && ((currentMetric(insight, 'spend') || 0) >= 30 || insight.isOngoing);

  if (!canUseConsequenceLanguage) {
    if (insight.decisionReadiness === 'too_early' || insight.evidenceStrength === 'weak') {
      return 'This is the first place to review, but the sample is still early.';
    }

    return null;
  }

  switch (insight.type) {
    case 'wasted_spend':
    case 'traffic_without_results':
    case 'funnel_mismatch':
    case 'data_tracking_issue':
    case 'traffic_quality_issue':
      return 'If nothing changes: more spend is likely to keep landing without enough results.';
    case 'performance_drop':
    case 'change_worsened':
      return 'If nothing changes: this is likely to keep dragging account efficiency.';
    case 'cost_increase':
      return 'If nothing changes: costs are likely to stay elevated without better output.';
    case 'engagement_drop':
      return 'If nothing changes: response is likely to keep softening.';
    default:
      return null;
  }
}

function buildOpportunityContextLine(
  insight: DeliveryInsight,
  copyMode: OpportunityCopyMode,
  newlyActiveCount: number,
  guardBudgetAction = false,
) {
  const currentRoas = currentMetric(insight, 'roas');
  const previousRoas = baselineMetric(insight, 'roas');
  const currentConversions = currentMetric(insight, 'conversions');
  const previousConversions = baselineMetric(insight, 'conversions');
  const strength = resolveOpportunityStrength(insight);
  const currentPerformerLabel = copyMode === 'current_efficiency_winner'
    ? 'the clearest current efficiency winner'
    : 'the best current performer in the account';

  if (strength === 'newlyActive') {
    return newlyActiveCount > 1
      ? 'Several campaigns are newly active in this range, so keep this as a first read rather than a true improvement signal.'
      : 'No prior baseline is available yet, so use this as a first read rather than a true improvement signal.';
  }

  const guardedRoasNarrative = buildGuardedMetricChangeNarrative({
    metric: 'roas',
    previous: previousRoas,
    current: currentRoas,
    context: {
      roas: currentRoas,
      conversions: currentConversions,
    },
    capitalizeLabel: true,
  });
  const guardedConversionNarrative = buildGuardedMetricChangeNarrative({
    metric: 'conversions',
    previous: previousConversions,
    current: currentConversions,
    context: {
      roas: currentRoas,
      conversions: currentConversions,
    },
    capitalizeLabel: true,
  });

  if (guardedRoasNarrative && currentRoas !== null && previousRoas !== null && currentRoas > previousRoas) {
    return `${guardedRoasNarrative}.`;
  }

  if (
    guardedConversionNarrative
    && currentConversions !== null
    && previousConversions !== null
    && currentConversions > previousConversions
  ) {
    return `${guardedConversionNarrative}.`;
  }

  if (
    currentRoas !== null
    && previousRoas !== null
    && currentRoas > previousRoas
    && currentRoas < 0.5
  ) {
    return 'This is better than the previous period, but ROAS is still too low to justify a bigger budget.';
  }

  if (
    currentConversions !== null
    && previousConversions !== null
    && currentConversions > previousConversions
    && currentConversions <= 1
  ) {
    return 'This is better than the previous period, but the result is still too small to scale hard.';
  }

  if (strength !== 'absolute') {
    if (copyMode === 'measured_budget_test') {
      if (guardBudgetAction) {
        return 'Treat this as a directional benchmark, not a budget test.';
      }

      return 'Treat this as the next measured budget test, not a guaranteed scale-ready winner.';
    }

    if (insight.decisionReadiness === 'too_early' || insight.evidenceStrength === 'weak') {
      return `It is ${currentPerformerLabel} right now, but the sample is still thin.`;
    }

    if (currentRoas !== null && currentRoas < 1) {
      return `It is ${currentPerformerLabel} right now, but efficiency is still weak in absolute terms.`;
    }

    if (currentConversions !== null && currentConversions <= 2) {
      return `It is ${currentPerformerLabel} right now, but result volume is still light.`;
    }

    return `It is ${currentPerformerLabel} right now, but that is still a relative read rather than a scale-ready verdict.`;
  }

  if (insight.decisionReadiness !== 'actionable') {
    return 'This is moving in the right direction, but it still needs a bit more proof.';
  }

  if (copyMode === 'measured_budget_test') {
    if (guardBudgetAction) {
      return 'This is the clearest directional performer right now; validate conversion quality before changing budget.';
    }

    return 'This is the clearest measured budget test right now.';
  }

  return 'This is the safest place to test more budget right now.';
}

function normalizeAction(value: string) {
  return value.trim().replace(/[.]+$/, '').toLowerCase();
}

function lowerCaseFirst(value: string) {
  if (!value) {
    return value;
  }

  return `${value.charAt(0).toLowerCase()}${value.slice(1)}`;
}

function buildNextStep(insight: DeliveryInsight) {
  const action = insight.action.trim();
  if (!action) {
    return null;
  }

  if (isAccountLevelInsight(insight)) {
    return action;
  }

  const scope = buildDeliveryScope(insight);
  if (!scope) {
    return action;
  }

  const normalizedAction = normalizeAction(action);
  const normalizedEntityName = insight.entityName?.trim().toLowerCase();
  if (
    normalizedAction.includes(scope.trim().toLowerCase())
    || (normalizedEntityName ? normalizedAction.includes(normalizedEntityName) : false)
  ) {
    return action;
  }

  return `For ${scope}: ${lowerCaseFirst(action)}`;
}

function buildGuardedOpportunityActionLine(insight: DeliveryInsight, outcomeInterpretation: ConversionOutcomeInterpretation | null) {
  const action = insight.action.trim();
  if (!action) {
    return null;
  }

  if (!shouldGuardOpportunityBudgetAction(outcomeInterpretation)) {
    return `Do next: ${action}`;
  }

  return 'Do next: Validate the tracked outcome quality before changing budget.';
}

function buildNextSteps(
  delivery: InsightDeliverySource,
  insights: DeliveryInsight[],
  topAccountFix: DeliveryInsight | null,
  topIssue: DeliveryInsight | null,
  topOpportunity: DeliveryInsight | null,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  const guardOpportunityAction = shouldGuardOpportunityBudgetAction(outcomeInterpretation);
  const recommendationSteps = delivery.globalRecommendation?.steps
    ?.map((step) => step.trim())
    .filter((step): step is string => Boolean(step))
    .slice(0, 3)
    .map((step) => (step.endsWith('.') ? step : `${step}.`));

  if (!guardOpportunityAction && recommendationSteps && recommendationSteps.length > 0) {
    return recommendationSteps;
  }

  const orderedInsights = [topAccountFix, topIssue, ...insights, topOpportunity].filter((insight): insight is DeliveryInsight => Boolean(insight));
  const seen = new Set<string>();
  const steps: string[] = [];

  orderedInsights.forEach((insight) => {
    if (steps.length >= 3) {
      return;
    }

    const step = guardOpportunityAction && insight === topOpportunity
      ? 'Validate the tracked outcome quality before changing budget.'
      : buildNextStep(insight);
    if (!step) {
      return;
    }

    const normalizedStep = normalizeAction(step);
    if (seen.has(normalizedStep)) {
      return;
    }

    seen.add(normalizedStep);
    steps.push(step.endsWith('.') ? step : `${step}.`);
  });

  if (steps.length > 0) {
    return steps;
  }

  return ['Keep budgets steady and review the next full day of data before making a bigger move.'];
}

function buildOpportunityFallbackLine(
  delivery: InsightDeliverySource,
  topIssue: DeliveryInsight | null,
  recommendationLeadOpportunity: RecommendationLeadOpportunity | null,
) {
  const counts = buildOverviewCounts(delivery);

  if (recommendationLeadOpportunity?.entityName) {
    return recommendationLeadOpportunity.mode === 'measured_budget_test'
      ? `${recommendationLeadOpportunity.entityName} is the next measured budget test.`
      : `${recommendationLeadOpportunity.entityName} is the clearest current efficiency winner.`;
  }

  if (topIssue) {
    return 'No separate budget winner stands out while the main issue is still unresolved.';
  }

  if (counts.learning > 0) {
    return 'No campaign has enough signal yet to call a confident budget winner.';
  }

  if (counts.watch > 0 || counts.stable > 0) {
    return 'No campaign is separating itself clearly enough to be the next budget move yet.';
  }

  return 'No campaign is separating itself as the next budget move yet.';
}

function isLowSignalHeavy(delivery: InsightDeliverySource) {
  const counts = buildOverviewCounts(delivery);
  return counts.evaluatedCampaigns > 0 && counts.learning >= Math.ceil(counts.evaluatedCampaigns * 0.6);
}

function buildDerivedOpportunityContextLine(recommendationLeadOpportunity: RecommendationLeadOpportunity | null) {
  if (!recommendationLeadOpportunity) {
    return null;
  }

  return recommendationLeadOpportunity.mode === 'measured_budget_test'
    ? 'Treat this as the next measured budget test, not a guaranteed scale-ready winner.'
    : 'Treat this as the clearest current efficiency read, not a firm scale call.';
}

function buildActionSummary(
  delivery: InsightDeliverySource,
  topAccountFix: DeliveryInsight | null,
  topIssue: DeliveryInsight | null,
  topOpportunity: DeliveryInsight | null,
  outcomeInterpretation: ConversionOutcomeInterpretation | null,
) {
  const recommendationSummary = delivery.globalRecommendation?.summary?.trim();
  const guardOpportunityAction = shouldGuardOpportunityBudgetAction(outcomeInterpretation);
  if (recommendationSummary && !guardOpportunityAction) {
    return recommendationSummary;
  }

  const lowSignalHeavy = isLowSignalHeavy(delivery);
  const leadIssue = topAccountFix || topIssue;
  const issueScope = leadIssue ? buildDeliveryScope(leadIssue) : null;
  const opportunityScope = topOpportunity ? buildDeliveryScope(topOpportunity) : null;
  const opportunityReadyToScale = Boolean(
    topOpportunity
      && resolveOpportunityStrength(topOpportunity) === 'absolute'
      && topOpportunity.decisionReadiness === 'actionable',
  );

  if (leadIssue && isAccountLevelInsight(leadIssue)) {
    const accountLead = ['data_tracking_issue', 'funnel_mismatch'].includes(leadIssue.type)
      ? 'Check tracking first'
      : leadIssue.type === 'change_worsened'
        ? 'Review the recent account-level change first'
        : 'Review the account-level issue first';

    if (!topOpportunity || !opportunityScope) {
      return lowSignalHeavy
        ? `${accountLead}. Most of the account is still low signal.`
        : `${accountLead} before making bigger campaign changes.`;
    }

    if (guardOpportunityAction) {
      return `${accountLead}. Use ${opportunityScope} as a directional benchmark while conversion quality is validated.`;
    }

    return !opportunityReadyToScale
      ? `${accountLead}. Strongest current efficiency is ${opportunityScope}, but confirmation is still needed after that.`
      : `${accountLead}. ${opportunityScope} is the clearest place for the next budget test after that.`;
  }

  if (leadIssue && topOpportunity && issueScope && opportunityScope) {
    if (normalizeAction(leadIssue.action).startsWith('pause')) {
      if (guardOpportunityAction) {
        return `Pause ${issueScope} first. Use ${opportunityScope} as a directional benchmark while conversion quality is validated.`;
      }

      return !opportunityReadyToScale
        ? `Pause ${issueScope} first. Strongest current efficiency is ${opportunityScope}, but confirmation is still needed.`
        : `Pause ${issueScope} first. ${opportunityScope} is the clearest place for the next budget test.`;
    }

    if (guardOpportunityAction) {
      return `Start with ${issueScope}, then validate conversion quality before changing budget around ${opportunityScope}.`;
    }

    return !opportunityReadyToScale
      ? `Start with ${issueScope}, then keep ${opportunityScope} as the benchmark while more data builds.`
      : `Start with ${issueScope}, then test ${opportunityScope} next.`;
  }

  if (leadIssue && issueScope) {
    if (normalizeAction(leadIssue.action).startsWith('pause')) {
      return lowSignalHeavy
        ? `Pause ${issueScope} first, then recheck the low-signal campaigns.`
        : `Pause ${issueScope} first before making bigger moves elsewhere.`;
    }

    return `Start with ${issueScope} before making bigger budget moves.`;
  }

  if (topOpportunity && opportunityScope) {
    if (guardOpportunityAction) {
      return `No urgent fix stands out. Validate conversion quality before changing budget around ${opportunityScope}.`;
    }

    if (opportunityReadyToScale) {
      return lowSignalHeavy
        ? `${opportunityScope} is the clearest current winner, but the rest of the account still needs more proof.`
        : `No urgent fix stands out. ${opportunityScope} is the clearest place for the next budget test.`;
    }

    return lowSignalHeavy
      ? `Keep testing, but avoid scaling until a stronger pattern forms. Strongest current efficiency is ${opportunityScope}.`
      : `Strongest current efficiency is ${opportunityScope}, but confirmation is still needed.`;
  }

  if (lowSignalHeavy || buildOverviewCounts(delivery).learning > 0) {
    return 'Keep testing, but avoid scaling until a stronger pattern forms.';
  }

  return delivery.globalRecommendation?.summary || 'Keep budgets steady and review the next full day of data before making a bigger move.';
}

function buildInterpretationNote(
  delivery: InsightDeliverySource,
  topOpportunity: DeliveryInsight | null,
  recommendationLeadOpportunity: RecommendationLeadOpportunity | null,
) {
  const interpretation = resolveDeliveryInterpretation(delivery);
  const platformLabel = resolvePrimaryPlatformLabel(delivery);
  const conversions = delivery.reportSummary?.conversions;
  const counts = buildOverviewCounts(delivery);

  if (interpretation.audienceBuildingMode) {
    return `${interpretation.narrative} ${interpretation.detail}`;
  }

  if (interpretation.delayedMonetization) {
    return `${interpretation.narrative} ${interpretation.detail}`;
  }

  if (
    platformLabel === 'Google'
    && typeof conversions === 'number'
    && conversions < 3
    && (
      counts.learning > 0
      || recommendationLeadOpportunity?.mode === 'current_efficiency_winner'
      || (topOpportunity && resolveOpportunityStrength(topOpportunity) !== 'absolute')
    )
  ) {
    return 'On Google, conversion signal is still sparse here, so treat this as the best current performer in the account, not a firm scale call.';
  }

  if (counts.learning > 0 && !topOpportunity && !recommendationLeadOpportunity) {
    return 'Signal is still thin, so keep hard budget changes off the table until another full range lands.';
  }

  return null;
}

function buildDeliveryScope(insight: InsightDeliverySource['insights'][number]) {
  const entityName = insight.entityName?.trim();
  const entityLabel = insight.entityLabel?.trim();

  if (entityName && entityLabel) {
    const normalizedEntityName = entityName.toLowerCase();
    const normalizedEntityLabel = entityLabel.toLowerCase();
    return normalizedEntityLabel === 'account' || normalizedEntityName.includes(normalizedEntityLabel)
      ? entityName
      : `${entityName} ${normalizedEntityLabel}`;
  }

  return entityName || entityLabel || null;
}

function buildAudienceGrowthMetricLine(delivery: InsightDeliverySource) {
  const metric = delivery.conversionBreakdown?.audienceGrowthMetric;
  if (!metric) {
    return null;
  }

  return `${metric.sourceSummary}. ${metric.explanation}`;
}

function buildDataWarningLines(delivery: InsightDeliverySource) {
  return Array.from(new Set(
    (delivery.warnings || [])
      .map((warning) => warning.message.trim())
      .filter(Boolean),
  )).map((message) => `Data warning: ${message}`);
}

export function buildStoredDeliveryDecisionPayload(
  periodLabel: string,
  delivery: InsightDeliverySource,
): StoredDeliveryDecisionPayload {
  const selection = buildRecommendationSelection({
    campaignInsights: delivery.insights.filter((insight) => !isAccountLevelInsight(insight)),
    accountInsights: delivery.insights.filter(isAccountLevelInsight),
  });
  const orderedInsights = [...selection.accountInsights, ...selection.campaignInsights];
  const topAccountFix = selection.topAccountFix;
  const topIssue = selection.topIssue;
  const topOpportunity = selection.topOpportunity;
  const situationInsights = selection.campaignInsights.length > 0
    ? selection.campaignInsights
    : orderedInsights;
  const currency = resolveCurrency(delivery, topIssue || topOpportunity || orderedInsights[0] || null);
  const interpretation = resolveDeliveryInterpretation(delivery);
  const outcomeInterpretation = buildConversionOutcomeInterpretation(delivery.conversionBreakdown?.rows || []);
  const recommendationLeadOpportunity = resolveRecommendationLeadOpportunity(delivery);
  const opportunityCopyMode = resolveOpportunityCopyMode({
    insight: topOpportunity,
    recommendationLeadOpportunity,
    accountInterpretation: interpretation,
    outcomeInterpretation,
  });
  const newlyActiveCount = countNewlyActiveCampaignInsights(delivery);
  const interpretationNote = buildInterpretationNote(delivery, topOpportunity, recommendationLeadOpportunity);
  const outcomeNarrativeLines = buildConversionOutcomeNarrativeLines(outcomeInterpretation, interpretation);
  const outcomeIssueContextLine = buildOutcomeIssueContextLine(outcomeInterpretation, interpretation);
  const outcomeOpportunityContextLine = buildOutcomeOpportunityContextLine(outcomeInterpretation, interpretation);
  const guardOpportunityBudgetAction = shouldGuardOpportunityBudgetAction(outcomeInterpretation);
  const primaryKpiLine = interpretation.usesCustomPrimaryResultLabels || interpretation.delayedMonetization
    ? `Primary KPI: ${interpretation.primaryKpiLabel}.`
    : null;
  const overallLines = [
    buildOverallSituationLine(
      delivery,
      situationInsights,
      topIssue,
      topOpportunity,
      recommendationLeadOpportunity,
      interpretation,
      outcomeInterpretation,
    ),
    primaryKpiLine,
    ...buildDataWarningLines(delivery),
    buildAudienceGrowthMetricLine(delivery),
    buildSummaryMetricLine('Current range', delivery.reportSummary, currency, interpretation, delivery.conversionBreakdown?.audienceGrowthMetric || null),
    buildSummaryMetricLine('Previous period', delivery.comparisonSummary, currency, interpretation, delivery.conversionBreakdown?.audienceGrowthMetric || null),
    ...outcomeNarrativeLines.slice(0, 2),
  ].filter((line): line is string => Boolean(line));

  const topIssueLines = topIssue
    ? [
        buildIssueTitle(topIssue),
        buildInsightEvidenceLine(delivery, topIssue),
        ...buildTrustExplanationLines(topIssue),
        buildPreviousPeriodLine(delivery, topIssue),
        buildIssueRiskLine(topIssue),
        outcomeIssueContextLine,
        topIssue.action.trim() ? `Do next: ${topIssue.action.trim()}` : null,
      ].filter((line): line is string => Boolean(line))
    : ['No urgent issue stands out from the available data.'];

  const topOpportunityLines = topOpportunity
    ? [
        buildOpportunityTitle(topOpportunity, opportunityCopyMode, newlyActiveCount, guardOpportunityBudgetAction),
        buildInsightEvidenceLine(delivery, topOpportunity),
        ...buildTrustExplanationLines(topOpportunity),
        buildPreviousPeriodLine(delivery, topOpportunity),
        buildOpportunityContextLine(topOpportunity, opportunityCopyMode, newlyActiveCount, guardOpportunityBudgetAction),
        outcomeOpportunityContextLine,
        buildGuardedOpportunityActionLine(topOpportunity, outcomeInterpretation),
      ].filter((line): line is string => Boolean(line))
    : [
        buildOpportunityFallbackLine(delivery, topIssue, recommendationLeadOpportunity),
        buildDerivedOpportunityContextLine(recommendationLeadOpportunity),
        outcomeOpportunityContextLine,
      ].filter((line): line is string => Boolean(line));
  const hasOpportunitySignal = Boolean(topOpportunity || recommendationLeadOpportunity);
  const topOpportunityHeading = hasOpportunitySignal
    && (opportunityCopyMode === 'current_efficiency_winner' || opportunityCopyMode === 'best_current_performer' || opportunityCopyMode === 'newly_active')
    ? 'Best current performer'
    : 'Top opportunity';

  return {
    version: 1,
    header: `AdPulse / ${periodLabel}`,
    sections: [
      { heading: 'Overall situation', lines: overallLines },
      { heading: 'Top issue', lines: topIssueLines },
      { heading: topOpportunityHeading, lines: topOpportunityLines },
      {
        heading: 'What to do next',
        lines: [buildActionSummary(delivery, topAccountFix, topIssue, topOpportunity, outcomeInterpretation)],
        listItems: buildNextSteps(delivery, selection.campaignInsights, topAccountFix, topIssue, topOpportunity, outcomeInterpretation),
      },
      ...(interpretationNote ? [{ heading: 'Interpretation note', lines: [interpretationNote] }] : []),
    ],
  };
}

function buildDeliveryModel(
  decision: StoredDeliveryDecisionPayload,
  options: InsightDeliveryFormattingOptions = {},
): DeliveryModel {
  return {
    version: decision.version,
    header: decision.header,
    sections: cloneStoredDecisionSections(decision.sections),
    callToAction: buildDeliveryCallToAction(options.detailsUrl),
  };
}

export function buildReportDetailsUrl(
  appUrl: string | null | undefined,
  range: DateRange,
  runId?: string | null,
  options?: { attributionModel?: string | null },
): string | null {
  const normalizedAppUrl = appUrl?.trim().replace(/\/+$/, '');
  if (!normalizedAppUrl) {
    return null;
  }

  const search = new URLSearchParams({
    startDate: range.start,
    endDate: range.end,
  });

  if (runId?.trim()) {
    search.set('runId', runId.trim());
  }

  const attributionModel = options?.attributionModel?.trim();
  if (attributionModel && attributionModel !== CANONICAL_ATTRIBUTION_MODEL) {
    search.set('attributionModel', attributionModel);
  }

  return `${normalizedAppUrl}/app/reports?${search.toString()}`;
}

export function buildInsightsDetailsUrl(
  appUrl: string | null | undefined,
  range: DateRange,
  options?: { fullScope?: boolean; accountIds?: string[]; workspaceId?: string },
): string | null {
  const normalizedAppUrl = appUrl?.trim().replace(/\/+$/, '');
  if (!normalizedAppUrl) {
    return null;
  }

  const search = new URLSearchParams({
    startDate: range.start,
    endDate: range.end,
  });

  if (options?.fullScope) {
    search.set('scope', 'full');
  }
  if (options?.workspaceId) search.set('workspaceId', options.workspaceId);
  options?.accountIds?.forEach((accountId) => search.append('accountIds', accountId));

  return `${normalizedAppUrl}/app/insights?${search.toString()}`;
}

function isInsightsDetailsUrl(detailsUrl: string | null | undefined) {
  return Boolean(detailsUrl && /\/app\/insights(?:\?|$)/.test(detailsUrl));
}

function buildDeliveryCallToActionLabel(detailsUrl: string | null | undefined) {
  return isInsightsDetailsUrl(detailsUrl) ? 'Open Insights' : 'Open in AdPulse';
}

function buildDeliveryCallToAction(detailsUrl: string | null | undefined) {
  return detailsUrl ? `${buildDeliveryCallToActionLabel(detailsUrl)}: ${detailsUrl}` : null;
}

function renderTextTable(table: StoredDeliveryDecisionTable): string[] {
  if (table.rows.length === 0) {
    return [];
  }

  return [
    table.headers.join(' | '),
    ...table.rows.map((row) => row.map((cell) => `${cell.value}${cell.badge ? ` (${cell.badge})` : ''}`).join(' | ')),
  ];
}

export function buildTelegramMessage(
  periodLabel: string,
  delivery: InsightDeliverySource,
  options: InsightDeliveryFormattingOptions = {},
): string {
  return renderStoredDeliveryDecisionTelegram(buildStoredDeliveryDecisionPayload(periodLabel, delivery), options);
}

export function renderStoredDeliveryDecisionTelegram(
  decision: StoredDeliveryDecisionPayload,
  options: InsightDeliveryFormattingOptions = {},
): string {
  const model = buildDeliveryModel(decision, options);

  return [
    model.header,
    ...model.sections.map((section) => {
      const lines = [section.heading, ...section.lines].filter(Boolean);
      if (section.table) {
        lines.push(...renderTextTable(section.table));
      }
      if (section.listItems?.length) {
        lines.push(...section.listItems.map((item, index) => `${index + 1}. ${item}`));
      }
      return lines.join('\n');
    }),
    model.callToAction,
  ].filter(Boolean).join('\n\n');
}

function escapeHtml(value: string | null | undefined): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderDecisionTableHtml(table: StoredDeliveryDecisionTable) {
  if (table.rows.length === 0) {
    return '';
  }

  const toneStyles: Record<NonNullable<StoredDeliveryDecisionTableCell['tone']>, string> = {
    negative: 'background: #ffe8e4; color: #9b1c12;',
    neutral: 'background: #eef3f8; color: #516173;',
    positive: 'background: #e5f7ec; color: #126b35;',
  };
  const headerHtml = table.headers.map((header) => (
    `<th style="padding: 9px 10px; border-bottom: 1px solid #d9e4f2; text-align: left; color: #516173; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; white-space: nowrap;">${escapeHtml(header)}</th>`
  )).join('');
  const rowsHtml = table.rows.map((row) => {
    const cellsHtml = row.map((cell, index) => {
      const badgeTone = cell.tone || 'neutral';
      const badgeHtml = cell.badge
        ? `<span style="display: inline-block; margin-top: 4px; padding: 2px 6px; border-radius: 999px; font-size: 11px; line-height: 1.2; font-weight: 700; ${toneStyles[badgeTone]}">${escapeHtml(cell.badge)}</span>`
        : '';
      const weight = index === 0 ? 'font-weight: 700;' : 'font-weight: 600;';

      return `<td style="padding: 10px; border-bottom: 1px solid #edf2f7; vertical-align: top; ${index === 0 ? 'min-width: 150px;' : 'white-space: nowrap;'}"><div style="${weight} color: #07111f;">${escapeHtml(cell.value)}</div>${badgeHtml}</td>`;
    }).join('');

    return `<tr>${cellsHtml}</tr>`;
  }).join('');

  return [
    '<div style="overflow-x: auto; margin-top: 10px;">',
    '<table style="width: 100%; border-collapse: collapse; border: 1px solid #d9e4f2; border-radius: 12px; overflow: hidden; font-size: 12px;">',
    `<thead style="background: #f4f7fb;"><tr>${headerHtml}</tr></thead>`,
    `<tbody>${rowsHtml}</tbody>`,
    '</table>',
    '</div>',
  ].join('');
}

export function buildEmailHtml(
  periodLabel: string,
  delivery: InsightDeliverySource,
  options: InsightDeliveryFormattingOptions = {},
): string {
  return renderStoredDeliveryDecisionHtml(buildStoredDeliveryDecisionPayload(periodLabel, delivery), options);
}

export function renderStoredDeliveryDecisionHtml(
  decision: StoredDeliveryDecisionPayload,
  options: InsightDeliveryFormattingOptions = {},
): string {
  const model = buildDeliveryModel(decision, options);
  const callToActionHtml = options.detailsUrl
    ? [
        '<p style="margin: 18px 0 0;">',
        `<a href="${escapeHtml(options.detailsUrl)}" style="display: inline-block; padding: 10px 14px; border-radius: 10px; background: #07111f; color: #ffffff; text-decoration: none; font-weight: 600;">${escapeHtml(buildDeliveryCallToActionLabel(options.detailsUrl))}</a>`,
        '</p>',
      ].join('')
    : '';

  const sectionsHtml = model.sections.map((section) => {
    const linesHtml = section.lines.map((line) => `<p style="margin: 0 0 10px;">${escapeHtml(line)}</p>`).join('');
    const tableHtml = section.table ? renderDecisionTableHtml(section.table) : '';
    const headingHtml = section.heading.trim()
      ? `<p style="margin: 0 0 10px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #516173; font-weight: 700;">${escapeHtml(section.heading)}</p>`
      : '';
    const listHtml = section.listItems?.length
      ? `<ol style="margin: 0; padding-left: 18px;">${section.listItems.map((item) => `<li style="margin: 0 0 8px;">${escapeHtml(item)}</li>`).join('')}</ol>`
      : '';
    const sectionStyle = section.table
      ? 'margin: 0 0 18px; padding: 0;'
      : 'margin: 0 0 14px; padding: 16px; border: 1px solid #d9e4f2; border-radius: 14px; background: #f8fbff;';

    return [
      `<div style="${sectionStyle}">`,
      headingHtml,
      linesHtml,
      tableHtml,
      listHtml,
      '</div>',
    ].join('');
  }).join('');

  return [
    '<div style="font-family: Arial, sans-serif; color: #07111f; line-height: 1.5;">',
    `<p style="margin: 0 0 16px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #516173; font-weight: 700;">${escapeHtml(model.header)}</p>`,
    sectionsHtml,
    callToActionHtml,
    '</div>',
  ].join('');
}

export function buildPlainTextEmailHtml(message: string): string {
  const blocks = message
    .split(/\n\n+/)
    .map((block) => block.trim())
    .filter(Boolean);

  return [
    '<div style="font-family: Arial, sans-serif; color: #07111f; line-height: 1.5;">',
    ...blocks.map((block) => `<p style="margin: 0 0 14px; white-space: pre-wrap;">${escapeHtml(block)}</p>`),
    '</div>',
  ].join('');
}
