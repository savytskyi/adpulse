import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildReportAnalyticsOptions, hasLiveReportAccountForRequest, useReportAnalytics } from './useReportAnalytics';

const { adPulseApiMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getReportConversionBreakdown: vi.fn(),
    getReportDistribution: vi.fn(),
    getReportHourly: vi.fn(),
    getReportSummary: vi.fn(),
    getReportTrend: vi.fn(),
    listChangeMarkers: vi.fn(),
  },
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: vi.fn(),
}));

const reportRows = [
  { platform: 'google', accountId: 'search-1', accountName: 'Search', campaignId: 'campaign-1', campaignName: 'Brand Search', status: 'ACTIVE', spend: 30, impressions: 300, clicks: 60, ctr: 20, cpc: 0.5, cpm: 100, conversions: 6, cpa: 5, revenue: 90, roas: 3, deltas: {} },
  { platform: 'meta', accountId: 'meta-1', accountName: 'Social', campaignId: 'campaign-2', campaignName: 'Retargeting', status: 'ACTIVE', spend: 10, impressions: 200, clicks: 20, ctr: 10, cpc: 0.5, cpm: 50, conversions: 2, cpa: 5, revenue: 20, roas: 2, instagramFollows: 4, instagramProfileVisits: 8, deltas: {} },
] as const;

