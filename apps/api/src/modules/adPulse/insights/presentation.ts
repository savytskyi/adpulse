import type { AdPlatformSlug, DateRange } from '../types';
import { audienceEfficiencyAttributionCopy, shouldDeemphasizeRoasForContext } from './context';
import {
  formatNoPrimaryResults,
  formatPrimaryResultCount,
  resolveAccountInterpretation,
  supportsBreakEvenFraming,
  type ResolvedAccountInterpretation,
} from '../adMetrics/accountInterpretation';
import { buildGuardedMetricChangeNarrative } from './narrativeChange';
import { insightsConfig } from './config';
import { formatRangeLabel } from './rangeLabel';
import { dayCount, dayDifference, round } from './math';
import { formatDecimal } from './numberFormat';
import { isMeasuredScaleCandidateLabel } from './positiveLabeling';
import { resolveLowerLevel, selectScopeRows } from './rowScope';
import type { DailyInsight, DailyMetricRow, InsightContributor, InsightContributorMetric, InsightEntityLevel } from './types';

function formatMoney(amount: number | null, currency: string | null): string {
  if (amount === null) {
    return 'n/a';
  }

  return formatDecimal(amount, 2, currency);
}

function formatCount(value: number | null): string {
  if (value === null) {
    return 'n/a';
  }

  return formatDecimal(value, Number.isInteger(value) ? 0 : 1);
}

function formatRate(value: number | null): string {
  if (value === null) {
    return 'n/a';
  }

  return `${formatDecimal(value, 1)}%`;
}

function formatRatio(value: number | null): string {
  if (value === null) {
    return 'n/a';
  }

  return formatDecimal(value, 1);
}

function formatPrimaryResults(
  interpretation: ResolvedAccountInterpretation,
  value: number | null,
): string {
  return formatPrimaryResultCount(interpretation, value, formatCount(value));
}

function formatInsightPrimaryResults(insight: DailyInsight, interpretation: ResolvedAccountInterpretation, value: number | null): string {
  const profileVisits = insight.metrics?.instagramProfileVisits?.current;
  if (profileVisits !== null && profileVisits !== undefined) {
    return `${formatCount(profileVisits)} ${profileVisits === 1 ? 'profile visit' : 'profile visits'}`;
  }

  const follows = insight.metrics?.instagramFollows?.current;
  if (follows !== null && follows !== undefined && insight.context?.primaryGoal === 'audience_growth') {
    return `${formatCount(follows)} ${follows === 1 ? 'follower' : 'followers'}`;
  }

  return formatPrimaryResults(interpretation, value);
}

function resolveAttributionAwareSparseOutcomeCopy(insight: DailyInsight, interpretation: ResolvedAccountInterpretation) {
  if (insight.context?.primaryGoal === 'traffic') {
    return 'Traffic efficiency is measurable, but revenue is not attributed yet.';
  }

  if (insight.context?.primaryGoal === 'audience_growth') {
    return insight.metrics?.instagramProfileVisits?.current !== null && insight.metrics?.instagramProfileVisits?.current !== undefined
      ? 'Profile-visit efficiency is measurable, but purchases are not connected to this campaign.'
      : 'Audience-growth efficiency is measurable, but purchases are not connected to this campaign.';
  }

  if (insight.context?.primaryGoal === 'awareness') {
    return 'Reach and delivery are measurable, but revenue is not attributed to this campaign.';
  }

  return interpretation.usesCustomPrimaryResultLabels
    ? `Clicks look meaningful, but ${interpretation.primaryResultPlural} are still too sparse for a firm call.`
    : 'Clicks look meaningful, but business outcomes are still too sparse for a firm call.';
}

