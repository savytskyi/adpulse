import { buildInsightsBrief } from './formatters';
import type { DailyInsight } from './types';

function createInsight(overrides: Partial<DailyInsight> = {}): DailyInsight {
  return {
    id: 'insight-1',
    type: 'wasted_spend',
    severity: 'high',
    score: 80,
    confidence: 0.8,
    platform: 'meta',
    entityLevel: 'campaign',
    entityLabel: 'campaign',
    entityId: 'campaign-1',
    entityName: 'Retargeting',
    accountId: 'account-1',
    accountName: 'Growth Account',
    whatHappened: 'Spend rose while conversions fell.',
    why: 'Traffic stopped turning into results.',
    action: 'Pause this campaign.',
    ...overrides,
  };
}

describe('buildInsightsBrief', () => {
  const range = { start: '2026-04-08', end: '2026-04-08' };

  it('uses baseline-language copy for steady states', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'stable_performance',
        severity: 'low',
        whatHappened: 'Performance stayed close to your recent average.',
      }),
    ], range)).toBe('Retargeting held close to its recent baseline.');
  });

  it('leads with the clearest campaign that needs attention', () => {
    expect(buildInsightsBrief([
      createInsight({ whatHappened: 'Spend rose while conversions fell.' }),
    ], range)).toBe('Retargeting needs attention first.');
  });

  it('summarizes multiple campaigns that need attention without collapsing them into a calm account message', () => {
    expect(buildInsightsBrief([
      createInsight({ whatHappened: 'Spend rose while conversions fell.' }),
      createInsight({ id: 'insight-2', severity: 'critical', entityId: 'campaign-2', entityName: 'Brand Search', whatHappened: 'Tracking stopped reporting conversions.' }),
    ], range)).toBe('2 campaigns need attention. Retargeting is the clearest issue right now.');
  });

  it('separates opportunities from watch items in the summary', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'scaling_opportunity',
        severity: 'medium',
        entityName: 'Search',
        whatHappened: 'Search performance improved while costs stayed in range.',
      }),
      createInsight({
        id: 'insight-2',
        type: 'positive_spike',
        severity: 'medium',
        entityId: 'campaign-2',
        entityName: 'Retargeting',
        whatHappened: 'Retargeting revenue accelerated faster than spend.',
      }),
    ], range)).toBe('Search looks scale-ready right now. Retargeting is the best current performer in this account right now, but it still needs more proof.');
  });

  it('uses measured-scale wording when the signal is strong but the outcome semantics are softer', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'scaling_opportunity',
        severity: 'medium',
        entityName: 'Creator Growth',
        statusLabel: 'Measured scale candidate',
        whatHappened: 'Creator Growth is generating cheaper follower growth than the rest of the account.',
      }),
    ], range)).toBe('Creator Growth is the clearest measured scale candidate right now.');
  });

  it('uses best-current-performer wording for weak positive watch signals instead of implying strong performance overall', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'positive_spike',
        severity: 'medium',
        entityName: 'Search Test',
        whatHappened: 'Search Test recovered from a very weak baseline.',
        metrics: {
          spend: { current: 40, baseline: 38, deltaPercentage: 5.3, comparison: 'previous_window' },
          clicks: { current: 60, baseline: 55, deltaPercentage: 9.1, comparison: 'previous_window' },
          conversions: { current: 1, baseline: 0, deltaPercentage: 100, comparison: 'previous_window' },
          roas: { current: 0.2, baseline: 0.1, deltaPercentage: 100, comparison: 'previous_window' },
          cpa: { current: 40, baseline: null, deltaPercentage: null, comparison: 'previous_window' },
        },
      }),
    ], range)).toBe('Search Test is the best current performer in this account right now, but it still needs more proof.');
  });

  it('keeps learning items soft without letting them hide stronger campaign issues', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'traffic_without_results',
        whatHappened: 'Traffic is arriving, but it is not turning into enough results yet.',
      }),
      createInsight({
        id: 'insight-2',
        type: 'early_learning',
        severity: 'low',
        isProvisional: true,
        entityId: 'campaign-2',
        entityName: 'Launch Test',
        whatHappened: 'Traffic is coming in, but this still looks too early to judge.',
      }),
    ], range)).toBe('Retargeting needs attention first. Launch Test is still learning, so avoid changing it too early.');
  });

  it('uses low-volume wording instead of stable wording for quiet campaigns', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'early_learning',
        severity: 'low',
        statusLabel: 'Low volume',
        entityName: 'Quiet Prospecting',
      }),
    ], range)).toBe('Quiet Prospecting is low volume right now, so wait for more activity before judging it.');
  });

  it('surfaces meaningful first-day volume in learning summaries', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'early_learning',
        severity: 'low',
        statusLabel: 'Too new',
        entityName: 'New Launch',
        signalReason: 'Only 1 active day, so trend confidence is low despite meaningful first-day volume',
      }),
    ], range)).toBe('New Launch has only 1 active day, so trend confidence is low despite meaningful first-day volume.');
  });

  it('calls out thin trend data instead of describing it as stable', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'early_learning',
        severity: 'low',
        statusLabel: 'Limited recent signal',
        entityName: 'Retargeting Test',
      }),
    ], range)).toBe('Retargeting Test has enough activity, but recent trend data is still thin.');
  });

  it('surfaces promising early efficiency when trend history is still thin', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'early_learning',
        severity: 'low',
        statusLabel: 'Limited trend data',
        entityName: 'Retargeting Test',
        signalReason: 'Only 2 active days, but early efficiency is strong',
      }),
    ], range)).toBe('Retargeting Test has only 2 active days, but early efficiency is strong.');
  });

  it('calls out sparse outcomes separately from low volume', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'early_learning',
        severity: 'low',
        signalBucket: 'sparse_outcomes',
        statusLabel: 'Sparse outcomes',
        entityName: 'Meta Prospecting',
      }),
    ], range)).toBe('Meta Prospecting is getting clicks, but business outcomes are still sparse.');
  });

  it('does not repeat identical campaign and ad set narratives in the summary', () => {
    expect(buildInsightsBrief([
      createInsight({
        type: 'early_learning',
        severity: 'low',
        isProvisional: true,
        entityLevel: 'campaign',
        entityId: 'campaign-1',
        entityName: 'Bull Custom - Broad #2',
        whatHappened: 'You spent €23.43 for 114 clicks and 0 conversions from 3 Apr to 16 Apr.',
        why: 'Traffic is coming in, but this still looks too early to judge.',
        action: 'Let this run a bit longer and recheck in 1 to 2 days.',
      }),
      createInsight({
        id: 'insight-2',
        type: 'early_learning',
        severity: 'low',
        isProvisional: true,
        entityLevel: 'adset',
        entityLabel: 'ad group',
        entityId: 'adset-1',
        entityName: 'Northwind Trade Group',
        parentCampaignId: 'campaign-1',
        parentCampaignName: 'Bull Custom - Broad #2',
        whatHappened: 'You spent €23.43 for 114 clicks and 0 conversions from 3 Apr to 16 Apr.',
        why: 'Traffic is coming in, but this still looks too early to judge.',
        action: 'Let this run a bit longer and recheck in 1 to 2 days.',
      }),
    ], range)).toBe('Bull Custom - Broad #2 is still learning, so avoid changing it too early.');
  });
});
