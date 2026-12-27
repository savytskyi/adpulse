import { insightsConfig } from '../config';
import { buildInsight, computeConfidence, metricCurrent, scoreInsight } from '../ruleUtils';
import type { CampaignDecisionContext } from '../context';
import type { ResolvedAccountInterpretation } from '../../adMetrics/accountInterpretation';
import type { InsightRule } from '../types';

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

export const evaluateDataTrackingIssue: InsightRule = (entity, context) => {
  const spend = metricCurrent(entity, 'spend') || 0;
  const impressions = metricCurrent(entity, 'impressions') || 0;
  const clicks = metricCurrent(entity, 'clicks') || 0;
  const conversions = metricCurrent(entity, 'conversions');
  const decisionContext = context.decisionContexts?.get(entity.key);
  const baselineSpend = entity.selectedBaseline?.window.metrics.spend || 0;
  const baselineImpressions = entity.selectedBaseline?.window.metrics.impressions || 0;
  const baselineClicks = entity.selectedBaseline?.window.metrics.clicks || 0;
  const confidence = computeConfidence(entity, ['spend', 'impressions', 'clicks'], { baselineOptional: true });

  if (spend >= insightsConfig.thresholds.dataTracking.minSpend && impressions === 0 && clicks === 0) {
    return buildInsight(entity, context, {
      type: 'data_tracking_issue',
      whatHappened: `Spend was recorded, but impressions and clicks were 0.` ,
      why: `That usually points to a data or tracking problem, not real ad behavior.` ,
      action: 'Fix conversion tracking before spending more.',
      confidence,
      score: scoreInsight(entity, {
        primaryDelta: 100,
        threshold: 30,
        confidence,
        priority: 36,
      }),
      metrics: ['spend', 'impressions', 'clicks'],
      forceCritical: true,
    });
  }

  if (
    clicks > 0
    && conversions !== null
    && conversions > clicks * insightsConfig.thresholds.dataTracking.maxConversionsToClicksRatio
    && usesClickBoundConversionAttribution(decisionContext, context.interpretation)
  ) {
    return buildInsight(entity, context, {
      type: 'data_tracking_issue',
      whatHappened: `Conversions are much higher than clicks.` ,
      why: `That usually points to a data or tracking problem, not real ad behavior.` ,
      action: 'Fix conversion tracking before spending more.',
      confidence,
      score: scoreInsight(entity, {
        primaryDelta: 100,
        threshold: 30,
        confidence,
        priority: 34,
      }),
      metrics: ['spend', 'clicks', 'conversions'],
      forceCritical: true,
    });
  }

  if (
    entity.entityLevel === 'account'
    && entity.accountId !== null
    && !context.activeCurrentAccountIds.has(entity.accountId)
    && spend === 0
    && impressions === 0
    && clicks === 0
    && (baselineSpend >= insightsConfig.thresholds.dataTracking.minSpend || baselineImpressions > 0 || baselineClicks > 0)
    && context.activeCurrentAccountIds.size > 0
  ) {
    return buildInsight(entity, context, {
      type: 'data_tracking_issue',
      whatHappened: `This account stopped reporting data.` ,
      why: `Other accounts still have activity, so this looks like a sync or tracking issue.` ,
      action: 'Fix conversion tracking before spending more.',
      confidence,
      score: scoreInsight(entity, {
        primaryDelta: 100,
        threshold: 30,
        confidence,
        priority: 35,
      }),
      metrics: ['spend', 'impressions', 'clicks'],
      forceCritical: true,
    });
  }

  return null;
};
