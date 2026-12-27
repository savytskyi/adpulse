import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportsPage } from './ReportsPage';

const { adPulseApiMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getLatestReport: vi.fn(),
    getInsights: vi.fn(),
    listReportRuns: vi.fn(),
    getIntegrations: vi.fn(),
    getAudienceConnectionsOverview: vi.fn(),
    getPaymentConnectionsOverview: vi.fn(),
    getPaymentsReport: vi.fn(),
    getCoreFunnelDashboard: vi.fn(),
    getMobileAttributionReport: vi.fn(),
    getOrganicSocialReport: vi.fn(),
    getAudienceGrowthVsSpend: vi.fn(),
    getTelegramTrackingReport: vi.fn(),
    listChangeMarkers: vi.fn(),
    listChangeMarkerCampaigns: vi.fn(),
    createChangeMarker: vi.fn(),
    updateChangeMarker: vi.fn(),
    deleteChangeMarker: vi.fn(),
    getReportConfig: vi.fn(),
    getOrganicSocialConnections: vi.fn().mockResolvedValue(null),
    getReportTrend: vi.fn(),
    getReportHourly: vi.fn(),
    getReportSummary: vi.fn(),
    getReportDistribution: vi.fn(),
    getReportConversionBreakdown: vi.fn(),
    getReportBreakdown: vi.fn(),
    previewReport: vi.fn(),
    sendReportNow: vi.fn(),
    resendLatestReport: vi.fn(),
    downloadReportCsv: vi.fn(),
    getReportRun: vi.fn(),
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ token: 'token-1', user: { preferredCurrency: 'USD' } }),
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspace: () => ({
    selectedWorkspace: {
      id: 'workspace-owner',
      name: 'Owner Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
      canWrite: true,
    },
  }),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');

  return {
    ...actual,
    Link: ({ to, ...props }: { to: string } & Record<string, unknown>) => <a href={to} {...props} />,
  };
});

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  trackEvent: vi.fn(),
  captureFrontendException: vi.fn(),
}));

