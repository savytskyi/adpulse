import type { DailyInsight, InsightPriorityGroup } from './types';

type PriorityGroupInput = Pick<DailyInsight, 'type'> & Partial<Pick<
  DailyInsight,
  | 'actionability'
  | 'context'
  | 'isProvisional'
  | 'priority'
  | 'priorityGroup'
>>;

export function getInsightStatusLabel(type: DailyInsight['type']): string {
  switch (type) {
    case 'wasted_spend':
      return 'Wasting spend';
    case 'traffic_without_results':
      return 'Spending without results';
    case 'funnel_mismatch':
      return 'Check tracking';
    case 'data_tracking_issue':
      return 'Check tracking';
    case 'scaling_opportunity':
      return 'Scale-ready';
    case 'positive_spike':
      return 'Early positive signal';
    case 'early_learning':
      return 'Still learning';
    case 'performance_drop':
      return 'Performance slipped';
    case 'cost_increase':
      return 'Costs are rising';
    case 'engagement_drop':
      return 'Creative fatigue';
    case 'traffic_quality_issue':
      return 'Traffic quality issue';
    case 'change_worsened':
      return 'Monitor after recent change';
    case 'change_improved':
      return 'Monitor after recent change';
    case 'stable_performance':
      return 'Stable';
    default:
      return 'Insight';
  }
}

export function getInsightPriorityGroup(
  type: DailyInsight['type'],
  options: Pick<DailyInsight, 'actionability' | 'isProvisional'> = {},
): InsightPriorityGroup {
  if (type === 'early_learning' || options.isProvisional) {
    return 'learning';
  }

  switch (type) {
    case 'scaling_opportunity':
      return 'opportunity';
    case 'change_worsened':
      return 'fix_now';
    case 'positive_spike':
    case 'change_improved':
    case 'stable_performance':
      return 'watch';
    default:
      return 'fix_now';
  }
}

export function isInsightAlreadyStopped(insight: Pick<PriorityGroupInput, 'context'>): boolean {
  return insight.context?.deliveryStatus === 'paused' || insight.context?.deliveryStatus === 'removed';
}

export function getEffectiveInsightPriorityGroup(insight: PriorityGroupInput): InsightPriorityGroup {
  const group = insight.priority?.tier || insight.priorityGroup || getInsightPriorityGroup(insight.type, insight);

  return group === 'fix_now' && isInsightAlreadyStopped(insight) ? 'watch' : group;
}

export function insightPriorityRank(group: InsightPriorityGroup): number {
  switch (group) {
    case 'fix_now':
      return 4;
    case 'opportunity':
      return 3;
    case 'watch':
      return 2;
    case 'learning':
      return 1;
    default:
      return 0;
  }
}
