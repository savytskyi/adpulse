import { resolvePositivePerformanceStrength } from './performanceStrength';
import type { DailyInsight } from './types';

function createInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'positive_spike',
    severity: 'medium',
    score: 72,
    confidence: 0.72,
    evidenceStrength: 'moderate',
    decisionReadiness: 'directional',
    actionability: 'review',
    priorityGroup: 'watch',
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Campaign 1',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'Performance improved.',
    why: 'This campaign is outperforming the rest of the account.',
    action: 'Keep this running.',
    metrics: {
      spend: { current: 60, baseline: 50, deltaPercentage: 20, comparison: 'previous_window' },
      clicks: { current: 70, baseline: 62, deltaPercentage: 12.9, comparison: 'previous_window' },
      conversions: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
      cpa: { current: 20, baseline: 25, deltaPercentage: -20, comparison: 'previous_window' },
      roas: { current: 1.6, baseline: 1.2, deltaPercentage: 33.3, comparison: 'previous_window' },
    },
    ...overrides,
  };
}

describe('resolvePositivePerformanceStrength', () => {
  it('treats a weak account winner as relative rather than absolute', () => {
    expect(resolvePositivePerformanceStrength(createInsight({
      type: 'stable_performance',
      priorityGroup: 'watch',
      decisionReadiness: 'actionable',
      evidenceStrength: 'strong',
      entityName: 'Less Weak',
      metrics: {
        spend: { current: 60, baseline: 58, deltaPercentage: 3.4, comparison: 'previous_window' },
        clicks: { current: 70, baseline: 68, deltaPercentage: 2.9, comparison: 'previous_window' },
        conversions: { current: 4, baseline: 3, deltaPercentage: 33.3, comparison: 'previous_window' },
        cpa: { current: 15, baseline: 19.33, deltaPercentage: -22.4, comparison: 'previous_window' },
        roas: { current: 0.8, baseline: 0.6, deltaPercentage: 33.3, comparison: 'previous_window' },
      },
    }))).toBe('relative');
  });

  it('treats a strong account winner with enough proof as absolute', () => {
    expect(resolvePositivePerformanceStrength(createInsight({
      type: 'scaling_opportunity',
      priorityGroup: 'opportunity',
      decisionReadiness: 'actionable',
      evidenceStrength: 'strong',
      entityName: 'High Intent Search',
      metrics: {
        spend: { current: 120, baseline: 110, deltaPercentage: 9.1, comparison: 'previous_window' },
        clicks: { current: 250, baseline: 220, deltaPercentage: 13.6, comparison: 'previous_window' },
        conversions: { current: 12, baseline: 8, deltaPercentage: 50, comparison: 'previous_window' },
        cpa: { current: 10, baseline: 13.75, deltaPercentage: -27.3, comparison: 'previous_window' },
        roas: { current: 5, baseline: 3.5, deltaPercentage: 42.9, comparison: 'previous_window' },
      },
    }))).toBe('absolute');
  });

  it('keeps a mixed account without a proven winner in relative territory', () => {
    expect(resolvePositivePerformanceStrength(createInsight({
      type: 'positive_spike',
      priorityGroup: 'watch',
      decisionReadiness: 'directional',
      evidenceStrength: 'moderate',
      entityName: 'Creative Refresh',
      metrics: {
        spend: { current: 65, baseline: 60, deltaPercentage: 8.3, comparison: 'previous_window' },
        clicks: { current: 72, baseline: 66, deltaPercentage: 9.1, comparison: 'previous_window' },
        conversions: { current: 3, baseline: 2, deltaPercentage: 50, comparison: 'previous_window' },
        cpa: { current: 21.67, baseline: 30, deltaPercentage: -27.8, comparison: 'previous_window' },
        roas: { current: 1.7, baseline: 1.2, deltaPercentage: 41.7, comparison: 'previous_window' },
      },
    }))).toBe('relative');
  });

  it('keeps Meta engagement-heavy accounts out of absolute-strength wording when conversions are still light', () => {
    expect(resolvePositivePerformanceStrength(createInsight({
      platform: 'meta',
      entityName: 'Meta Broad',
      metrics: {
        spend: { current: 180, baseline: 150, deltaPercentage: 20, comparison: 'previous_window' },
        clicks: { current: 420, baseline: 360, deltaPercentage: 16.7, comparison: 'previous_window' },
        conversions: { current: 2, baseline: 1, deltaPercentage: 100, comparison: 'previous_window' },
        cpa: { current: 90, baseline: 150, deltaPercentage: -40, comparison: 'previous_window' },
        roas: { current: 1.1, baseline: 0.8, deltaPercentage: 37.5, comparison: 'previous_window' },
      },
    }))).toBe('relative');
  });

  it('keeps low-conversion Google reads relative until stronger outcome volume lands', () => {
    expect(resolvePositivePerformanceStrength(createInsight({
      platform: 'google',
      entityName: 'Search Test',
      metrics: {
        spend: { current: 48, baseline: 42, deltaPercentage: 14.3, comparison: 'previous_window' },
        clicks: { current: 58, baseline: 51, deltaPercentage: 13.7, comparison: 'previous_window' },
        conversions: { current: 2, baseline: 1, deltaPercentage: 100, comparison: 'previous_window' },
        cpa: { current: 24, baseline: 42, deltaPercentage: -42.9, comparison: 'previous_window' },
        roas: { current: 1.1, baseline: 0.7, deltaPercentage: 57.1, comparison: 'previous_window' },
      },
    }))).toBe('relative');
  });
});
