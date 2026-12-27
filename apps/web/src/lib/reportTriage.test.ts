import { describe, expect, it } from 'vitest';
import type { AccountInterpretationConfig } from './accountInterpretation';
import { buildReportBenchmarks } from './reportBenchmarks';
import type { CampaignRow } from './types';
import {
  buildCampaignTriageOptions,
  formatCampaignTriageCountSummary,
  getCappedCampaignTriageStates,
  getCampaignTriageSuperlativeLimit,
  getCampaignTriageState,
  matchesCampaignTriageFilter,
} from './reportTriage';

function createRow(overrides: Partial<CampaignRow> = {}): CampaignRow {
  return {
    platform: 'google',
    accountId: 'account-1',
    accountName: 'Main account',
    campaignId: 'campaign-1',
    campaignName: 'Launch campaign',
    status: 'ACTIVE',
    spend: 80,
    impressions: 6000,
    clicks: 120,
    ctr: 2,
    cpc: 0.67,
    cpm: 13.33,
    conversions: 4,
    cpa: 20,
    revenue: 160,
    roas: 2,
    deltas: {},
    ...overrides,
  };
}

describe('reportTriage', () => {
  it('scales campaign superlative label limits with the visible campaign count', () => {
    expect(getCampaignTriageSuperlativeLimit(0)).toBe(0);
    expect(getCampaignTriageSuperlativeLimit(9)).toBe(1);
    expect(getCampaignTriageSuperlativeLimit(10)).toBe(3);
    expect(getCampaignTriageSuperlativeLimit(30)).toBe(3);
    expect(getCampaignTriageSuperlativeLimit(31)).toBe(5);
  });

  it('keeps only the top expensive traffic rows as most expensive', () => {
    const expensiveRows = [1.8, 1.6, 1.4, 1.2].map((cpc, index) => createRow({
      campaignId: `expensive-${index}`,
      campaignName: `Traffic expensive ${index}`,
      objective: 'TRAFFIC',
      spend: 120,
      clicks: 100,
      cpc,
      cpm: cpc * 1000,
      conversions: 0,
      cpa: null,
      revenue: null,
      roas: null,
    }));
    const peerRows = Array.from({ length: 8 }, (_, index) => createRow({
      campaignId: `traffic-peer-${index}`,
      campaignName: `Traffic peer ${index}`,
      objective: 'TRAFFIC',
      spend: 50,
      clicks: 160,
      cpc: 0.25,
      cpm: 5,
      conversions: 0,
      cpa: null,
      revenue: null,
      roas: null,
    }));
    const rows = [...expensiveRows, ...peerRows];
    const benchmarks = buildReportBenchmarks(rows);
    const states = getCappedCampaignTriageStates(rows, benchmarks, { activeDays: 7, rangeDays: 7 });

    expect(expensiveRows.map((row) => states.get(row)?.label)).toEqual([
      'Most expensive traffic',
      'Most expensive traffic',
      'Most expensive traffic',
      'Expensive traffic',
    ]);
    expect(expensiveRows.every((row) => states.get(row)?.key === 'atRisk')).toBe(true);
  });

  it('demotes extra unproven rows without changing their decision group', () => {
    const freshRows = Array.from({ length: 3 }, (_, index) => createRow({
      campaignId: `fresh-${index}`,
      campaignName: `Traffic fresh ${index}`,
      objective: 'TRAFFIC',
      spend: 80 + index,
      clicks: 140 + index,
      cpc: 0.2,
      cpm: 8,
      conversions: 0,
      cpa: null,
      revenue: null,
      roas: null,
    }));
    const peerRows = Array.from({ length: 5 }, (_, index) => createRow({
      campaignId: `steady-${index}`,
      campaignName: `Traffic steady ${index}`,
      objective: 'TRAFFIC',
      spend: 80,
      clicks: 120,
      cpc: 0.4,
      cpm: 12,
      conversions: 1,
      cpa: 80,
      revenue: null,
      roas: null,
    }));
    const rows = [...freshRows, ...peerRows];
    const benchmarks = buildReportBenchmarks(rows);
    const states = getCappedCampaignTriageStates(rows, benchmarks, (row) => ({
      activeDays: row.campaignId.startsWith('fresh-') ? 1 : 7,
      rangeDays: 7,
    }));
    const freshLabels = freshRows.map((row) => states.get(row)?.label);

    expect(freshLabels.filter((label) => label === 'Most unproven')).toHaveLength(1);
    expect(freshLabels.filter((label) => label === 'Unproven')).toHaveLength(2);
    expect(freshRows.every((row) => states.get(row)?.key === 'lowSignal')).toBe(true);
  });

  it('keeps only the top stable rows as most stable on larger campaign sets', () => {
    const stableRows = Array.from({ length: 6 }, (_, index) => createRow({
      campaignId: `stable-${index}`,
      campaignName: `Purchase stable ${index}`,
      objective: 'PURCHASE',
      spend: 80,
      clicks: 220 - index,
      cpc: 80 / (220 - index),
      cpa: 20,
      conversions: 4,
      revenue: 160,
      roas: 2,
    }));
    const peerRows = Array.from({ length: 25 }, (_, index) => createRow({
      campaignId: `stable-peer-${index}`,
      campaignName: `Purchase peer ${index}`,
      objective: 'PURCHASE',
      spend: 80,
      clicks: 120,
      cpc: 0.67,
      cpa: 20,
      conversions: 4,
      revenue: 160,
      roas: 2,
    }));
    const rows = [...stableRows, ...peerRows];
    const benchmarks = buildReportBenchmarks(rows);
    const states = getCappedCampaignTriageStates(rows, benchmarks, { activeDays: 7, rangeDays: 7 });

    expect(stableRows.map((row) => states.get(row)?.label)).toEqual([
      'Most stable',
      'Most stable',
      'Most stable',
      'Most stable',
      'Most stable',
      'Stable',
    ]);
    expect(stableRows.every((row) => states.get(row)?.key === 'stable')).toBe(true);
  });

  it('classifies audience-growth spend with zero follows without falling back to conversion risk copy', () => {
    const context = {
      accountInterpretation: {
        funnelType: 'audienceGrowth',
        primaryKpi: 'costPerFollower',
      } satisfies AccountInterpretationConfig,
    };
    const row = createRow({
      platform: 'meta',
      spend: 90,
      clicks: 140,
      conversions: 12,
      cpa: 7.5,
      revenue: null,
      roas: null,
      instagramFollows: 0,
      costPerInstagramFollow: null,
    });

    const state = getCampaignTriageState(row, undefined, context);

    expect(state).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Cost per Instagram follow is measurable, but downstream sales attribution is not connected yet',
    }));
    expect(matchesCampaignTriageFilter(row, 'lowSignal', undefined, context)).toBe(true);
    expect(matchesCampaignTriageFilter(row, 'unproven', undefined, context)).toBe(true);
    expect(matchesCampaignTriageFilter(row, 'scaling', undefined, context)).toBe(false);
  });

  it('keeps profile-visit audience campaigns with zero revenue out of at-risk states', () => {
    const row = createRow({
      platform: 'meta',
      campaignId: 'profile-visits',
      campaignName: 'Instagram profile visits TOF',
      objective: 'PROFILE_VISITS',
      spend: 90,
      clicks: 180,
      conversions: 0,
      cpa: null,
      revenue: 0,
      roas: 0,
      instagramProfileVisits: 60,
      costPerInstagramProfileVisit: 1.5,
    });

    const state = getCampaignTriageState(row, buildReportBenchmarks([row]), { activeDays: 7, rangeDays: 7 });

    expect(state).toEqual(expect.objectContaining({
      key: 'stable',
      label: 'Most stable',
    }));
    expect(matchesCampaignTriageFilter(row, 'atRisk', undefined, { activeDays: 7, rangeDays: 7 })).toBe(false);
  });

  it('keeps a one-day campaign in low signal even when visible peer benchmarks look strong', () => {
    const candidate = createRow({
      campaignId: 'candidate',
      campaignName: 'New efficient test',
      spend: 120,
      clicks: 180,
      conversions: 8,
      cpa: 15,
      revenue: 420,
      roas: 3.5,
    });
    const benchmarks = buildReportBenchmarks([
      candidate,
      createRow({ campaignId: 'peer-1', campaignName: 'Peer 1', spend: 100, clicks: 100, conversions: 3, cpa: 33.33, revenue: 100, roas: 1 }),
      createRow({ campaignId: 'peer-2', campaignName: 'Peer 2', spend: 90, clicks: 80, conversions: 2, cpa: 45, revenue: 63, roas: 0.7 }),
    ]);

    const state = getCampaignTriageState(candidate, benchmarks, { activeDays: 1, rangeDays: 7 });

    expect(state).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Only 1 active day, so this is a first read, not a trusted trend yet',
    }));
  });

  it('keeps high-spend low-click campaigns in limited trend data when movement is too quiet to trust', () => {
    const candidate = createRow({
      campaignId: 'expensive-low-clicks',
      campaignName: 'Expensive low-click test',
      spend: 95,
      clicks: 16,
      conversions: 2,
      cpa: 47.5,
      revenue: 95,
      roas: 1,
      deltas: {},
    });
    const benchmarks = buildReportBenchmarks([
      candidate,
      createRow({ campaignId: 'peer-1', campaignName: 'Peer 1', spend: 100, clicks: 80, conversions: 2, cpa: 50, revenue: 120, roas: 1.2 }),
      createRow({ campaignId: 'peer-2', campaignName: 'Peer 2', spend: 90, clicks: 70, conversions: 2, cpa: 45, revenue: 99, roas: 1.1 }),
    ]);

    const state = getCampaignTriageState(candidate, benchmarks, { activeDays: 5, rangeDays: 7 });

    expect(state).toEqual(expect.objectContaining({
      key: 'lowSignal',
      label: 'Most unproven',
      summary: 'Volume is meaningful, but the recent trend is still too quiet to trust',
    }));
    expect(matchesCampaignTriageFilter(candidate, 'lowSignal', benchmarks, { activeDays: 5, rangeDays: 7 })).toBe(true);
  });

  it('uses measured scale wording for delayed-conversion accounts with strong efficiency', () => {
    const candidate = createRow({
      campaignId: 'candidate',
      campaignName: 'Lead quality test',
      spend: 120,
      clicks: 180,
      conversions: 8,
      cpa: 15,
      revenue: 420,
      roas: 3.5,
    });
    const benchmarks = buildReportBenchmarks([
      candidate,
      createRow({ campaignId: 'peer-1', campaignName: 'Peer 1', spend: 100, clicks: 100, conversions: 3, cpa: 33.33, revenue: 100, roas: 1 }),
      createRow({ campaignId: 'peer-2', campaignName: 'Peer 2', spend: 90, clicks: 80, conversions: 2, cpa: 45, revenue: 63, roas: 0.7 }),
    ]);
    const delayedLeadContext = {
      accountInterpretation: {
        funnelType: 'leadGenDelayedConversion',
        primaryKpi: 'lead',
      } satisfies AccountInterpretationConfig,
    };

    expect(getCampaignTriageState(candidate, benchmarks)).toEqual(expect.objectContaining({
      key: 'scaling',
      label: 'Best current performer',
    }));

    expect(getCampaignTriageState(candidate, benchmarks, delayedLeadContext)).toEqual(expect.objectContaining({
      key: 'scaling',
      label: 'Best current performer',
      summary: 'CPA or result cost is ahead of visible peers, but the tracked result is still a softer or delayed outcome',
    }));
    expect(formatCampaignTriageCountSummary('scaling', 2, delayedLeadContext)).toBe('2 best current performers');
  });

  it('uses requested campaign decision groups while preserving row-level audience-growth labels', () => {
    const audienceGrowthContext = {
      accountInterpretation: {
        funnelType: 'audienceGrowth',
        primaryKpi: 'costPerFollower',
      } satisfies AccountInterpretationConfig,
    };

    expect(buildCampaignTriageOptions(audienceGrowthContext)).toContainEqual({
      value: 'scalingCandidates',
      label: 'Scaling candidates',
    });
    expect(formatCampaignTriageCountSummary('scalingCandidates', 2, audienceGrowthContext)).toBe('2 scaling candidates');
    expect(formatCampaignTriageCountSummary('scaling', 1, audienceGrowthContext)).toBe('1 best audience-efficiency performer');
    expect(formatCampaignTriageCountSummary('scaling', 2, audienceGrowthContext)).toBe('2 best audience-efficiency performers');
  });

  it('ranks explicit sales campaigns by CPA and revenue even inside soft-outcome accounts', () => {
    const audienceGrowthContext = {
      accountInterpretation: {
        funnelType: 'audienceGrowth',
        primaryKpi: 'costPerFollower',
      } satisfies AccountInterpretationConfig,
    };
    const messagingContext = {
      accountInterpretation: {
        funnelType: 'leadGenDelayedConversion',
        primaryKpi: 'messagingConversation',
      } satisfies AccountInterpretationConfig,
    };
    const salesWinner = createRow({
      campaignId: 'sales-winner',
      campaignName: 'Purchase ROAS campaign',
      objective: 'PURCHASE',
      spend: 120,
      clicks: 160,
      conversions: 6,
      cpa: 20,
      revenue: 600,
      roas: 5,
      instagramFollows: 1,
      costPerInstagramFollow: 120,
    });
    const salesPeer = createRow({
      campaignId: 'sales-peer',
      campaignName: 'Purchase peer',
      objective: 'PURCHASE',
      spend: 100,
      clicks: 130,
      conversions: 2,
      cpa: 50,
      revenue: 100,
      roas: 1,
      instagramFollows: 20,
      costPerInstagramFollow: 5,
    });
    const followerPeer = createRow({
      campaignId: 'follower-peer',
      campaignName: 'Follower growth peer',
      objective: 'FOLLOWERS',
      spend: 100,
      clicks: 130,
      conversions: 0,
      cpa: null,
      revenue: 0,
      roas: 0,
      instagramFollows: 100,
      costPerInstagramFollow: 1,
    });
    const benchmarks = buildReportBenchmarks(
      [salesWinner, salesPeer, followerPeer],
      audienceGrowthContext.accountInterpretation,
    );

    expect(getCampaignTriageState(salesWinner, benchmarks, audienceGrowthContext)).toEqual(expect.objectContaining({
      key: 'scaling',
      label: 'Best current performer',
      summary: 'CPA, ROAS, or revenue is ahead of visible peers with enough outcome depth to scale carefully',
    }));
    expect(getCampaignTriageState(
      salesWinner,
      buildReportBenchmarks([salesWinner, salesPeer, followerPeer], messagingContext.accountInterpretation),
      messagingContext,
    )).toEqual(expect.objectContaining({
      key: 'scaling',
      label: 'Best current performer',
    }));
  });

  it('keeps paused strong performers as historical benchmarks instead of active winners', () => {
    const pausedWinner = createRow({
      campaignId: 'paused-winner',
      campaignName: 'Paused purchase winner',
      objective: 'PURCHASE',
      status: 'PAUSED',
      spend: 120,
      clicks: 160,
      conversions: 6,
      cpa: 20,
      revenue: 600,
      roas: 5,
    });
    const activePeer = createRow({
      campaignId: 'active-peer',
      campaignName: 'Active purchase peer',
      objective: 'PURCHASE',
      spend: 100,
      clicks: 130,
      conversions: 2,
      cpa: 50,
      revenue: 100,
      roas: 1,
    });
    const benchmarks = buildReportBenchmarks([pausedWinner, activePeer]);

    expect(getCampaignTriageState(pausedWinner, benchmarks)).toEqual(expect.objectContaining({
      key: 'stable',
      label: 'Most stable',
      summary: 'Paused or removed historical benchmark; not an active budget recommendation',
    }));
  });
});
