import { describe, expect, it } from 'vitest';
import { buildConversionOutcomeInterpretation } from './conversionOutcomeInterpretation';
import { buildReportBenchmarks } from './reportBenchmarks';
import {
  formatCampaignStatusLabel,
  getCampaignTriageState,
  getDefaultCampaignSortDirection,
  getPlatformLabel,
  matchesCampaignStatusFilter,
  matchesCampaignTriageFilter,
  normalizeCampaignStatus,
  sortCampaignRows,
} from './reportTable';
import type { CampaignRow } from './types';

function createRow(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    platform: 'google',
    accountId: '1',
    accountName: 'Main account',
    campaignId: 'campaign-1',
    campaignName: 'Campaign 1',
    status: 'ACTIVE',
    spend: 25,
    impressions: 1000,
    clicks: 50,
    ctr: 5,
    cpc: 0.5,
    cpm: 25,
    conversions: 3,
    cpa: 8.33,
    revenue: 80,
    roas: 3.2,
    deltas: {},
    ...overrides,
  };
}

describe('reportTable triage helpers', () => {
  it('classifies wasting-spend, scaling, recovering, at-risk, stable, and low-signal rows from the visible benchmark set', () => {
    const rows = [
      createRow({ campaignId: 'waste', campaignName: 'Waste', spend: 90, conversions: 0, cpa: null, revenue: 0, roas: 0 }),
      createRow({ campaignId: 'scale', campaignName: 'Scale', spend: 70, conversions: 8, cpa: 6, revenue: 280, roas: 4, deltas: { roas: 8 } }),
      createRow({ campaignId: 'recover', campaignName: 'Recover', spend: 60, conversions: 3, cpa: 20, revenue: 66, roas: 1.1, deltas: { roas: 25, conversions: 30 } }),
      createRow({ campaignId: 'risk', campaignName: 'Risk', spend: 55, conversions: 2, cpa: 30, revenue: 49.5, roas: 0.9, deltas: { conversions: -25 } }),
      createRow({ campaignId: 'stable', campaignName: 'Stable', spend: 50, conversions: 3, cpa: 18, revenue: 65, roas: 1.3, deltas: { roas: -3 } }),
      createRow({ campaignId: 'low-signal', campaignName: 'Low Signal', spend: 18, conversions: 1, cpa: 18, revenue: 21.6, roas: 1.2, deltas: {} }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[0], benchmarks).key).toBe('wastingSpend');
    expect(getCampaignTriageState(rows[1], benchmarks).key).toBe('scaling');
    expect(getCampaignTriageState(rows[2], benchmarks).key).toBe('recovering');
    expect(getCampaignTriageState(rows[3], benchmarks).key).toBe('atRisk');
    expect(getCampaignTriageState(rows[4], benchmarks).key).toBe('stable');
    expect(getCampaignTriageState(rows[5], benchmarks).key).toBe('lowSignal');
  });

  it('calls a genuinely strong campaign scale-ready only when volume and absolute outcomes are both strong', () => {
    const rows = [
      createRow({ campaignId: 'scale-ready', campaignName: 'Scale Ready', spend: 90, clicks: 70, conversions: 7, cpa: 12.86, revenue: 360, roas: 4 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 60, clicks: 44, conversions: 3, cpa: 20, revenue: 90, roas: 1.5 }),
      createRow({ campaignId: 'risk', campaignName: 'Risk', spend: 55, clicks: 42, conversions: 2, cpa: 27.5, revenue: 44, roas: 0.8 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);
    const outcomeInterpretation = buildConversionOutcomeInterpretation([
      { conversionKey: 'purchase', conversionLabel: 'Purchase', sourceLabel: 'Purchase', count: 7, metadata: null },
    ]);

    expect(getCampaignTriageState(rows[0], benchmarks, {
      accountInterpretation: { funnelType: 'directResponse', primaryKpi: 'purchase' },
      outcomeInterpretation,
    })).toEqual(expect.objectContaining({
      key: 'scaling',
      label: 'Best current performer',
      summary: 'CPA, ROAS, or revenue is ahead of visible peers with enough outcome depth to scale carefully',
    }));
  });

  it('uses a traffic-efficiency label instead of ROAS for strong soft-outcome winners', () => {
    const rows = [
      createRow({ campaignId: 'engagement-winner', campaignName: 'Engagement Winner', spend: 70, clicks: 92, conversions: 8, cpa: 8.75, revenue: null, roas: null }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 55, clicks: 70, conversions: 4, cpa: 13.75, revenue: null, roas: null }),
      createRow({ campaignId: 'laggard', campaignName: 'Laggard', spend: 50, clicks: 62, conversions: 3, cpa: 16.67, revenue: null, roas: null }),
    ];
    const benchmarks = buildReportBenchmarks(rows);
    const outcomeInterpretation = buildConversionOutcomeInterpretation([
      {
        conversionKey: 'messaging_conversation_started',
        conversionLabel: 'Messaging Conversation',
        sourceLabel: 'Meta Pixel',
        count: 12,
        metadata: { rawActionType: 'message' },
      },
    ]);

    expect(getCampaignTriageState(rows[0], benchmarks, {
      accountInterpretation: { funnelType: 'leadGenDelayedConversion', primaryKpi: 'messagingConversation' },
      outcomeInterpretation,
    })).toEqual(expect.objectContaining({
      key: 'scaling',
      label: 'Best traffic efficiency',
      summary: 'Traffic cost is ahead of visible peers with enough volume to use as the active benchmark',
    }));
  });

  it('explains why similar-volume campaigns split between scale-ready and at risk', () => {
    const rows = [
      createRow({ campaignId: 'winner', campaignName: 'Winner', spend: 68, clicks: 64, conversions: 6, cpa: 11.33, revenue: 238, roas: 3.5 }),
      createRow({ campaignId: 'risk', campaignName: 'Risk', spend: 66, clicks: 62, conversions: 2, cpa: 33, revenue: 52.8, roas: 0.8 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 64, clicks: 60, conversions: 4, cpa: 16, revenue: 128, roas: 2 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);
    const outcomeInterpretation = buildConversionOutcomeInterpretation([
      { conversionKey: 'purchase', conversionLabel: 'Purchase', sourceLabel: 'Purchase', count: 12, metadata: null },
    ]);

    expect(getCampaignTriageState(rows[0], benchmarks, {
      accountInterpretation: { funnelType: 'directResponse', primaryKpi: 'purchase' },
      outcomeInterpretation,
    })).toEqual(expect.objectContaining({
      key: 'scaling',
      label: 'Best current performer',
      summary: 'CPA, ROAS, or revenue is ahead of visible peers with enough outcome depth to scale carefully',
    }));
    expect(getCampaignTriageState(rows[1], benchmarks, {
      accountInterpretation: { funnelType: 'directResponse', primaryKpi: 'purchase' },
      outcomeInterpretation,
    })).toEqual(expect.objectContaining({
      key: 'atRisk',
      label: 'At risk',
      summary: 'ROAS is trailing visible peers on meaningful volume',
    }));
  });

  it('uses a softer relative-leader state when one campaign is only the best current performer in the visible set', () => {
    const rows = [
      createRow({ campaignId: 'leader', campaignName: 'Leader', spend: 50, clicks: 45, conversions: 2, cpa: 25, revenue: 75, roas: 1.5 }),
      createRow({ campaignId: 'support', campaignName: 'Support', spend: 50, clicks: 40, conversions: 2, cpa: 20.83, revenue: 60, roas: 1.2 }),
      createRow({ campaignId: 'laggard', campaignName: 'Laggard', spend: 45, clicks: 38, conversions: 2, cpa: 22.5, revenue: 36, roas: 0.8 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[0], benchmarks)).toEqual(expect.objectContaining({
      key: 'relativeLeader',
      label: 'Best current performer',
    }));
  });

  it('keeps a low-volume winner with only one conversion in low-signal instead of giving it a positive leader label', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 40, clicks: 50, conversions: 4, cpa: 10, revenue: 120, roas: 3 }),
      createRow({ campaignId: 'thin-winner', campaignName: 'Thin Winner', spend: 32, clicks: 28, conversions: 1, cpa: 12, revenue: 48, roas: 1.5 }),
      createRow({ campaignId: 'support', campaignName: 'Support', spend: 30, clicks: 30, conversions: 2, cpa: 15, revenue: 30, roas: 1 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks)).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
    }));
  });

  it('does not flatter a campaign with good relative CPA when the absolute business outcome is still weak', () => {
    const rows = [
      createRow({ campaignId: 'cheap-but-weak', campaignName: 'Cheap but Weak', spend: 50, clicks: 55, conversions: 4, cpa: 12.5, revenue: 40, roas: 0.8 }),
      createRow({ campaignId: 'weaker-1', campaignName: 'Weaker 1', spend: 50, clicks: 45, conversions: 3, cpa: 16.67, revenue: 25, roas: 0.5 }),
      createRow({ campaignId: 'weaker-2', campaignName: 'Weaker 2', spend: 45, clicks: 40, conversions: 2, cpa: 22.5, revenue: 18, roas: 0.4 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[0], benchmarks)).toEqual(expect.objectContaining({
      key: 'atRisk',
      label: 'At risk',
      summary: 'Volume is there, but business outcomes are still thin for the spend',
    }));
  });

  it('uses the visible data range instead of fixed spend floors for smaller accounts', () => {
    const rows = [
      createRow({ campaignId: 'waste', campaignName: 'Waste', spend: 14, conversions: 0, cpa: null, revenue: 0, roas: 0, clicks: 18 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 10, conversions: 2, cpa: 5, revenue: 24, roas: 2.4 }),
      createRow({ campaignId: 'support', campaignName: 'Support', spend: 8, conversions: 1, cpa: 8, revenue: 12, roas: 1.5 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[0], benchmarks).key).toBe('wastingSpend');
  });

  it('uses low-volume wording and falls back to sparse outcomes when active-day context is unavailable', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 30, conversions: 3, cpa: 10, revenue: 60, roas: 2 }),
      createRow({ campaignId: 'low-volume', campaignName: 'Low Volume', spend: 8, clicks: 9, conversions: 1, cpa: 8, revenue: 10, roas: 1.25, deltas: {} }),
      createRow({ campaignId: 'limited-signal', campaignName: 'Limited Signal', spend: 30, clicks: 28, conversions: 1, cpa: 11, revenue: 60, roas: 2, deltas: {} }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks)).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Low volume',
    }));
    expect(getCampaignTriageState(rows[2], benchmarks)).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
    }));
  });

  it('uses limited trend and sparse outcome labels once active-day context is available', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 40, clicks: 50, conversions: 4, cpa: 10, revenue: 120, roas: 3, deltas: { roas: 2 } }),
      createRow({ campaignId: 'trend', campaignName: 'Trend', spend: 34, clicks: 26, conversions: 2, cpa: 12, revenue: 60, roas: 1.8, deltas: {} }),
      createRow({ campaignId: 'sparse', campaignName: 'Sparse', spend: 32, clicks: 28, conversions: 1, cpa: 14, revenue: 64, roas: 2, deltas: {} }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks, { activeDays: 2, rangeDays: 7 })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Only 2 active days, so the trend is still thin even though early efficiency is strong',
    }));
    expect(getCampaignTriageState(rows[2], benchmarks, { activeDays: 4, rangeDays: 7 })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Traffic is meaningful, but only 1 business outcome so far',
    }));
  });

  it('keeps a tiny first day in low volume even when active-day context is available', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 50, clicks: 60, conversions: 5, cpa: 10, revenue: 180, roas: 3.6 }),
      createRow({ campaignId: 'quiet-launch', campaignName: 'Quiet Launch', spend: 8, clicks: 9, impressions: 600, conversions: 0, cpa: null, revenue: 0, roas: 0 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 40, clicks: 48, conversions: 3, cpa: 13.33, revenue: 100, roas: 2.5 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks, {
      activeDays: 1,
      rangeDays: 7,
    })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Low volume',
      summary: 'Only 9 clicks so far, so volume is still too light to compare',
    }));
  });

  it('keeps low-click campaigns in low volume even when impressions are already high', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 50, clicks: 60, conversions: 5, cpa: 10, revenue: 180, roas: 3.6 }),
      createRow({ campaignId: 'broad-but-thin', campaignName: 'Broad but Thin', spend: 14, clicks: 9, impressions: 6200, conversions: 0, cpa: null, revenue: 0, roas: 0 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 40, clicks: 48, conversions: 3, cpa: 13.33, revenue: 100, roas: 2.5 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks, {
      activeDays: 1,
      rangeDays: 7,
    })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Low volume',
      summary: 'Only 9 clicks so far, so volume is still too light to compare',
    }));
  });

  it('keeps newly active breakouts in low-signal even when efficiency looks exceptional', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 50, clicks: 60, conversions: 5, cpa: 10, revenue: 180, roas: 3.6 }),
      createRow({ campaignId: 'fresh-breakout', campaignName: 'Fresh Breakout', spend: 48, clicks: 66, conversions: 6, cpa: 8, revenue: 240, roas: 5 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 40, clicks: 48, conversions: 3, cpa: 13.33, revenue: 100, roas: 2.5 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks, {
      activeDays: 1,
      rangeDays: 7,
    })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Only 1 active day, so this is a first read, not a trusted trend yet',
    }));
  });

  it('keeps early efficiency separate from data sufficiency when only two active days are available', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 60, clicks: 64, conversions: 5, cpa: 12, revenue: 210, roas: 3.5 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 55, clicks: 58, conversions: 4, cpa: 13.75, revenue: 154, roas: 2.8 }),
      createRow({ campaignId: 'fragile-launch', campaignName: 'Fragile Launch', spend: 28, clicks: 42, conversions: 1, cpa: 28, revenue: 22.4, roas: 0.8 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[2], benchmarks, {
      activeDays: 2,
      rangeDays: 7,
    })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Only 2 active days, so the trend is still thin and early efficiency needs more proof',
    }));
  });

  it('explains why similar-volume campaigns split between too new and limited trend data', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 52, clicks: 62, conversions: 6, cpa: 8.67, revenue: 208, roas: 4 }),
      createRow({ campaignId: 'day-one', campaignName: 'Day One', spend: 44, clicks: 50, conversions: 4, cpa: 11, revenue: 154, roas: 3.5 }),
      createRow({ campaignId: 'day-two', campaignName: 'Day Two', spend: 42, clicks: 48, conversions: 4, cpa: 10.5, revenue: 147, roas: 3.5 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks, {
      activeDays: 1,
      rangeDays: 7,
    })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Only 1 active day, so this is a first read, not a trusted trend yet',
    }));
    expect(getCampaignTriageState(rows[2], benchmarks, {
      activeDays: 2,
      rangeDays: 7,
    })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Only 2 active days, so the trend is still thin even though early efficiency is strong',
    }));
  });

  it('keeps sparse-outcome summaries precise when conversions are fractional', () => {
    const rows = [
      createRow({ campaignId: 'anchor', campaignName: 'Anchor', spend: 80, clicks: 90, conversions: 6, cpa: 13.33, revenue: 240, roas: 3 }),
      createRow({ campaignId: 'fractional-leads', campaignName: 'Fractional Leads', spend: 30, clicks: 52, conversions: 1.5, cpa: 20, revenue: 0, roas: null }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 70, clicks: 84, conversions: 5, cpa: 14, revenue: 0, roas: null }),
    ];
    const benchmarks = buildReportBenchmarks(rows);

    expect(getCampaignTriageState(rows[1], benchmarks, {
      activeDays: 4,
      rangeDays: 7,
      accountInterpretation: { funnelType: 'leadGenDelayedConversion', primaryKpi: 'lead' },
    })).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Traffic is meaningful, but only 1.5 leads so far',
    }));
  });

  it('matches rows against the selected triage filter', () => {
    const rows = [
      createRow({ campaignId: 'waste', campaignName: 'Waste', spend: 60, conversions: 0, cpa: null, revenue: 0, roas: 0 }),
      createRow({ campaignId: 'steady', campaignName: 'Steady', spend: 24, conversions: 3, cpa: 8, revenue: 72, roas: 3 }),
    ];
    const benchmarks = buildReportBenchmarks(rows);
    const row = rows[0];

    expect(matchesCampaignTriageFilter(row, 'all')).toBe(true);
    expect(matchesCampaignTriageFilter(row, 'wastingSpend', benchmarks)).toBe(true);
    expect(matchesCampaignTriageFilter(row, 'fixNow', benchmarks)).toBe(true);
    expect(matchesCampaignTriageFilter(row, 'unproven', benchmarks)).toBe(false);
    expect(matchesCampaignTriageFilter(row, 'scaling', benchmarks)).toBe(false);
  });

  it('formats raw campaign statuses into plain-English labels', () => {
    expect(formatCampaignStatusLabel('ACTIVE')).toBe('Active');
    expect(formatCampaignStatusLabel('LIMITED')).toBe('Enabled (limited)');
    expect(formatCampaignStatusLabel('PAUSED')).toBe('Paused');
    expect(formatCampaignStatusLabel('in_review')).toBe('In Review');
    expect(formatCampaignStatusLabel('')).toBe('Unknown');
  });

  it('normalizes status variants and matches the requested status filter', () => {
    expect(normalizeCampaignStatus(' archived ')).toBe('removed');
    expect(normalizeCampaignStatus('DISABLED')).toBe('paused');
    expect(normalizeCampaignStatus('LIMITED')).toBe('enabled');
    expect(normalizeCampaignStatus('INACTIVE')).toBe('paused');
    expect(normalizeCampaignStatus('CAMPAIGN_STATUS_DISABLE')).toBe('paused');
    expect(normalizeCampaignStatus('CAMPAIGN_STATUS_ENABLE')).toBe('enabled');
    expect(normalizeCampaignStatus('COMPLETED')).toBe('unknown');
    expect(normalizeCampaignStatus('')).toBe('unknown');

    expect(matchesCampaignStatusFilter('ARCHIVED', 'removed')).toBe(true);
    expect(matchesCampaignStatusFilter('PENDING_REVIEW', 'all')).toBe(true);
    expect(matchesCampaignStatusFilter('PENDING_REVIEW', 'enabled')).toBe(false);
  });

  it('returns friendly labels for known and unknown platforms', () => {
    expect(getPlatformLabel('google')).toBe('Google');
    expect(getPlatformLabel('snapchat')).toBe('Snapchat');
  });

  it('uses ascending defaults for text columns and descending defaults for numeric columns', () => {
    expect(getDefaultCampaignSortDirection('campaignName')).toBe('asc');
    expect(getDefaultCampaignSortDirection('status')).toBe('asc');
    expect(getDefaultCampaignSortDirection('spend')).toBe('desc');
  });

  it('sorts status values and falls back to campaign name when rows tie', () => {
    const rows = [
      createRow({ campaignId: 'paused-zulu', campaignName: 'Zulu', status: 'PAUSED' }),
      createRow({ campaignId: 'paused-alpha', campaignName: 'Alpha', status: 'PAUSED' }),
      createRow({ campaignId: 'active-beta', campaignName: 'Beta', status: 'ACTIVE' }),
    ];

    expect(sortCampaignRows(rows, 'status', 'asc').map((row) => row.campaignName)).toEqual(['Beta', 'Alpha', 'Zulu']);
  });

  it('sorts nullable metrics and delta spend with null values at the end', () => {
    const rows = [
      createRow({ campaignId: 'high', campaignName: 'High', cpa: 1, deltas: { spend: 20 } }),
      createRow({ campaignId: 'low', campaignName: 'Low', cpa: 10, deltas: { spend: -5 } }),
      createRow({ campaignId: 'none', campaignName: 'None', cpa: null, deltas: {} }),
    ];

    expect(sortCampaignRows(rows, 'cpa', 'asc').map((row) => row.campaignName)).toEqual(['High', 'Low', 'None']);
    expect(sortCampaignRows(rows, 'deltaSpend', 'desc').map((row) => row.campaignName)).toEqual(['High', 'Low', 'None']);
  });

  it('sorts Instagram follow metrics without affecting conversion sorting', () => {
    const rows = [
      createRow({ campaignId: 'conv-heavy', campaignName: 'Conv Heavy', conversions: 12, cpa: 5, instagramFollows: 2, costPerInstagramFollow: 18 }),
      createRow({ campaignId: 'follow-heavy', campaignName: 'Follow Heavy', conversions: 3, cpa: 14, instagramFollows: 11, costPerInstagramFollow: 4 }),
      createRow({ campaignId: 'none', campaignName: 'None', conversions: null, cpa: null, instagramFollows: null, costPerInstagramFollow: null }),
    ];

    expect(sortCampaignRows(rows, 'conversions', 'desc').map((row) => row.campaignName)).toEqual(['Conv Heavy', 'Follow Heavy', 'None']);
    expect(sortCampaignRows(rows, 'instagramFollows', 'desc').map((row) => row.campaignName)).toEqual(['Follow Heavy', 'Conv Heavy', 'None']);
    expect(sortCampaignRows(rows, 'costPerInstagramFollow', 'asc').map((row) => row.campaignName)).toEqual(['Follow Heavy', 'Conv Heavy', 'None']);
  });

  it('sorts Instagram profile visit metrics independently from follow metrics', () => {
    const rows = [
      createRow({ campaignId: 'visit-heavy', campaignName: 'Visit Heavy', instagramFollows: 2, costPerInstagramFollow: 18, instagramProfileVisits: 18, costPerInstagramProfileVisit: 2 }),
      createRow({ campaignId: 'follow-heavy', campaignName: 'Follow Heavy', instagramFollows: 11, costPerInstagramFollow: 4, instagramProfileVisits: 5, costPerInstagramProfileVisit: 8 }),
      createRow({ campaignId: 'none', campaignName: 'None', instagramFollows: null, costPerInstagramFollow: null, instagramProfileVisits: null, costPerInstagramProfileVisit: null }),
    ];

    expect(sortCampaignRows(rows, 'instagramProfileVisits', 'desc').map((row) => row.campaignName)).toEqual(['Visit Heavy', 'Follow Heavy', 'None']);
    expect(sortCampaignRows(rows, 'costPerInstagramProfileVisit', 'asc').map((row) => row.campaignName)).toEqual(['Visit Heavy', 'Follow Heavy', 'None']);
  });
});