const trendSummary = {
  spend: 40,
  impressions: 500,
  clicks: 80,
  ctr: 16,
  cpc: 0.5,
  cpm: 80,
  conversions: 8,
  cpa: 5,
  revenue: 110,
  roas: 2.75,
  instagramFollows: 4,
  costPerInstagramFollow: 10,
  instagramProfileVisits: 8,
  costPerInstagramProfileVisit: 5,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

function renderReportAnalyticsHook(workspaceId: string | null) {
  return useReportAnalytics({
    attributionModel: 'last_click',
    comparisonMode: 'previousPeriod',
    endDate: '2026-04-10',
    includeComparison: false,
    loadConversionBreakdown: false,
    loadHourly: false,
    markerRefreshKey: 0,
    selectedAccount: 'all',
    selectedPlatform: 'all',
    selectedRun: null,
    selectedStatus: 'all',
    startDate: '2026-04-10',
    token: 'token-1',
    workspaceId,
  });
}

describe('useReportAnalytics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getReportConversionBreakdown.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', rows: [] });
    adPulseApiMock.getReportHourly.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', cells: [], unsupportedPlatforms: [] });
    adPulseApiMock.getReportTrend.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      points: [{ date: '2026-04-10', rows: reportRows, summary: trendSummary }],
      comparison: null,
    });
    adPulseApiMock.listChangeMarkers.mockResolvedValue([]);
  });

  it('includes both platform and account id for composite account selections', () => {
    expect(buildReportAnalyticsOptions('2026-04-10', '2026-04-10', 'all', 'linkedin:acct-1', 'paused')).toEqual({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'linkedin',
      accountId: 'acct-1',
      status: 'paused',
    });
  });

  it('keeps legacy raw account ids compatible with an explicit platform filter', () => {
    expect(buildReportAnalyticsOptions('2026-04-10', '2026-04-10', 'google', 'acct-legacy', 'all')).toEqual({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      platform: 'google',
      accountId: 'acct-legacy',
    });
  });

  it('omits optional filters when the current selection is all', () => {
    expect(buildReportAnalyticsOptions('2026-04-10', '2026-04-12', 'all', 'all', 'all')).toEqual({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
    });
  });

  it('includes the attribution model only when a non-default model is selected', () => {
    expect(buildReportAnalyticsOptions('2026-04-10', '2026-04-12', 'all', 'all', 'all', 'community_aware')).toEqual({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      attributionModel: 'community_aware',
    });
  });

  it('matches live Meta account aliases before loading live-only breakdowns', () => {
    expect(hasLiveReportAccountForRequest([
      {
        platform: 'meta',
        status: 'CONNECTED',
        accountCount: 1,
        selectedAccountIds: ['account-1'],
        accounts: [{ id: 'account-1', name: 'Meta Main', externalAccountId: 'act_111', isSelected: true, currency: 'USD', timezone: 'UTC' }],
      },
    ], { platform: 'meta', accountId: '111' })).toBe(true);

    expect(hasLiveReportAccountForRequest([
      {
        platform: 'meta',
        status: 'CONNECTED',
        accountCount: 1,
        selectedAccountIds: [],
        accounts: [{ id: 'account-1', name: 'Meta Main', externalAccountId: 'act_111', isSelected: false, currency: 'USD', timezone: 'UTC' }],
      },
    ], { platform: 'meta', accountId: '111' })).toBe(false);
  });

  it('does not match an account that only combines the parts of two selected pairs', () => {
    const integration = (platform: 'google' | 'meta', externalAccountId: string) => ({
      platform, status: 'CONNECTED' as const, accountCount: 1, selectedAccountIds: ['a'],
      accounts: [{ id: 'a', name: 'Account', externalAccountId, isSelected: true, currency: 'USD', timezone: 'UTC' }],
    });
    const options = buildReportAnalyticsOptions('2026-04-10', '2026-04-10', 'all', 'all', 'all', 'last_click', ['google:1', 'meta:2']);

    expect(hasLiveReportAccountForRequest([integration('google', '2'), integration('meta', '1')], options)).toBe(false);
    expect(hasLiveReportAccountForRequest([integration('meta', 'act_2')], options)).toBe(true);
  });

  it('skips live report analytics calls when no connected live ad accounts exist', async () => {
    const { result } = renderHook(() => useReportAnalytics({
      attributionModel: 'last_click',
      comparisonMode: 'previousPeriod',
      endDate: '2026-04-10',
      includeComparison: true,
      integrations: [
        {
          platform: 'meta',
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: [],
          accounts: [{ id: 'account-1', name: 'Meta Main', externalAccountId: 'act_111', isSelected: false, currency: 'USD', timezone: 'UTC' }],
        },
        {
          platform: 'telegram',
          status: 'CONNECTED',
          accountCount: 1,
          selectedAccountIds: ['chat-1'],
          accounts: [{ id: 'chat-1', name: 'Community', externalAccountId: 'chat-1', isSelected: true, currency: null, timezone: null }],
        },
      ],
      loadConversionBreakdown: true,
      loadHourly: true,
      markerRefreshKey: 0,
      selectedAccount: 'all',
      selectedPlatform: 'all',
      selectedRun: null,
      selectedStatus: 'all',
      startDate: '2026-04-10',
      token: 'token-1',
    }));

    await waitFor(() => expect(adPulseApiMock.listChangeMarkers).toHaveBeenCalledTimes(1));

    expect(adPulseApiMock.getReportTrend).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportConversionBreakdown).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportHourly).not.toHaveBeenCalled();
    expect(result.current.chartError).toBeNull();
    expect(result.current.comparisonError).toBeNull();
    expect(result.current.summaryResponse).toBeNull();
    expect(result.current.conversionBreakdownLoading).toBe(false);
    expect(result.current.hourlyLoading).toBe(false);
  });

  it('derives summary and distribution from trend without duplicate analytics requests', async () => {
    const { result } = renderHook(() => useReportAnalytics({
      attributionModel: 'last_click',
      comparisonMode: 'previousPeriod',
      endDate: '2026-04-10',
      includeComparison: false,
      loadConversionBreakdown: false,
      loadHourly: false,
      markerRefreshKey: 0,
      selectedAccount: 'all',
      selectedPlatform: 'all',
      selectedRun: null,
      selectedStatus: 'all',
      startDate: '2026-04-10',
      token: 'token-1',
    }));

    await waitFor(() => expect(result.current.summaryResponse).not.toBeNull());

    expect(adPulseApiMock.getReportSummary).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportDistribution).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportConversionBreakdown).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportHourly).not.toHaveBeenCalled();
    expect(result.current.summaryResponse?.summary).toEqual(expect.objectContaining({
      clicks: 80,
      conversions: 8,
      impressions: 500,
      revenue: 110,
      roas: 2.75,
      spend: 40,
    }));
    expect(result.current.distributionResponse?.spendByPlatform).toEqual([
      { platform: 'google', value: 30 },
      { platform: 'meta', value: 10 },
    ]);
    expect(result.current.distributionResponse?.spendByCampaign).toEqual([
      expect.objectContaining({ campaignId: 'campaign-1', value: 30 }),
      expect.objectContaining({ campaignId: 'campaign-2', value: 10 }),
    ]);
  });

  it('clears and reloads live analytics when the workspace changes', async () => {
    const workspaceBTrend = deferred<Awaited<ReturnType<typeof adPulseApiMock.getReportTrend>>>();
    adPulseApiMock.getReportTrend
      .mockResolvedValueOnce({
        startDate: '2026-04-10',
        endDate: '2026-04-10',
        currency: 'USD',
        points: [{ date: '2026-04-10', rows: reportRows, summary: trendSummary }],
        comparison: null,
      })
      .mockReturnValueOnce(workspaceBTrend.promise);
    const { result, rerender } = renderHook(
      ({ workspaceId }) => renderReportAnalyticsHook(workspaceId),
      { initialProps: { workspaceId: 'workspace-a' as string | null } },
    );

    await waitFor(() => expect(result.current.currentTrend).not.toBeNull());

    rerender({ workspaceId: 'workspace-b' });

    expect(result.current.currentTrend).toBeNull();
    expect(result.current.summaryResponse).toBeNull();
    expect(adPulseApiMock.getReportTrend).toHaveBeenCalledTimes(2);

    await act(async () => {
      workspaceBTrend.resolve({
        startDate: '2026-04-10',
        endDate: '2026-04-10',
        currency: 'USD',
        points: [{ date: '2026-04-10', rows: reportRows, summary: { ...trendSummary, spend: 99 } }],
        comparison: null,
      });
      await workspaceBTrend.promise;
    });

    await waitFor(() => expect(result.current.summaryResponse?.summary?.spend).toBe(99));
  });

  it('has no totals, not zero totals, when no ad account returned data', async () => {
    adPulseApiMock.getReportTrend.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      points: [],
      comparison: null,
      provenance: {
        workspaceId: 'workspace-a', accountScopeKeys: ['meta:meta-1'], unavailableAccountScopeKeys: ['meta:meta-1'], range: { start: '2026-04-10', end: '2026-04-10' },
        currency: 'USD', timezone: 'UTC', generatedAt: '2026-04-11T00:00:00.000Z', completeness: 'unavailable', warnings: ['Meta Ads could not be read.'],
      },
    });
    const { result } = renderHook(() => renderReportAnalyticsHook('workspace-a'));

    await waitFor(() => expect(result.current.summaryResponse).not.toBeNull());
    expect(result.current.summaryResponse?.summary).toBeNull();
    expect(result.current.distributionResponse).toBeNull();
    expect(result.current.analyticsSource).toBe('none');
    expect(result.current.currentTrend?.provenance?.warnings).toEqual(['Meta Ads could not be read.']);
  });
});