function ensureTrailingPeriod(value: string): string {
  const trimmed = value.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function appendContextSentence(value: string, sentence: string | null): string {
  if (!sentence) {
    return value;
  }

  const normalizedValue = value.trim();
  const normalizedSentence = ensureTrailingPeriod(sentence);
  if (normalizedValue.toLowerCase().includes(normalizedSentence.toLowerCase().replace(/[.!?]$/, ''))) {
    return normalizedValue;
  }

  return `${ensureTrailingPeriod(normalizedValue)} ${normalizedSentence}`;
}

function buildEvidenceNeededText(insight: DailyInsight): string | null {
  const needed = insight.policy?.suggestedEvidenceNeeded;
  if (!needed) {
    return null;
  }

  if (needed.activeDays && needed.clicks) {
    return `Recheck after ${needed.activeDays} more ${needed.activeDays === 1 ? 'active day' : 'active days'} or about ${needed.clicks} more clicks.`;
  }

  if (needed.activeDays) {
    return `Recheck after ${needed.activeDays} more ${needed.activeDays === 1 ? 'active day' : 'active days'}.`;
  }

  if (needed.clicks) {
    return `Recheck after about ${needed.clicks} more clicks.`;
  }

  if (needed.conversions) {
    return `Recheck after about ${needed.conversions} more ${needed.conversions === 1 ? 'result' : 'results'}.`;
  }

  return null;
}

function adaptInsightCopyForContext(
  insight: DailyInsight,
  copy: Pick<DailyInsight, 'whatHappened' | 'why' | 'action'>,
  ongoingMatches = 0,
): Pick<DailyInsight, 'whatHappened' | 'why' | 'action'> {
  const decisionContext = insight.context;
  const policy = insight.policy;
  let { whatHappened, why, action } = copy;

  if (!decisionContext || !policy) {
    return copy;
  }

  const isLearningInsight = insight.type === 'early_learning';
  const shouldUseAudienceEfficiencyRead = shouldDeemphasizeRoasForContext(decisionContext);

  if (policy.shouldAvoidDefinitiveLanguage && !isLearningInsight) {
    whatHappened = whatHappened.replace(/is likely being wasted/i, 'is not proven yet');
    why = appendContextSentence(why, 'Signal is still early.');
  }

  if (!isLearningInsight && shouldUseAudienceEfficiencyRead) {
    why = appendContextSentence(why, audienceEfficiencyAttributionCopy);
  } else if (!isLearningInsight && (decisionContext.attributionQuality === 'weak' || decisionContext.attributionQuality === 'none')) {
    why = appendContextSentence(why, decisionContext.primaryGoal === 'traffic'
      ? 'Judge this mainly on CPC, CTR, and traffic quality unless sales tracking is configured.'
      : decisionContext.primaryGoal === 'audience_growth'
        ? 'Judge this mainly on audience efficiency unless sales tracking is configured.'
        : 'Revenue attribution is limited; use this as a directional read.');
  }

  if (!isLearningInsight && decisionContext.primaryGoal === 'audience_growth' && !shouldUseAudienceEfficiencyRead) {
    why = appendContextSentence(why, 'Judge this first on audience efficiency, not ROAS alone.');
  }

  if (!isLearningInsight && (decisionContext.funnelType === 'messy' || decisionContext.attributionQuality === 'partial')) {
    why = appendContextSentence(why, 'Treat this as directional until attribution gets cleaner.');
  }

  if (
    insight.type !== 'early_learning'
    && insight.type !== 'data_tracking_issue'
    && insight.type !== 'engagement_drop'
    && ongoingMatches <= 0
    && (
      decisionContext.lifecycleStage === 'new'
      || policy.shouldShowWaitForMoreData
      || policy.strengthCap === 'wait'
      || policy.strengthCap === 'monitor'
    )
  ) {
    const recheckText = buildEvidenceNeededText(insight)
      || (policy.suggestedRecheckDays ? `Recheck in ${policy.suggestedRecheckDays} days.` : 'Recheck after more data lands.');
    action = `Too early to judge. ${recheckText}`;
  } else if (policy.shouldPreferDirectionalLanguage && /^(pause|reduce|increase)/i.test(action)) {
    action = insight.type === 'scaling_opportunity'
      ? 'Keep this running; only test a small increase if the next read confirms it.'
      : 'Review this first before making a hard budget change.';
  }

  if (insight.type === 'scaling_opportunity' && (policy.strengthCap === 'action' || policy.strengthCap === 'urgent_action')) {
    action = action.replace(/20%/g, `${insightsConfig.decisionContext.scaling.minSuggestedIncreasePct}-${insightsConfig.decisionContext.scaling.maxSuggestedIncreasePct}%`);
  }

  if (decisionContext.deliveryStatus === 'paused' || decisionContext.deliveryStatus === 'removed') {
    const statusLabel = decisionContext.deliveryStatus === 'paused' ? 'paused' : 'removed';
    why = appendContextSentence(why, `This campaign is already ${statusLabel}, so this is not a turn-off recommendation.`);
    action = decisionContext.deliveryStatus === 'paused'
      ? 'Already paused; monitor residual delivery and attribution instead of turning it off again.'
      : 'Already removed; monitor residual attribution instead of turning it off again.';
  }

  if (insight.type === 'stable_performance') {
    if (decisionContext.primaryGoal === 'audience_growth') {
      whatHappened = 'Audience growth stayed close to its recent baseline.';
      why = 'Audience efficiency looks directionally stable, with no clear breakout or problem yet.';
    } else if (decisionContext.primaryGoal === 'profit' || decisionContext.primaryGoal === 'purchases') {
      whatHappened = 'Acquisition performance stayed close to its recent baseline.';
      why = 'There is enough recent signal to call acquisition steady, but no clear breakout or problem stood out.';
    } else if (decisionContext.funnelType === 'messy') {
      whatHappened = 'Performance is directionally stable, but attribution is still limited.';
      why = 'The available signals stayed close to baseline, so avoid over-reading one metric.';
    }
  }

  return { whatHappened, why, action };
}

function metricCurrent(insight: DailyInsight, metric: keyof NonNullable<DailyInsight['metrics']>): number | null {
  return insight.metrics?.[metric]?.current ?? null;
}

function metricBaseline(insight: DailyInsight, metric: keyof NonNullable<DailyInsight['metrics']>): number | null {
  return insight.metrics?.[metric]?.baseline ?? null;
}

function buildMeasuredBudgetTestWhy(
  interpretation: ResolvedAccountInterpretation,
  metrics: { revenue: number | null; roas: number | null },
) {
  if (supportsBreakEvenFraming(interpretation, metrics)) {
    return 'This is strong enough for a measured budget test, but it still needs stronger confirmation before it reads like a classic direct-response win.';
  }

  return interpretation.delayedMonetization || interpretation.engagementSignalsCountAsSuccess
    ? 'This is strong enough for a measured budget test, but results are still indirect relative to business outcomes.'
    : 'This is strong enough for a measured budget test, but efficiency is still unproven.';
}

function resolveInsightCurrency(scopeRows: DailyMetricRow[]): string | null {
  const currencies = Array.from(new Set(scopeRows.map((row) => row.currency).filter((currency): currency is string => Boolean(currency))));
  return currencies.length === 1 ? currencies[0] : null;
}

function contributorMetricOrder(type: DailyInsight['type'], interpretation: ResolvedAccountInterpretation): InsightContributorMetric[] {
  if (interpretation.audienceBuildingMode || interpretation.engagementSignalsCountAsSuccess) {
    return ['instagramProfileVisits', 'instagramFollows', 'clicks', 'spend', 'conversions'];
  }

  switch (type) {
    case 'early_learning':
    case 'traffic_without_results':
    case 'funnel_mismatch':
    case 'wasted_spend':
      return ['clicks', 'spend'];
    case 'performance_drop':
    case 'scaling_opportunity':
    case 'positive_spike':
      return ['conversions', 'spend'];
    case 'traffic_quality_issue':
      return ['clicks', 'spend'];
    case 'engagement_drop':
      return ['clicks', 'impressions', 'spend'];
    case 'stable_performance':
      return ['spend'];
    default:
      return ['spend', 'clicks'];
  }
}

function resolveAttributionLagDays(platform: AdPlatformSlug | null): number {
  if (!platform) {
    return 0;
  }

  return insightsConfig.attributionLag.daysByPlatform[platform as keyof typeof insightsConfig.attributionLag.daysByPlatform] || 0;
}

function resolveContributorMetric(
  type: DailyInsight['type'],
  totals: Record<InsightContributorMetric, number>,
  interpretation: ResolvedAccountInterpretation,
): InsightContributorMetric {
  const preferredMetric = contributorMetricOrder(type, interpretation).find((metric) => totals[metric] > 0);
  return preferredMetric || 'spend';
}

function contributorMetricNoun(metric: InsightContributorMetric, interpretation: ResolvedAccountInterpretation): string {
  switch (metric) {
    case 'spend':
      return 'spend';
    case 'impressions':
      return 'impressions';
    case 'clicks':
      return 'clicks';
    case 'instagramProfileVisits':
      return 'profile visits';
    case 'instagramFollows':
      return 'audience results';
    case 'conversions':
      return interpretation.primaryKpi === 'purchase' || interpretation.primaryKpi === 'lead' || interpretation.primaryKpi === 'signup'
        ? interpretation.primaryResultPlural
        : interpretation.audienceBuildingMode || interpretation.engagementSignalsCountAsSuccess
          ? 'audience results'
          : 'reported results';
    default:
      return 'reported results';
  }
}

function contributorValueLabel(metric: InsightContributorMetric, value: number, currency: string | null, interpretation: ResolvedAccountInterpretation): string {
  switch (metric) {
    case 'spend':
      return formatMoney(value, currency);
    case 'impressions':
      return `${formatCount(value)} impressions`;
    case 'clicks':
      return `${formatCount(value)} clicks`;
    case 'instagramProfileVisits':
      return `${formatCount(value)} profile visits`;
    case 'conversions':
      return `${formatCount(value)} ${contributorMetricNoun(metric, interpretation)}`;
    case 'instagramFollows':
      return `${formatCount(value)} follows`;
    default:
      return formatCount(value);
  }
}

function contributorSentence(contributor: InsightContributor, currency: string | null, interpretation: ResolvedAccountInterpretation): string {
  const share = contributor.share !== null ? `, ${Math.round(contributor.share * 100)}%` : '';
  return `Most ${contributorMetricNoun(contributor.metric, interpretation)} came from ${contributor.entityName} (${contributorValueLabel(contributor.metric, contributor.value, currency, interpretation)}${share}).`;
}

function ongoingWhy(range: DateRange, ongoingMatches: number): string | null {
  if (ongoingMatches <= 0) {
    return null;
  }

  if (dayCount(range) === 1) {
    return ongoingMatches === 1
      ? 'Ongoing since yesterday.'
      : `Ongoing for ${ongoingMatches + 1} days.`;
  }

  return 'Ongoing across recent checks.';
}

function applyOngoingHeadline(
  insight: DailyInsight,
  headline: string,
  ongoingMatches: number,
  attributionLagPlausible: boolean,
): string {
  if (ongoingMatches <= 0) {
    return headline;
  }

  if ((insight.type === 'wasted_spend' || insight.type === 'traffic_without_results') && !attributionLagPlausible) {
    return headline
      .replace(/^You spent /, 'You are still spending ')
      .replace(' and got ', ' and getting ');
  }

  return `This issue is ongoing. ${headline}`;
}

function appendContributorHeadline(
  headline: string,
  includeContributor: boolean,
  contributor: InsightContributor | null,
  currency: string | null,
  interpretation: ResolvedAccountInterpretation,
): string {
  if (!includeContributor || !contributor) {
    return headline;
  }

  return `${headline} ${contributorSentence(contributor, currency, interpretation)}`;
}

function buildPauseAction(insight: DailyInsight, contributor: InsightContributor | null): string {
  if (insight.entityLevel !== 'account') {
    return `Pause ${insight.entityName}.`;
  }

  if (contributor) {
    return `Pause ${contributor.entityName}.`;
  }

  return 'Reduce spend by 30%.';
}

function hasWeakPostClickSignal(insight: DailyInsight): boolean {
  const conversions = metricCurrent(insight, 'conversions');
  const baselineConversions = metricBaseline(insight, 'conversions');
  const conversionRate = metricCurrent(insight, 'conversionRate');
  const baselineConversionRate = metricBaseline(insight, 'conversionRate');

  if (conversions !== null && conversions <= 1) {
    return true;
  }

  if (
    conversions !== null
    && baselineConversions !== null
    && baselineConversions >= 2
    && conversions <= Math.max(1, baselineConversions * 0.6)
  ) {
    return true;
  }

  return (
    conversionRate !== null
    && baselineConversionRate !== null
    && baselineConversionRate > 0
    && conversionRate <= baselineConversionRate * 0.75
  );
}

function buildEvidenceAwareAction(
  insight: DailyInsight,
  contributor: InsightContributor | null,
  options: {
    attributionLagPlausible: boolean;
    ongoingMatches?: number;
    interpretation: ResolvedAccountInterpretation;
  },
): string {
  const decisionReadiness = insight.decisionReadiness || 'directional';
  const evidenceStrength = insight.evidenceStrength || 'moderate';
  const isOngoing = (options.ongoingMatches || 0) > 0;

  switch (insight.type) {
    case 'early_learning':
      return 'Let this run a bit longer and recheck in 1 to 2 days.';
    case 'funnel_mismatch':
      return options.attributionLagPlausible
        ? 'Wait for more attributed conversions, then review the landing page and tracking.'
        : 'Review the landing page, conversion flow, and tracking before changing budgets.';
    case 'traffic_without_results':
      if (options.interpretation.delayedMonetization) {
        return options.attributionLagPlausible || decisionReadiness === 'too_early'
          ? 'Keep judging this on primary KPI efficiency first and recheck after more data lands.'
          : 'Review audience quality, creative, and primary KPI efficiency before cutting spend.';
      }

      if (isOngoing) {
        return decisionReadiness === 'actionable'
          ? 'Reduce budget and investigate the funnel now.'
          : 'This has repeated. Review the funnel and reduce budget if it keeps slipping.';
      }

      if (options.attributionLagPlausible || decisionReadiness === 'too_early') {
        return 'Wait for a bit more data and inspect the funnel before pausing.';
      }

      return decisionReadiness === 'actionable'
        ? 'Review the landing page and funnel first. Reduce budget if this keeps missing results.'
        : 'Inspect the landing page, funnel, and traffic quality before pausing.';
    case 'wasted_spend':
      if (options.attributionLagPlausible || decisionReadiness !== 'actionable' || evidenceStrength !== 'strong') {
        return 'Recheck after more data lands before making a hard stop.';
      }

      return buildPauseAction(insight, contributor);
    case 'traffic_quality_issue':
      if (options.attributionLagPlausible || decisionReadiness === 'too_early') {
        return 'Wait for a bit more data, then review targeting and tracking.';
      }

      return isOngoing && decisionReadiness === 'actionable'
        ? 'Narrow the audience and validate tracking now.'
        : 'Review targeting, landing intent, and tracking before tightening.';
    case 'performance_drop':
      if (isOngoing && !options.attributionLagPlausible && decisionReadiness !== 'too_early') {
        return 'Reduce budget and investigate what changed.';
      }

      return options.attributionLagPlausible || decisionReadiness === 'too_early'
        ? 'Wait for more data before changing budgets.'
        : buildReduceBudgetAction(insight, contributor);
    case 'cost_increase':
      if (options.attributionLagPlausible || decisionReadiness === 'too_early') {
        return 'Watch this a bit longer before cutting budgets.';
      }

      return isOngoing && decisionReadiness === 'actionable'
        ? 'Reduce bids or budget and move spend to cheaper traffic.'
        : 'Review bids and placements before reducing spend.';
    case 'engagement_drop':
      if (decisionReadiness === 'too_early') {
        return 'Give this another day, then refresh the creative if CTR stays weak.';
      }

      return isOngoing
        ? 'Refresh the creative and trim spend on the weakest ads.'
        : 'Review and refresh the creative before cutting budget.';
    default:
      return insight.action;
  }
}

function buildReduceBudgetAction(insight: DailyInsight, contributor: InsightContributor | null): string {
  if (insight.entityLevel !== 'account') {
    return `Reduce ${insight.entityName} budget by 30%.`;
  }

  if (contributor) {
    return `Reduce ${contributor.entityName} budget by 30%.`;
  }

  return 'Reduce spend by 20%.';
}

function buildIncreaseBudgetAction(insight: DailyInsight, contributor: InsightContributor | null, percentage: number): string {
  const useMeasuredBudgetLanguage = isMeasuredScaleCandidateLabel(insight.statusLabel);

  if (insight.decisionReadiness !== 'actionable') {
    return useMeasuredBudgetLanguage
      ? 'Test a small budget increase only if this stays strong for another day.'
      : 'Increase budget slowly only if this stays strong for another day.';
  }

  if (insight.entityLevel !== 'account') {
    return useMeasuredBudgetLanguage
      ? `Test a ${percentage}% budget increase on ${insight.entityName}.`
      : `Increase ${insight.entityName} budget by ${percentage}%.`;
  }

  if (contributor) {
    return useMeasuredBudgetLanguage
      ? `Test a ${percentage}% budget increase on ${contributor.entityName}.`
      : `Increase ${contributor.entityName} budget by ${percentage}%.`;
  }

  return useMeasuredBudgetLanguage
    ? `Test a ${percentage}% budget increase.`
    : `Increase spend by ${percentage}%.`;
}

export function resolveInsightEntityLabel(
  platform: AdPlatformSlug | null,
  entityLevel: InsightEntityLevel,
): string {
  if (entityLevel === 'account') {
    return 'account';
  }

  if (entityLevel === 'campaign') {
    return 'campaign';
  }

  if (platform === 'google') {
    return 'ad group';
  }

  if (platform === 'linkedin') {
    return 'creative';
  }

  return 'ad set';
}

function lagSensitiveRowShare(scopeRows: DailyMetricRow[], lagDays: number, referenceDate: string): number {
  const weightedRows = scopeRows
    .map((row) => {
      const weight = row.clicks > 0
        ? row.clicks
        : row.spend > 0
          ? row.spend
          : row.impressions > 0
            ? row.impressions
            : 0;

      return {
        ageInDays: dayDifference(row.date, referenceDate),
        weight,
      };
    })
    .filter((entry) => entry.weight > 0);

  if (weightedRows.length === 0) {
    return 0;
  }

  const recentWeight = weightedRows
    .filter((entry) => entry.ageInDays >= 0 && entry.ageInDays < lagDays)
    .reduce((total, entry) => total + entry.weight, 0);
  const totalWeight = weightedRows.reduce((total, entry) => total + entry.weight, 0);

  return totalWeight > 0 ? recentWeight / totalWeight : 0;
}

export function isAttributionLagPlausible(
  insight: DailyInsight,
  rows: DailyMetricRow[],
  currentRange: DateRange,
  referenceDate: string,
): boolean {
  const lagSensitiveInsightTypes = new Set<DailyInsight['type']>([
    'wasted_spend',
    'traffic_without_results',
    'funnel_mismatch',
    'performance_drop',
    'traffic_quality_issue',
  ]);

  if (!lagSensitiveInsightTypes.has(insight.type) || !hasWeakPostClickSignal(insight)) {
    return false;
  }

  const scopeRows = selectScopeRows(rows, currentRange, insight);
  if (scopeRows.length === 0) {
    return false;
  }

  const platforms = new Set(scopeRows.map((row) => row.platform));
  const lagDays = Math.max(
    ...Array.from(platforms.values()).map((platform) => resolveAttributionLagDays(platform)),
    resolveAttributionLagDays(insight.platform),
  );
  const recentActivityShare = lagSensitiveRowShare(scopeRows, lagDays, referenceDate);

  if (lagDays <= 0 || recentActivityShare <= 0) {
    return false;
  }

  if (dayCount(currentRange) <= lagDays) {
    return true;
  }

  if (insight.decisionReadiness === 'actionable' && insight.evidenceStrength === 'strong') {
    return recentActivityShare >= 0.35;
  }

  return recentActivityShare >= 0.2;
}

export function extractInsightContributor(
  insight: DailyInsight,
  rows: DailyMetricRow[],
  currentRange: DateRange,
  interpretation: ResolvedAccountInterpretation = resolveAccountInterpretation(),
): InsightContributor | null {
  const scopeRows = selectScopeRows(rows, currentRange, insight);

  if (scopeRows.length === 0 || insight.entityLevel === 'adset') {
    return null;
  }

  const groups = new Map<string, InsightContributor & Record<InsightContributorMetric, number>>();

  scopeRows.forEach((row) => {
    let contributorId: string | null = null;
    let contributorName: string | null = null;
    let contributorLevel: InsightEntityLevel | null = null;

    if (insight.entityLevel === 'account') {
      contributorId = `${row.platform}:${row.accountId}:${row.campaignId}`;
      contributorName = insight.accountId === null ? `${row.accountName} · ${row.campaignName}` : row.campaignName;
      contributorLevel = 'campaign';
    } else if (insight.entityLevel === 'campaign') {
      const lowerLevelScope = resolveLowerLevel(row);
      const lowerLevelId = lowerLevelScope.id;
      const lowerLevelName = lowerLevelScope.name;

      contributorId = lowerLevelId;
      contributorName = lowerLevelName;
      contributorLevel = lowerLevelId && lowerLevelName ? 'adset' : null;
    }

    if (!contributorId || !contributorName || !contributorLevel) {
      return;
    }

    const contributorKey = `${row.platform}:${row.accountId}:${row.campaignId}:${contributorId}`;
    const existing = groups.get(contributorKey);

    if (existing) {
      existing.spend += row.spend;
      existing.impressions += row.impressions;
      existing.clicks += row.clicks;
      existing.conversions += row.conversions || 0;
      existing.instagramFollows += row.instagramFollows || 0;
      existing.instagramProfileVisits += row.instagramProfileVisits || 0;
      return;
    }

    groups.set(contributorKey, {
      entityLevel: contributorLevel,
      entityLabel: resolveInsightEntityLabel(row.platform, contributorLevel),
      entityId: contributorId,
      entityName: contributorName,
      metric: 'spend',
      value: 0,
      share: null,
      spend: row.spend,
      impressions: row.impressions,
      clicks: row.clicks,
      conversions: row.conversions || 0,
      instagramFollows: row.instagramFollows || 0,
      instagramProfileVisits: row.instagramProfileVisits || 0,
    });
  });

  if (groups.size === 0) {
    return null;
  }

  const totals = Array.from(groups.values()).reduce<Record<InsightContributorMetric, number>>((result, group) => {
    result.spend += group.spend;
    result.impressions += group.impressions;
    result.clicks += group.clicks;
    result.conversions += group.conversions;
    result.instagramFollows += group.instagramFollows;
    result.instagramProfileVisits += group.instagramProfileVisits;
    return result;
  }, {
    spend: 0,
    impressions: 0,
    clicks: 0,
    conversions: 0,
    instagramFollows: 0,
    instagramProfileVisits: 0,
  });
  const selectedMetric = resolveContributorMetric(insight.type, totals, interpretation);
  const ranked = Array.from(groups.values())
    .map((group) => ({
      ...group,
      metric: selectedMetric,
      value: group[selectedMetric],
    }))
    .sort((left, right) => right.value - left.value || right.spend - left.spend || left.entityName.localeCompare(right.entityName));
  const topContributor = ranked[0];

  if (!topContributor || topContributor.value <= 0) {
    return null;
  }

  const totalValue = totals[selectedMetric];

  return {
    entityLevel: topContributor.entityLevel,
    entityLabel: topContributor.entityLabel,
    entityId: topContributor.entityId,
    entityName: topContributor.entityName,
    metric: selectedMetric,
    value: round(topContributor.value),
    share: totalValue > 0 ? round(topContributor.value / totalValue, 2) : null,
  };
}

export function decorateInsight(
  insight: DailyInsight,
  input: {
    rows: DailyMetricRow[];
    currentRange: DateRange;
    referenceDate: string;
    ongoingMatches: number;
    attributionLagPlausible: boolean;
    interpretation?: ResolvedAccountInterpretation;
  },
): DailyInsight {
  const scopeRows = selectScopeRows(input.rows, input.currentRange, insight);
  const currency = resolveInsightCurrency(scopeRows);
  const interpretation = input.interpretation || resolveAccountInterpretation();
  const contributor = extractInsightContributor(insight, input.rows, input.currentRange, interpretation);
  const rangeLabel = formatRangeLabel(input.currentRange);
  const persistenceWhy = ongoingWhy(input.currentRange, input.ongoingMatches);
  const includeContributor = insight.severity === 'critical' || insight.severity === 'high';
  const spend = metricCurrent(insight, 'spend');
  const impressions = metricCurrent(insight, 'impressions');
  const clicks = metricCurrent(insight, 'clicks');
  const conversions = metricCurrent(insight, 'conversions');
  const revenue = metricCurrent(insight, 'revenue');
  const ctr = metricCurrent(insight, 'ctr');
  const cpc = metricCurrent(insight, 'cpc');
  const cpm = metricCurrent(insight, 'cpm');
  const cpa = metricCurrent(insight, 'cpa');
  const roas = metricCurrent(insight, 'roas');
  const conversionRate = metricCurrent(insight, 'conversionRate');
  const baselineConversions = metricBaseline(insight, 'conversions');
  const baselineRevenue = metricBaseline(insight, 'revenue');
  const baselineCtr = metricBaseline(insight, 'ctr');
  const baselineCpc = metricBaseline(insight, 'cpc');
  const baselineCpm = metricBaseline(insight, 'cpm');
  const baselineCpa = metricBaseline(insight, 'cpa');
  const baselineRoas = metricBaseline(insight, 'roas');
  const baselineConversionRate = metricBaseline(insight, 'conversionRate');
  const primaryResultsLabel = formatInsightPrimaryResults(insight, interpretation, conversions);
  let whatHappened = insight.whatHappened;
  let why = insight.why;
  let action = insight.action;

  switch (insight.type) {
    case 'wasted_spend': {
      const spendLabel = formatMoney(spend, currency);
      const regularClicksDetail = clicks && clicks > 0 ? ` for ${formatCount(clicks)} clicks` : '';
      const lagClicksDetail = clicks && clicks > 0 ? ` and ${formatCount(clicks)} clicks` : '';
      whatHappened = input.attributionLagPlausible
        ? `${formatNoPrimaryResults(interpretation).charAt(0).toUpperCase()}${formatNoPrimaryResults(interpretation).slice(1)} have been recorded yet after ${spendLabel} of spend${lagClicksDetail} ${rangeLabel}.`
        : `You spent ${spendLabel}${regularClicksDetail} and got ${primaryResultsLabel} ${rangeLabel}.`;
      why = input.attributionLagPlausible
        ? 'Recent conversions can land late, so this may still update.'
        : insight.signalReason?.trim()
          ? insight.signalReason.trim()
        : clicks && clicks > 0
          ? 'People clicked, but none turned into results.'
          : 'Spend is not turning into results.';
      action = buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      break;
    }
    case 'early_learning': {
      whatHappened = `You spent ${formatMoney(spend, currency)} for ${formatCount(clicks)} clicks and ${primaryResultsLabel} ${rangeLabel}.`;
      if (insight.signalBucket === 'low_volume' || insight.statusLabel === 'Low volume') {
        why = input.attributionLagPlausible
          ? 'Results may still land late, and volume is still too low for a firm read.'
          : 'This campaign is active, but volume is still too low to call performance stable or weak yet.';
        action = 'Let this run longer and wait for more traffic before changing it.';
      } else if (insight.signalBucket === 'too_new' || insight.statusLabel === 'Too new') {
        why = input.attributionLagPlausible
          ? insight.signalReason?.trim()
            ? `Results may still land late. ${ensureTrailingPeriod(insight.signalReason)}`
            : 'Results may still land late, and this only has one active day so far.'
          : insight.signalReason?.trim()
            ? ensureTrailingPeriod(insight.signalReason)
            : 'Volume may already be meaningful, but this only has one active day so far.';
        action = 'Keep this running until at least one more active day lands before you judge it.';
      } else if (insight.signalBucket === 'limited_trend' || insight.statusLabel === 'Limited trend data' || insight.statusLabel === 'Limited recent signal') {
        why = input.attributionLagPlausible
          ? insight.signalReason?.trim()
            ? `Results may still land late. ${ensureTrailingPeriod(insight.signalReason)}`
            : 'Results may still land late, and there still are not enough active days to trust the recent trend.'
          : insight.signalReason?.trim()
            ? ensureTrailingPeriod(insight.signalReason)
            : 'Enough volume is landing, but there still are not enough active days to trust the recent trend.';
        action = 'Keep this running and review again after another day or two of data.';
      } else if (insight.signalBucket === 'sparse_outcomes' || insight.statusLabel === 'Sparse outcomes') {
        why = input.attributionLagPlausible
          ? 'Clicks look meaningful, but some business outcomes may still land late.'
          : resolveAttributionAwareSparseOutcomeCopy(insight, interpretation);
        action = 'Let this gather a bit more outcome data before you change budgets or creative.';
      } else if (insight.signalBucket === 'mixed_signal' || insight.statusLabel === 'Mixed signal') {
        why = 'Volume is meaningful, but the recent direction is still mixed across traffic and outcomes.';
        action = 'Keep this live and confirm the next day or two before making a bigger change.';
      } else {
        why = input.attributionLagPlausible
          ? 'Results may still land late, and there is not enough evidence for a hard decision yet.'
          : 'This campaign is still gathering data, so it is too early to judge it with confidence.';
        action = buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      }
      break;
    }
    case 'traffic_without_results': {
      whatHappened = `You spent ${formatMoney(spend, currency)} for ${formatCount(clicks)} clicks and ${primaryResultsLabel} ${rangeLabel}.`;
      why = input.attributionLagPlausible
        ? 'There is a weak result signal so far, but late attribution can still change this.'
        : insight.signalReason?.trim()
          ? insight.signalReason.trim()
        : interpretation.delayedMonetization
          ? `Traffic is arriving, but ${interpretation.primaryResultPlural} are still building through a longer journey.`
          : 'Traffic is arriving, but it is not turning into results yet.';
      action = buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      break;
    }
    case 'funnel_mismatch': {
      whatHappened = `People clicked (${formatCount(clicks)} clicks at ${formatRate(ctr)} CTR), but very few turned into ${interpretation.primaryResultPlural} ${rangeLabel}.`;
      why = input.attributionLagPlausible
        ? 'Ad engagement looks healthy enough, but some conversions may still land late.'
        : insight.signalReason?.trim()
          ? `${insight.signalReason.trim()}. The bottleneck likely sits after the click.`
        : 'Traffic is landing, but the gap now looks more like tracking, landing-page alignment, or the conversion flow after the click.';
      action = buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      break;
    }
    case 'performance_drop': {
      if (baselineConversions !== null && conversions !== null) {
        const guardedConversionNarrative = buildGuardedMetricChangeNarrative({
          metric: 'conversions',
          previous: baselineConversions,
          current: conversions,
          context: { roas, conversions },
          capitalizeLabel: true,
        });
        whatHappened = guardedConversionNarrative
          ? `${guardedConversionNarrative} while spend was ${formatMoney(spend, currency)} ${rangeLabel}.`
          : `Conversions fell from ${formatCount(baselineConversions)} to ${formatCount(conversions)} while spend was ${formatMoney(spend, currency)} ${rangeLabel}.`;
      } else if (baselineCpa !== null && cpa !== null) {
        whatHappened = `You spent ${formatMoney(spend, currency)} for ${formatCount(conversions)} conversions. CPA rose from ${formatMoney(baselineCpa, currency)} to ${formatMoney(cpa, currency)} ${rangeLabel}.`;
      } else if (baselineRoas !== null && roas !== null) {
        const guardedRoasNarrative = buildGuardedMetricChangeNarrative({
          metric: 'roas',
          previous: baselineRoas,
          current: roas,
          context: { roas, conversions },
          capitalizeLabel: true,
        });
        whatHappened = guardedRoasNarrative
          ? `You spent ${formatMoney(spend, currency)} and ${guardedRoasNarrative} ${rangeLabel}.`
          : `You spent ${formatMoney(spend, currency)} and ROAS fell from ${formatRatio(baselineRoas)} to ${formatRatio(roas)} ${rangeLabel}.`;
      } else if (baselineRevenue !== null && revenue !== null) {
        whatHappened = `Revenue fell from ${formatMoney(baselineRevenue, currency)} to ${formatMoney(revenue, currency)} ${rangeLabel}.`;
      }
      why = 'Results are below your recent average.';
      action = buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      break;
    }
    case 'scaling_opportunity': {
      if (baselineCpa !== null && cpa !== null) {
        whatHappened = `You spent ${formatMoney(spend, currency)} for ${formatCount(conversions)} conversions. CPA fell from ${formatMoney(baselineCpa, currency)} to ${formatMoney(cpa, currency)} ${rangeLabel}.`;
      } else if (baselineRoas !== null && roas !== null) {
        const guardedRoasNarrative = buildGuardedMetricChangeNarrative({
          metric: 'roas',
          previous: baselineRoas,
          current: roas,
          context: { roas, conversions },
          capitalizeLabel: true,
        });
        whatHappened = guardedRoasNarrative
          ? `You spent ${formatMoney(spend, currency)} and ${guardedRoasNarrative} ${rangeLabel}.`
          : `You spent ${formatMoney(spend, currency)} and ROAS rose from ${formatRatio(baselineRoas)} to ${formatRatio(roas)} ${rangeLabel}.`;
      } else if (baselineConversions !== null && conversions !== null) {
        const guardedConversionNarrative = buildGuardedMetricChangeNarrative({
          metric: 'conversions',
          previous: baselineConversions,
          current: conversions,
          context: { roas, conversions },
          capitalizeLabel: true,
        });
        whatHappened = guardedConversionNarrative
          ? `${guardedConversionNarrative} on ${formatMoney(spend, currency)} spend ${rangeLabel}.`
          : `Conversions rose from ${formatCount(baselineConversions)} to ${formatCount(conversions)} on ${formatMoney(spend, currency)} spend ${rangeLabel}.`;
      }
      why = insight.decisionReadiness === 'actionable'
        ? isMeasuredScaleCandidateLabel(insight.statusLabel)
          ? buildMeasuredBudgetTestWhy(interpretation, { revenue, roas })
          : 'This looks scale-ready for the next budget test.'
        : 'Results look better than the rest of the account, but the sample is still early.';
      action = buildIncreaseBudgetAction(insight, contributor, 20);
      break;
    }
    case 'cost_increase': {
      if (baselineCpc !== null && cpc !== null) {
        whatHappened = `You spent ${formatMoney(spend, currency)} for ${formatCount(clicks)} clicks and ${formatCount(conversions)} conversions. CPC rose from ${formatMoney(baselineCpc, currency)} to ${formatMoney(cpc, currency)} ${rangeLabel}.`;
      } else if (baselineCpm !== null && cpm !== null) {
        whatHappened = `You spent ${formatMoney(spend, currency)} and CPM rose from ${formatMoney(baselineCpm, currency)} to ${formatMoney(cpm, currency)} ${rangeLabel}.`;
      }
      why = 'Costs rose without better results.';
      action = buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      break;
    }
    case 'engagement_drop': {
      whatHappened = `CTR fell from ${formatRate(baselineCtr)} to ${formatRate(ctr)} on ${formatCount(impressions)} impressions ${rangeLabel}.`;
      why = insight.copyContext?.creativeFatigueAfterDays
        ? `Creative likely fatigued after ${insight.copyContext.creativeFatigueAfterDays} days.${baselineCpc !== null && cpc !== null && cpc > baselineCpc ? ' Click costs also rose as response softened.' : ''}`
        : baselineCpc !== null && cpc !== null && cpc > baselineCpc
          ? 'People are responding less while clicks are getting more expensive.'
          : 'People are responding less to the creative.';
      action = insight.copyContext?.creativeFatigueAfterDays
        ? 'Refresh creative before scaling harder.'
        : buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      break;
    }
    case 'traffic_quality_issue': {
      whatHappened = `You spent ${formatMoney(spend, currency)} for ${formatCount(clicks)} clicks and ${formatCount(conversions)} conversions. Conversion rate fell from ${formatRate(baselineConversionRate)} to ${formatRate(conversionRate)} ${rangeLabel}.`;
      why = input.attributionLagPlausible
        ? 'Traffic held up, but this is still inside a lag-sensitive window.'
        : 'Traffic held up, but fewer clicks turned into results.';
      action = buildEvidenceAwareAction(insight, contributor, { ...input, interpretation });
      break;
    }
    case 'positive_spike': {
      if (baselineCpa !== null && cpa !== null) {
        whatHappened = `You spent ${formatMoney(spend, currency)} for ${formatCount(conversions)} conversions. CPA improved from ${formatMoney(baselineCpa, currency)} to ${formatMoney(cpa, currency)} ${rangeLabel}.`;
      } else if (baselineRoas !== null && roas !== null) {
        const guardedRoasNarrative = buildGuardedMetricChangeNarrative({
          metric: 'roas',
          previous: baselineRoas,
          current: roas,
          context: { roas, conversions },
          capitalizeLabel: true,
        });
        whatHappened = guardedRoasNarrative
          ? `You spent ${formatMoney(spend, currency)} and ${guardedRoasNarrative} ${rangeLabel}.`
          : `You spent ${formatMoney(spend, currency)} and ROAS rose from ${formatRatio(baselineRoas)} to ${formatRatio(roas)} ${rangeLabel}.`;
      } else if (baselineConversions !== null && conversions !== null) {
        const guardedConversionNarrative = buildGuardedMetricChangeNarrative({
          metric: 'conversions',
          previous: baselineConversions,
          current: conversions,
          context: { roas, conversions },
          capitalizeLabel: true,
        });
        whatHappened = guardedConversionNarrative
          ? `${guardedConversionNarrative} ${rangeLabel}.`
          : `Conversions rose from ${formatCount(baselineConversions)} to ${formatCount(conversions)} ${rangeLabel}.`;
      }
      why = interpretation.engagementSignalsCountAsSuccess && interpretation.usesCustomPrimaryResultLabels
        ? `This is an encouraging early ${interpretation.primaryResultSingular} signal, but it still needs a bit more data.`
        : 'This is an encouraging early signal, but it still needs a bit more data.';
      action = 'Keep this running and recheck tomorrow before you scale it.';
      break;
    }
    case 'data_tracking_issue': {
      if ((spend || 0) > 0 && (impressions || 0) === 0 && (clicks || 0) === 0) {
        whatHappened = `Spend was ${formatMoney(spend, currency)} but impressions and clicks were 0 ${rangeLabel}.`;
      } else if (conversions !== null) {
        whatHappened = `You spent ${formatMoney(spend, currency)} and recorded ${formatCount(conversions)} conversions from ${formatCount(clicks)} clicks ${rangeLabel}.`;
      } else {
        whatHappened = insight.whatHappened || `Recorded conversion data looks inconsistent with ${formatCount(clicks)} clicks ${rangeLabel}.`;
      }
      why = 'This usually means tracking or reporting is wrong.';
      action = 'Fix conversion tracking before spending more.';
      break;
    }
    case 'stable_performance': {
      whatHappened = 'Performance stayed close to its recent baseline.';
      why = 'There is enough recent signal to call this steady, but no clear breakout or problem stood out.';
      action = 'Keep this running and review again after the next full range.';
      break;
    }
    default:
      break;
  }

  ({ whatHappened, why, action } = adaptInsightCopyForContext(insight, { whatHappened, why, action }, input.ongoingMatches));

  whatHappened = applyOngoingHeadline(insight, whatHappened, input.ongoingMatches, input.attributionLagPlausible);

  if (persistenceWhy) {
    why = `${why} ${persistenceWhy}`;
  }

  whatHappened = appendContributorHeadline(whatHappened, includeContributor, contributor, currency, interpretation);

  return {
    ...insight,
    entityLabel: insight.entityLabel || resolveInsightEntityLabel(insight.platform, insight.entityLevel),
    currency,
    contributor: contributor || undefined,
    isOngoing: input.ongoingMatches > 0 || undefined,
    whatHappened,
    why,
    action,
  };
}