describe('ReportsPage mobile attribution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.localStorage.setItem('ad-pulse-shared-date-range', JSON.stringify({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    }));
    adPulseApiMock.getLatestReport.mockResolvedValue({
      id: 'run-latest',
      createdAt: '2026-04-11T08:00:00.000Z',
      isMock: false,
      summary: { spend: 65, revenue: 150, roas: 2.31, conversions: 12, impressions: 2100, clicks: 148, ctr: 7.05, cpc: 0.44, cpa: 5.42 },
      rows: [
        { platform: 'google', accountId: '1', accountName: 'Search', campaignId: 'c-z', campaignName: 'Zulu', status: 'ACTIVE', spend: 40, impressions: 1000, clicks: 100, ctr: 10, cpc: 0.4, cpm: 40, conversions: 10, cpa: 4, revenue: 120, roas: 3, deltas: {} },
      ],
      topCampaigns: [],
      generatedAt: '2026-04-11T08:00:00.000Z',
      message: 'Latest report',
      currency: 'USD',
      periodStart: '2026-04-10T00:00:00.000Z',
      periodEnd: '2026-04-10T23:59:59.999Z',
      comparisonStart: null,
      comparisonEnd: null,
      deliveryPreview: null,
      issues: [],
      conversionBreakdown: null,
    });
    adPulseApiMock.listReportRuns.mockResolvedValue([]);
    adPulseApiMock.getInsights.mockResolvedValue({
      range: { start: '2026-04-10', end: '2026-04-10' },
      summary: '',
      brief: '',
      insights: [],
      groupedBySeverity: { critical: [], high: [], medium: [], low: [] },
      meta: {
        selectedAccountId: null,
        selectedPlatform: null,
        returnedInsights: 0,
        evaluatedEntities: 0,
        availableDataDays: 0,
        latestDataDate: null,
      },
    });
    adPulseApiMock.getIntegrations.mockResolvedValue([
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['1'], accounts: [] },
      { platform: 'telegram', status: 'CONNECTED', accountCount: 0, selectedAccountIds: [], accounts: [], enabled: true },
    ]);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValue({ statuses: [], sources: [] });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValue({ statuses: [] });
    adPulseApiMock.getPaymentsReport.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      summary: { grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, refundCount: 0 },
      points: [],
      providerBreakdown: [],
      sourceBreakdown: [],
      insights: [],
      comparison: null,
    });
    adPulseApiMock.getCoreFunnelDashboard.mockResolvedValue({
      currency: 'USD',
      dateRange: { start: '2026-04-10', end: '2026-04-10' },
      comparisonRange: { start: '2026-04-09', end: '2026-04-09' },
      stages: [
        { key: 'spend', label: 'Ad Spend', type: 'money', value: 65, previousValue: 60, changePercent: 8.3, hasData: true, breakdown: [{ source: 'google', value: 65 }] },
        { key: 'intentSignals', label: 'Leads / Intent', type: 'count', value: 148, previousValue: 132, changePercent: 12.1, hasData: true, breakdown: [{ source: 'link_clicks', value: 148 }] },
        { key: 'payments', label: 'Payments Received', type: 'money', value: 150, previousValue: 120, changePercent: 25, hasData: true, breakdown: [{ source: 'stripe', value: 150 }] },
      ],
      timeseries: [{ date: '2026-04-10', spend: 65, leads: 148, audience: 0, payments: 150 }],
      ratios: { costPerIntentSignal: 0.44, netCashPerIntentSignal: 1.01, cashToSpend: 2.31 },
      insights: [],
    });
    adPulseApiMock.getMobileAttributionReport.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      summary: {
        installs: 24,
        cpi: 3.5,
        appRevenue: 140,
        installToPurchaseRate: 0.125,
        roas: 1.67,
        directMatchedInstalls: 18,
        weakMatchedInstalls: 4,
        unmatchedInstalls: 2,
      },
      timeline: [{ date: '2026-04-10', spend: 84, installs: 24, revenue: 140 }],
      campaigns: [{
        provider: 'appsflyer',
        mediaSource: 'Facebook Ads',
        campaignId: 'cmp-1',
        campaignName: 'Scale',
        installs: 20,
        sessions: 10,
        purchases: 2,
        subscriptions: 1,
        revenue: 120,
        matchedSpend: 70,
        cpi: 3.5,
        roas: 1.71,
        installToPurchaseRate: 0.15,
        matchStrength: 'direct',
      }],
      mediaSources: [{ mediaSource: 'Facebook Ads', installs: 20, purchases: 3, revenue: 120, matchedSpend: 70, cpi: 3.5, roas: 1.71 }],
      cohorts: [{ cohortDate: '2026-04-10', retentionDay: 1, mediaSource: 'Facebook Ads', campaignId: 'cmp-1', campaignName: 'Scale', installs: 20, purchasers: 3, revenue: 120, retentionRate: 0.45, ltv: 6 }],
      insights: [{ type: 'scale_candidate', tone: 'positive', title: 'A campaign looks ready to scale', description: 'Scale is generating positive ROAS.', evidence: {} }],
    });
    adPulseApiMock.getOrganicSocialReport.mockResolvedValue({
      dateFrom: '2026-04-10',
      dateTo: '2026-04-10',
      providers: [],
      rows: [],
      totals: {
        postsPublished: 0,
        repliesSent: 0,
        repliesReceived: 0,
        followerDelta: 0,
        followerCountEndOfPeriod: null,
        impressions: 0,
        views: 0,
        profileViews: 0,
        reach: 0,
        engagements: 0,
      },
    });
    adPulseApiMock.getAudienceGrowthVsSpend.mockResolvedValue({
      dateFrom: '2026-04-10',
      dateTo: '2026-04-10',
      audienceMetric: 'growth',
      currency: 'USD',
      series: [],
      sources: { spend: [], audience: [], payments: [] },
    });
    adPulseApiMock.getTelegramTrackingReport.mockResolvedValue({
      dateFrom: '2026-04-10',
      dateTo: '2026-04-10',
      currency: 'USD',
      summary: { newUsers: 0, newChannelSubscribers: 0, newBotUsers: 0, memberCountDelta: 0 },
      points: [],
      series: [],
      filters: { chats: [], sources: [], adPlatforms: [] },
    });
    adPulseApiMock.listChangeMarkers.mockResolvedValue([]);
    adPulseApiMock.listChangeMarkerCampaigns.mockResolvedValue([]);
    adPulseApiMock.getReportConfig.mockResolvedValue({
      id: 'cfg-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'daily',
      deliveryWeekday: 1,
      reportPeriod: 'yesterday',
      comparisonMode: 'previousPeriod',
      includedPlatforms: ['google'],
      includedAccountIds: [],
      deliveryChannels: ['email'],
      isEnabled: true,
    });
    adPulseApiMock.getReportTrend.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      points: [{ date: '2026-04-10', rows: [], summary: { spend: 65, revenue: 150, roas: 2.31, conversions: 12, impressions: 2100, clicks: 148, ctr: 7.05, cpc: 0.44, cpa: 5.42 } }],
      comparison: null,
    });
    adPulseApiMock.getReportHourly.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', currency: 'USD', cells: [], unsupportedPlatforms: [] });
    adPulseApiMock.getReportSummary.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', currency: 'USD', summary: { spend: 65, revenue: 150, roas: 2.31, conversions: 12, impressions: 2100, clicks: 148, ctr: 7.05, cpc: 0.44, cpa: 5.42 }, comparison: null });
    adPulseApiMock.getReportDistribution.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', currency: 'USD', spendByPlatform: [], spendByCampaign: [], revenueByCampaign: [], conversionsByCampaign: [] });
    adPulseApiMock.getReportConversionBreakdown.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', currency: 'USD', totalConversions: 0, totalConversionValue: 0, breakdownAvailability: 'unavailable', breakdownNotes: [], unsupportedPlatforms: [], partialPlatforms: [], rows: [] });
    adPulseApiMock.getReportBreakdown.mockResolvedValue({ rows: [], warnings: [] });
  });

  it('loads AppsFlyer attribution data on the Audience report tab', async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/app/reports/audience']}>
        <ReportsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getMobileAttributionReport).toHaveBeenCalledWith('token-1', {
        startDate: '2026-04-10',
        endDate: '2026-04-10',
        providers: ['appsflyer'],
      }, 'workspace-owner', expect.any(AbortSignal));
    });
    expect(screen.getByRole('heading', { name: 'Audience Impact' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mobile Attribution' })).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Expand Mobile Attribution' }));

    await waitFor(() => expect(screen.getByText('24')).toBeInTheDocument());
  });
});
