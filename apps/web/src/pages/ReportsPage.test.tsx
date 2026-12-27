import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from './AppLayout';
import { ReportsPage } from './ReportsPage';

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

function getReportsDateRangeTrigger() {
  return screen.getByRole('button', { name: /Global date range:/ });
}

function getMonthKeyFromLabel(label: string) {
  const [monthName, yearLabel] = label.split(' ');
  const monthIndex = monthNames.indexOf(monthName as typeof monthNames[number]);
  const year = Number(yearLabel);

  if (monthIndex < 0 || !Number.isFinite(year)) {
    throw new Error(`Unexpected date picker month label: ${label}`);
  }

  return year * 12 + monthIndex;
}

function getMonthKeyFromDateValue(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function getMonthLabelForDateValue(value: string) {
  return new Intl.DateTimeFormat('en-IE', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function getOpenDatePickerPopover() {
  const popover = screen.getByRole('button', { name: 'Apply' }).closest('.date-range-picker__popover');

  if (!popover) {
    throw new Error('Expected the report date picker popover to be open');
  }

  return popover as HTMLElement;
}

async function pickDateFromOpenRangePicker(user: ReturnType<typeof userEvent.setup>, value: string) {
  const targetMonthLabel = getMonthLabelForDateValue(value);
  const targetMonthKey = getMonthKeyFromDateValue(value);
  let attempts = 0;

  while (attempts < 24) {
    const popover = getOpenDatePickerPopover();
    const currentMonthLabel = within(popover).getByText(/^[A-Z][a-z]+ \d{4}$/).textContent || '';

    if (currentMonthLabel === targetMonthLabel) {
      break;
    }

    const currentMonthKey = getMonthKeyFromLabel(currentMonthLabel);
    await user.click(within(popover).getByRole('button', { name: currentMonthKey < targetMonthKey ? 'Next month' : 'Previous month' }));
    attempts += 1;
  }

  const popover = getOpenDatePickerPopover();
  const currentMonthLabel = within(popover).getByText(/^[A-Z][a-z]+ \d{4}$/).textContent || '';
  if (currentMonthLabel !== targetMonthLabel) {
    throw new Error(`Unable to navigate date picker to ${targetMonthLabel}`);
  }

  const dayLabel = new Intl.DateTimeFormat('en-IE', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
  await user.click(within(popover).getByRole('button', { name: new RegExp(`^${dayLabel}`) }));
}

async function chooseReportsDateRange(user: ReturnType<typeof userEvent.setup>, startDate: string, endDate: string) {
  await user.click(getReportsDateRangeTrigger());
  await pickDateFromOpenRangePicker(user, startDate);
  await pickDateFromOpenRangePicker(user, endDate);
  await user.click(screen.getByRole('button', { name: 'Apply' }));
}

function renderReportsPage(initialEntry = '/app/reports') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ReportHistoryControls />
      <Routes>
        <Route element={<AppLayout />} path="/app">
          <Route element={<ReportsPage />} path="reports" />
          <Route element={<ReportsPage />} path="reports/:tab" />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

function ReportHistoryControls() {
  const navigate = useNavigate();
  return <>
    <button onClick={() => void navigate('/app/reports/sales')}>Navigate to Sales</button>
    <button onClick={() => void navigate(-1)}>Browser back</button>
  </>;
}

const { adPulseApiMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getLatestReport: vi.fn(),
    getInsights: vi.fn(),
    listReportRuns: vi.fn(),
    getIntegrations: vi.fn(),
    getAudienceConnectionsOverview: vi.fn(),
    getOrganicSocialConnections: vi.fn(),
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
    getReportAdStatus: vi.fn().mockResolvedValue({ selectedAccountCount: 1, lastSyncedAt: null }),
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
  useAuth: () => ({
    token: 'token-1',
    user: {
      id: 'user-1',
      email: 'sample@example.com',
      name: 'Sample Person',
      preferredCurrency: 'USD',
    },
  }),
}));

vi.mock('../hooks/useIntegrationReconnectWarnings', () => ({
  useIntegrationReconnectWarnings: () => [],
}));

vi.mock('../context/WorkspaceContext', () => ({
  WorkspaceProvider: ({ children }: any) => children,
  useWorkspace: () => ({
    workspaces: [{
      id: 'workspace-owner',
      name: 'Owner Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
      canWrite: true,
    }],
    selectedWorkspace: {
      id: 'workspace-owner',
      name: 'Owner Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
      canWrite: true,
    },
    selectedWorkspaceId: 'workspace-owner',
    loading: false,
    error: null,
    canWrite: true,
    selectWorkspace: vi.fn(),
    refreshWorkspaces: vi.fn(),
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

describe('ReportsPage', () => {
  const reportRows = [
    { platform: 'google', accountId: '1', accountName: 'Search', campaignId: 'c-z', campaignName: 'Zulu', status: 'ACTIVE', spend: 40, impressions: 1000, clicks: 100, ctr: 10, cpc: 0.4, cpm: 40, conversions: 10, cpa: 4, revenue: 120, roas: 3, deltas: { spend: 20, roas: 10, ctr: 5 } },
    { platform: 'google', accountId: '1', accountName: 'Search', campaignId: 'c-a', campaignName: 'Alpha', status: 'PAUSED', spend: 20, impressions: 800, clicks: 40, ctr: 5, cpc: 0.5, cpm: 25, conversions: 2, cpa: 10, revenue: 30, roas: 1.5, deltas: { spend: -10, roas: -12, ctr: -2 } },
    { platform: 'meta', accountId: 'meta-1', accountName: 'Growth', campaignId: 'm-1', campaignName: 'Retargeting', status: 'ACTIVE', spend: 5, impressions: 300, clicks: 8, ctr: 2.67, cpc: 0.63, cpm: 16.67, conversions: 0, cpa: null, revenue: null, roas: 0, deltas: { spend: -100, roas: -100, ctr: -100 } },
  ] as const;

  const summary = { spend: 65, revenue: 150, roas: 2.31, conversions: 12, impressions: 2100, clicks: 148, ctr: 7.05, cpc: 0.44, cpa: 5.42 };
  const emptySummary = { spend: 0, revenue: 0, roas: 0, conversions: 0, impressions: 0, clicks: 0, ctr: 0, cpc: 0, cpa: null };

  const conversionBreakdown = {
    totalConversions: 12,
    totalConversionValue: 120,
    breakdownAvailability: 'available',
    breakdownNotes: [],
    unsupportedPlatforms: [],
    partialPlatforms: [],
    rows: [
      { platform: 'google', accountId: '1', accountName: 'Search', campaignId: 'c-z', campaignName: 'Zulu', status: 'ACTIVE', conversionKey: 'signup_success', conversionLabel: 'signup_success', sourceLabel: null, count: 10, value: 120, availability: 'full' },
      { platform: 'google', accountId: '1', accountName: 'Search', campaignId: 'c-a', campaignName: 'Alpha', status: 'PAUSED', conversionKey: 'signup_success', conversionLabel: 'signup_success', sourceLabel: null, count: 2, value: null, availability: 'full' },
    ],
  };

  const latestReport = {
    id: 'run-latest',
    createdAt: '2026-04-11T08:00:00.000Z',
    isMock: false,
    summary,
    conversionBreakdown,
    message: 'Latest report',
    rows: [...reportRows],
    issues: [{ type: 'bestRoas', label: 'Zulu leads ROAS at 3.0', campaignId: 'c-z' }],
    topCampaigns: [...reportRows],
    periodStart: '2026-04-10T00:00:00.000Z',
    periodEnd: '2026-04-10T23:59:59.999Z',
    comparisonStart: '2026-04-09T00:00:00.000Z',
    comparisonEnd: '2026-04-09T23:59:59.999Z',
  };

  function createCoreFunnelResponse(startDate = '2026-04-10', endDate = '2026-04-10') {
    return {
      currency: 'USD',
      dateRange: { start: startDate, end: endDate },
      comparisonRange: { start: '2026-04-09', end: '2026-04-09' },
      stages: [
        { key: 'spend', label: 'Ad Spend', type: 'money', value: 65, previousValue: 60, changePercent: 8.3, hasData: true, breakdown: [{ source: 'google', value: 65 }] },
        { key: 'intentSignals', label: 'Intent signals', type: 'count', value: 148, previousValue: 132, changePercent: 12.1, hasData: true, breakdown: [{ source: 'link_clicks', value: 148 }] },
        { key: 'audience', label: 'Audience / Growth', type: 'count', value: 12, previousValue: 8, changePercent: 50, hasData: true, breakdown: [{ source: 'instagram', value: 12 }] },
        { key: 'payments', label: 'Payments Received', type: 'money', value: 150, previousValue: 120, changePercent: 25, hasData: true, breakdown: [{ source: 'stripe', value: 150 }] },
      ],
      timeseries: [{ date: endDate, spend: 65, intentSignals: 148, audience: 12, payments: 150 }],
      ratios: { costPerIntentSignal: 0.44, netAudienceGrowthPerIntentSignal: 0.08, netCashPerIntentSignal: 1.01, cashToSpend: 2.31 },
      insights: [{ type: 'positive', message: 'Payments grew faster than spend.' }],
    };
  }

  function createTrendResponse(options: { startDate: string; endDate: string; includeComparison?: boolean }) {
    return {
      startDate: options.startDate,
      endDate: options.endDate,
      points: [{ date: options.endDate, rows: [...reportRows], summary }],
      comparison: options.includeComparison
        ? {
          startDate: '2026-04-09',
          endDate: '2026-04-09',
          points: [{ date: '2026-04-09', rows: [...reportRows], summary }],
        }
        : null,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    Object.values(adPulseApiMock).forEach((mock) => {
      mock.mockReset();
    });
    window.history.replaceState({}, '', '/app/reports');
    window.localStorage.clear();
    window.localStorage.setItem('ad-pulse-shared-date-range', JSON.stringify({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    }));

    adPulseApiMock.getLatestReport.mockResolvedValue(latestReport);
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
    adPulseApiMock.listReportRuns.mockResolvedValue([
      { id: 'run-latest', status: 'SUCCESS', createdAt: '2026-04-11T08:00:00.000Z', isMock: false, periodStart: latestReport.periodStart, periodEnd: latestReport.periodEnd, summary },
    ]);
    adPulseApiMock.getIntegrations.mockResolvedValue([
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['1'], accounts: [{ id: '1', externalAccountId: '1', name: 'Search', isSelected: true }] },
      { platform: 'meta', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['meta-1'], accounts: [{ id: 'meta-1', externalAccountId: 'meta-1', name: 'Growth', isSelected: true }] },
    ]);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValue({
      statuses: [],
      sources: [
        { id: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        { id: 'audience-2', provider: 'facebook_page', providerLabel: 'Facebook Pages', sourceId: 'page-1', sourceName: 'Brand page', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
      ],
    });
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValue({
      statuses: [],
      connections: [],
    });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValue({
      statuses: [
        { provider: 'stripe', label: 'Stripe', status: 'CONNECTED', isConfigured: true, accountName: 'Stripe', lastSyncedAt: null, connectedAt: null },
        { provider: 'wayforpay', label: 'WayForPay', status: 'CONNECTED', isConfigured: true, accountName: 'WayForPay', lastSyncedAt: null, connectedAt: null },
      ],
    });
    adPulseApiMock.getReportConfig.mockResolvedValue({
      id: 'cfg-1',
      timezone: 'UTC',
      deliveryTime: '08:00',
      deliveryCadence: 'daily',
      deliveryWeekday: 1,
      reportPeriod: 'yesterday',
      comparisonMode: 'previousPeriod',
      includedPlatforms: ['google', 'meta'],
      includedAccountIds: [],
      deliveryChannels: ['email'],
      isEnabled: true,
    });
    adPulseApiMock.getReportRun.mockResolvedValue(latestReport);
    adPulseApiMock.listChangeMarkers.mockResolvedValue([]);
    adPulseApiMock.listChangeMarkerCampaigns.mockResolvedValue([]);
    adPulseApiMock.createChangeMarker.mockResolvedValue({});
    adPulseApiMock.updateChangeMarker.mockResolvedValue({});
    adPulseApiMock.deleteChangeMarker.mockResolvedValue(undefined);
    adPulseApiMock.getCoreFunnelDashboard.mockImplementation((_token, options) => Promise.resolve(createCoreFunnelResponse(options.startDate, options.endDate)));
    adPulseApiMock.getReportTrend.mockImplementation((_token, options) => Promise.resolve(createTrendResponse(options)));
    adPulseApiMock.getReportSummary.mockImplementation((_token, options) => Promise.resolve({
      startDate: options.startDate,
      endDate: options.endDate,
      summary,
      comparison: options.includeComparison ? { startDate: '2026-04-09', endDate: '2026-04-09', summary, deltas: { spend: 0, revenue: 0, roas: 0, conversions: 0, cpa: 0, cpc: 0, ctr: 0, impressions: 0, clicks: 0 } } : null,
    }));
    adPulseApiMock.getReportDistribution.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      spendByPlatform: [{ platform: 'google', value: 60 }, { platform: 'meta', value: 5 }],
      spendByCampaign: reportRows.map((row) => ({ platform: row.platform, accountId: row.accountId, accountName: row.accountName, campaignId: row.campaignId, campaignName: row.campaignName, value: row.spend })),
      revenueByCampaign: reportRows.map((row) => ({ platform: row.platform, accountId: row.accountId, accountName: row.accountName, campaignId: row.campaignId, campaignName: row.campaignName, value: row.revenue ?? 0 })),
      conversionsByCampaign: reportRows.map((row) => ({ platform: row.platform, accountId: row.accountId, accountName: row.accountName, campaignId: row.campaignId, campaignName: row.campaignName, value: row.conversions ?? 0 })),
    });
    adPulseApiMock.getReportConversionBreakdown.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', currency: 'USD', ...conversionBreakdown });
    adPulseApiMock.getReportHourly.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', cells: [{ dayOfWeek: 4, dayLabel: 'Thu', hour: 14, rows: [...reportRows], summary }], unsupportedPlatforms: [] });
    adPulseApiMock.getReportBreakdown.mockResolvedValue({ startDate: '2026-04-10', endDate: '2026-04-10', rows: [] });
    adPulseApiMock.getPaymentsReport.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      summary: { grossReceived: 200, refunds: 20, netReceived: 180, paymentCount: 3, refundCount: 1 },
      points: [],
      providerBreakdown: [],
      sourceBreakdown: [],
      insights: [],
      comparison: null,
    });
    adPulseApiMock.getAudienceGrowthVsSpend.mockResolvedValue({
      dateFrom: '2026-04-10',
      dateTo: '2026-04-10',
      audienceMetric: 'growth',
      currency: 'USD',
      series: [],
      sources: {
        spend: [],
        audience: [
          { selectionId: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
          { selectionId: 'audience-2', provider: 'facebook_page', providerLabel: 'Facebook Pages', sourceId: 'page-1', sourceName: 'Brand page', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        ],
        selectedAudience: [
          { selectionId: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
          { selectionId: 'audience-2', provider: 'facebook_page', providerLabel: 'Facebook Pages', sourceId: 'page-1', sourceName: 'Brand page', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        ],
        payments: [],
      },
    });
    adPulseApiMock.getMobileAttributionReport.mockResolvedValue({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
      currency: 'USD',
      summary: { installs: 0, cpi: null, appRevenue: 0, installToPurchaseRate: null, roas: null, directMatchedInstalls: 0, weakMatchedInstalls: 0, unmatchedInstalls: 0 },
      timeline: [],
      campaigns: [],
      mediaSources: [],
      cohorts: [],
      insights: [],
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
    adPulseApiMock.getTelegramTrackingReport.mockResolvedValue({
      dateFrom: '2026-04-10',
      dateTo: '2026-04-10',
      currency: 'USD',
      summary: { newUsers: 0, newChannelSubscribers: 0, newBotUsers: 0, memberCountDelta: 0 },
      points: [],
      series: [],
      filters: { chats: [], sources: [], adPlatforms: [] },
    });
    adPulseApiMock.previewReport.mockResolvedValue(latestReport);
    adPulseApiMock.sendReportNow.mockImplementation((_token, options) => Promise.resolve({
      ...latestReport,
      id: 'run-send',
      createdAt: '2026-04-11T10:00:00.000Z',
      periodStart: `${options.startDate}T00:00:00.000Z`,
      periodEnd: `${options.endDate}T23:59:59.999Z`,
    }));
    adPulseApiMock.resendLatestReport.mockResolvedValue({ runId: 'run-latest', deliveredChannels: ['email'], message: 'Latest report' });
    adPulseApiMock.downloadReportCsv.mockResolvedValue(undefined);
  });

  it('renders the redesigned reports dashboard from the real page container data flow', async () => {
    const user = userEvent.setup();
    renderReportsPage('/app/reports/business');

    expect(await screen.findByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();
    expect(screen.getByText('Compare spend, audience signals, and first-party revenue over time.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Directional View' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Main Trend' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Business', current: 'page' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Global date range: 10 Apr/ })).toBeInTheDocument();
    expect(screen.getByText('Owner Workspace')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    expect(within(accountMenu).getByText('sample@example.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ads: All ad accounts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Audience: All audience sources' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Payments: All payment providers' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'All new follows' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Net-positive follows' })).not.toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Attribution model' })).toBeInTheDocument();
    expect(screen.getByText('Total Spend')).toBeInTheDocument();
    expect(screen.getByText('Net Received')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Normalize series' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Compare with previous period' })).toBeInTheDocument();
    await waitFor(() => expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledTimes(2));
    expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledWith('token-1', expect.objectContaining({ audienceScopeMode: 'all', dateFrom: '2026-04-10', dateTo: '2026-04-10' }), 'workspace-owner', expect.any(AbortSignal));
    expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledWith('token-1', expect.objectContaining({ audienceScopeMode: 'all', dateFrom: '2026-04-09', dateTo: '2026-04-09' }), 'workspace-owner', expect.any(AbortSignal));
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenCalledTimes(2);
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenCalledWith('token-1', expect.objectContaining({ startDate: '2026-04-10', endDate: '2026-04-10' }), 'workspace-owner', expect.any(AbortSignal));
    expect(adPulseApiMock.getPaymentsReport).toHaveBeenCalledWith('token-1', expect.objectContaining({ startDate: '2026-04-09', endDate: '2026-04-09' }), 'workspace-owner', expect.any(AbortSignal));
    expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalledWith('token-1', expect.objectContaining({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    }), 'workspace-owner', expect.any(AbortSignal));
    expect(adPulseApiMock.getMobileAttributionReport).not.toHaveBeenCalled();
    expect(adPulseApiMock.getTelegramTrackingReport).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportConversionBreakdown).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportHourly).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportSummary).not.toHaveBeenCalled();
    expect(adPulseApiMock.getReportDistribution).not.toHaveBeenCalled();
  });

  it('applies multi-select report scope from the account menu', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getIntegrations.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['1'], accounts: [{ id: '1', externalAccountId: '1', name: 'Search', isSelected: true }] },
      { platform: 'meta', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['meta-1'], accounts: [{ id: 'meta-1', externalAccountId: 'meta-1', name: 'Growth', isSelected: true }] },
      { platform: 'linkedin', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['li-1'], accounts: [{ id: 'li-1', externalAccountId: 'li-1', name: 'Dormant', isSelected: true }] },
    ]);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce({
      statuses: [],
      sources: [
        { id: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        { id: 'audience-2', provider: 'facebook_page', providerLabel: 'Facebook Pages', sourceId: 'page-1', sourceName: 'Brand page', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        { id: 'audience-3', provider: 'discord', providerLabel: 'Discord', sourceId: 'discord-1', sourceName: 'Discord community', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
      ],
    });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValueOnce({
      statuses: [
        { provider: 'stripe', label: 'Stripe', status: 'CONNECTED', isConfigured: true, accountName: 'Stripe', lastSyncedAt: null, connectedAt: null },
        { provider: 'wayforpay', label: 'WayForPay', status: 'CONNECTED', isConfigured: true, accountName: 'WayForPay', lastSyncedAt: null, connectedAt: null },
        { provider: 'shopify', label: 'Shopify', status: 'CONNECTED', isConfigured: true, accountName: 'Shopify', lastSyncedAt: null, connectedAt: null },
      ],
    });

    renderReportsPage('/app/reports/business');

    expect(await screen.findByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    await user.click(screen.getByRole('button', { name: 'Ads: All ad accounts' }));
    await user.click(screen.getByRole('checkbox', { name: /Dormant/ }));
    fireEvent.mouseDown(document.body);
    await user.click(screen.getByRole('button', { name: 'Audience: All audience sources' }));
    await user.click(screen.getByRole('checkbox', { name: /Discord community/ }));
    fireEvent.mouseDown(document.body);
    await user.click(screen.getByRole('button', { name: 'Payments: All payment providers' }));
    await user.click(screen.getByRole('checkbox', { name: /Shopify/ }));

    expect(await screen.findByRole('button', { name: 'Ads: 2 accounts selected' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Audience: 2 sources selected' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Payments: 2 providers selected' })).toBeInTheDocument();
    await waitFor(() => {
      expect(adPulseApiMock.getReportTrend).toHaveBeenCalledWith('token-1', expect.objectContaining({
        accountIds: ['1', 'meta-1'],
        accountScopeKeys: ['google:1', 'meta:meta-1'],
        platforms: ['google', 'meta'],
      }), 'workspace-owner', expect.any(AbortSignal));
      expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledWith('token-1', expect.objectContaining({
        audienceProviders: expect.arrayContaining(['instagram', 'facebook_page']),
        audienceSourceIds: expect.arrayContaining(['audience-1', 'audience-2']),
        paymentProviders: ['stripe', 'wayforpay'],
      }), 'workspace-owner', expect.any(AbortSignal));
      expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalledWith('token-1', expect.objectContaining({
        accountIds: ['1', 'meta-1'],
        accountScopeKeys: ['google:1', 'meta:meta-1'],
        audienceProviders: expect.arrayContaining(['instagram', 'facebook_page']),
        audienceSourceIds: expect.arrayContaining(['audience-1', 'audience-2']),
        paymentProviders: ['stripe', 'wayforpay'],
        platforms: ['google', 'meta'],
      }), 'workspace-owner', expect.any(AbortSignal));
    });
  });

  it('maps selected Meta audience sources to organic social report source ids', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce({
      statuses: [],
      sources: [
        { id: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        { id: 'audience-2', provider: 'facebook_page', providerLabel: 'Facebook Pages', sourceId: 'page-1', sourceName: 'Brand page', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        { id: 'audience-3', provider: 'discord', providerLabel: 'Discord', sourceId: 'discord-1', sourceName: 'Discord community', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
      ],
    });

    renderReportsPage('/app/reports/audience');

    await user.click(await screen.findByRole('button', { name: 'Open account menu' }));
    await user.click(screen.getByRole('button', { name: 'Audience: All audience sources' }));
    await user.click(screen.getByRole('checkbox', { name: /Discord community/ }));

    await waitFor(() => expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenCalledWith('token-1', expect.objectContaining({
      providers: expect.arrayContaining(['instagram', 'facebook_page']),
      sourceKeys: expect.arrayContaining(['instagram:ig-1', 'facebook_page:page-1']),
      sourceIds: expect.arrayContaining(['ig-1', 'page-1']),
    }), 'workspace-owner', expect.any(AbortSignal)));
    expect(adPulseApiMock.getOrganicSocialReport).not.toHaveBeenCalledWith('token-1', expect.objectContaining({
      sourceIds: expect.arrayContaining(['audience-1', 'audience-2']),
    }), 'workspace-owner', expect.any(AbortSignal));
  });

  it('maps selected direct organic social sources without sending prefixed ids to funnel reports', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValueOnce({
      statuses: [{
        provider: 'x',
        label: 'X',
        status: 'CONNECTED',
        isConfigured: true,
        connectedAccountCount: 1,
        lastSyncedAt: null,
        requiredScopes: ['tweet.read', 'users.read', 'offline.access'],
      }],
      connections: [{
        id: 'x-connection-1',
        provider: 'x',
        providerLabel: 'X',
        externalAccountId: 'x-user-1',
        externalAccountName: '@xbrand',
        status: 'CONNECTED',
        lastSyncedAt: null,
        metadata: null,
      }],
    });

    renderReportsPage('/app/reports/audience');

    await user.click(await screen.findByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    await user.click(within(accountMenu).getByRole('button', { name: 'Audience: All audience sources' }));
    await user.click(within(accountMenu).getByRole('checkbox', { name: /@brand/ }));
    const audienceGrowthCallCountBeforeDirectOnly = adPulseApiMock.getAudienceGrowthVsSpend.mock.calls.length;
    const coreFunnelCallCountBeforeDirectOnly = adPulseApiMock.getCoreFunnelDashboard.mock.calls.length;
    await user.click(within(accountMenu).getByRole('checkbox', { name: /Brand page/ }));

    await waitFor(() => expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenCalledWith('token-1', expect.objectContaining({
      providers: ['x'],
      sourceKeys: ['x:x-user-1'],
      sourceIds: ['x-user-1'],
    }), 'workspace-owner', expect.any(AbortSignal)));
    expect(adPulseApiMock.getAudienceGrowthVsSpend.mock.calls.some(([, options]) => (
      (options.audienceSourceIds || []).some((sourceId: string) => sourceId.startsWith('organic-social:'))
    ))).toBe(false);
    expect(adPulseApiMock.getCoreFunnelDashboard.mock.calls.some(([, options]) => (
      (options.audienceSourceIds || []).some((sourceId: string) => sourceId.startsWith('organic-social:'))
    ))).toBe(false);
    expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledTimes(audienceGrowthCallCountBeforeDirectOnly);
    expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalledTimes(coreFunnelCallCountBeforeDirectOnly);
  });

  it('does not fall back to all organic social sources when the audience source filter excludes organic sources', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValueOnce({
      statuses: [],
      sources: [
        { id: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        { id: 'audience-2', provider: 'facebook_page', providerLabel: 'Facebook Pages', sourceId: 'page-1', sourceName: 'Brand page', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
        { id: 'audience-3', provider: 'discord', providerLabel: 'Discord', sourceId: 'discord-1', sourceName: 'Discord community', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
      ],
    });

    renderReportsPage('/app/reports/audience');

    await waitFor(() => expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenCalled());
    await user.click(await screen.findByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    await user.click(within(accountMenu).getByRole('button', { name: 'Audience: All audience sources' }));
    await user.click(within(accountMenu).getByRole('checkbox', { name: /@brand/ }));
    await waitFor(() => expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenCalledWith('token-1', expect.objectContaining({
      providers: ['facebook_page'],
      sourceIds: ['page-1'],
    }), 'workspace-owner', expect.any(AbortSignal)));
    const organicCallCountBeforeExcludingOrganic = adPulseApiMock.getOrganicSocialReport.mock.calls.length;

    await user.click(within(accountMenu).getByRole('checkbox', { name: /Brand page/ }));

    await waitFor(() => expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledWith('token-1', expect.objectContaining({
      audienceSourceIds: ['audience-3'],
    }), 'workspace-owner', expect.any(AbortSignal)));
    expect(adPulseApiMock.getOrganicSocialReport).toHaveBeenCalledTimes(organicCallCountBeforeExcludingOrganic);
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    await user.click(screen.getByRole('button', { name: 'Expand Audience channels' }));
    expect(await screen.findByText('No audience channel metrics were synced for this range yet.')).toBeInTheDocument();
    expect(screen.queryByText('Select a valid date range to inspect audience channel metrics.')).not.toBeInTheDocument();
  });

  it('requests all audience source totals when clearing the audience source filter', async () => {
    const user = userEvent.setup();
    renderReportsPage('/app/reports/business');

    expect(await screen.findByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    const accountMenu = screen.getByRole('dialog', { name: 'Account menu' });
    await user.click(within(accountMenu).getByRole('button', { name: 'Audience: All audience sources' }));
    await user.click(within(accountMenu).getByRole('checkbox', { name: /Brand page/ }));
    expect(await within(accountMenu).findByRole('button', { name: 'Audience: 1 source selected' })).toBeInTheDocument();

    await user.click(within(accountMenu).getByRole('button', { name: 'Select all' }));

    await waitFor(() => expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledWith('token-1', expect.objectContaining({
      audienceProviders: [],
      audienceScopeMode: 'all',
      audienceSourceIds: [],
    }), 'workspace-owner', expect.any(AbortSignal)));
  });

  it('keeps connected ad accounts available even when they have no current campaign rows', async () => {
    adPulseApiMock.getIntegrations.mockResolvedValueOnce([
      { platform: 'google', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['1'], accounts: [{ id: '1', externalAccountId: '1', name: 'Search', isSelected: true }] },
      { platform: 'meta', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['meta-1'], accounts: [{ id: 'meta-1', externalAccountId: 'meta-1', name: 'Growth', isSelected: true }] },
      { platform: 'linkedin', status: 'CONNECTED', accountCount: 1, selectedAccountIds: ['li-1'], accounts: [{ id: 'li-1', externalAccountId: 'li-1', name: 'Dormant', isSelected: true }] },
    ]);

    renderReportsPage('/app/reports/ads');

    expect(await screen.findByRole('heading', { name: 'Campaign leaderboard' })).toBeInTheDocument();
    const accountFilter = screen.getByRole('combobox', { name: 'Account filter' });
    expect(within(accountFilter).getByRole('option', { name: 'Dormant (LinkedIn)' })).toHaveValue('linkedin:li-1');
  });

  it('loads core funnel data for Ads flow and shows a skeleton while it is pending', async () => {
    let resolveCoreFunnel!: (value: ReturnType<typeof createCoreFunnelResponse>) => void;
    adPulseApiMock.getCoreFunnelDashboard.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCoreFunnel = resolve;
    }));

    renderReportsPage('/app/reports/ads');

    expect(await screen.findByRole('heading', { name: 'Flow Overview' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading flow' })).toBeInTheDocument();
    expect(screen.queryByText('Connect campaign, channel, and payment sources to see your flow.')).not.toBeInTheDocument();
    await waitFor(() => expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalledWith('token-1', expect.objectContaining({
      startDate: '2026-04-10',
      endDate: '2026-04-10',
    }), 'workspace-owner', expect.any(AbortSignal)));

    resolveCoreFunnel(createCoreFunnelResponse());
    expect(await screen.findByText(/Showing .*campaign/)).toBeInTheDocument();
  });

  it('applies the report header date range to live report and funnel requests', async () => {
    const user = userEvent.setup();
    renderReportsPage('/app/reports/business');

    expect(await screen.findByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();

    await chooseReportsDateRange(user, '2026-04-08', '2026-04-10');

    await waitFor(() => {
      expect(adPulseApiMock.getReportTrend).toHaveBeenCalledWith('token-1', expect.objectContaining({
        startDate: '2026-04-08',
        endDate: '2026-04-10',
        includeComparison: true,
      }), 'workspace-owner', expect.any(AbortSignal));
    });
    await waitFor(() => {
      expect(adPulseApiMock.getAudienceGrowthVsSpend).toHaveBeenCalledWith('token-1', expect.objectContaining({
        dateFrom: '2026-04-08',
        dateTo: '2026-04-10',
      }), 'workspace-owner', expect.any(AbortSignal));
      expect(adPulseApiMock.getPaymentsReport).toHaveBeenCalledWith('token-1', expect.objectContaining({
        startDate: '2026-04-08',
        endDate: '2026-04-10',
      }), 'workspace-owner', expect.any(AbortSignal));
      expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalledWith('token-1', expect.objectContaining({
        startDate: '2026-04-08',
        endDate: '2026-04-10',
      }), 'workspace-owner', expect.any(AbortSignal));
    });
    expect(window.localStorage.getItem('ad-pulse-shared-date-range')).toContain('2026-04-08');
  });

  it('applies the global audience basis switch to report calculations and URL state', async () => {
    const user = userEvent.setup();
    renderReportsPage('/app/reports/business');

    expect(await screen.findByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open account menu' }));
    expect(screen.getByRole('radio', { name: 'All new follows' })).toBeChecked();
    expect(screen.getByText('Cost per new audience member')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Net-positive follows' }));

    await waitFor(() => expect(screen.getByRole('radio', { name: 'Net-positive follows' })).toBeChecked());
    expect(await screen.findByText('Cost per unit of net audience growth')).toBeInTheDocument();
    await waitFor(() => expect(window.localStorage.getItem('ad-pulse-audience-calculation-mode')).toBe('"net_growth"'));
    await waitFor(() => expect(window.location.search).toContain('audienceCalc=net_growth'));
  });

  it('loads a separate last-month trend for General key metrics when the comparison fits', async () => {
    renderReportsPage('/app/reports/general');

    expect(await screen.findByRole('heading', { name: 'Key metrics' })).toBeInTheDocument();

    await waitFor(() => {
      expect(adPulseApiMock.getReportTrend).toHaveBeenCalledWith('token-1', expect.objectContaining({
        startDate: '2026-03-12',
        endDate: '2026-04-10',
      }), 'workspace-owner', expect.any(AbortSignal));
      expect(adPulseApiMock.getCoreFunnelDashboard).toHaveBeenCalledWith('token-1', expect.objectContaining({
        startDate: '2026-03-12',
        endDate: '2026-04-10',
        comparisonMode: 'previousPeriod',
      }), 'workspace-owner', expect.any(AbortSignal));
    });
  });

  it.each([
    // General also loads the last month for its key metric charts.
    ['general', { getCoreFunnelDashboard: 2, getReportConversionBreakdown: 1, getReportTrend: 2 }],
    ['business', { getCoreFunnelDashboard: 1, getAudienceGrowthVsSpend: 2, getPaymentsReport: 2, getReportTrend: 1 }],
    ['ads', { getCoreFunnelDashboard: 1, getReportConversionBreakdown: 1, getReportHourly: 1, getPaymentsReport: 1, getReportTrend: 1 }],
    ['sales', { getPaymentsReport: 2, getReportAdStatus: 1 }],
    ['reports', { getReportAdStatus: 1, listReportRuns: 1 }],
  ])('loads only the reports the %s tab shows', async (tab, expected) => {
    renderReportsPage(`/app/reports/${tab}`);
    await waitFor(() => {
      for (const [name, count] of Object.entries(expected)) {
        expect(adPulseApiMock[name as keyof typeof adPulseApiMock]).toHaveBeenCalledTimes(count!);
      }
    });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });

    const requests = Object.fromEntries([
      'getAudienceGrowthVsSpend', 'getCoreFunnelDashboard', 'getInsights', 'getMobileAttributionReport', 'getOrganicSocialReport',
      'getPaymentsReport', 'getReportAdStatus', 'getLatestReport', 'getReportConversionBreakdown', 'getReportHourly', 'getReportTrend', 'getTelegramTrackingReport', 'listReportRuns',
    ].map((name) => [name, adPulseApiMock[name as keyof typeof adPulseApiMock].mock.calls.length]).filter(([, count]) => count));
    expect(requests).toEqual(expected);
  });

  it('toggles the visible Spend sort when the stored metric is unavailable', async () => {
    window.localStorage.setItem('ad-pulse-reports-view', JSON.stringify({
      sortColumn: 'instagramFollows', sortDirection: 'desc',
    }));
    renderReportsPage('/app/reports/ads');

    const spend = await screen.findByRole('columnheader', { name: 'Spend' });
    expect(spend).toHaveAttribute('aria-sort', 'descending');
    await userEvent.setup().click(within(spend).getByRole('button', { name: 'Spend' }));
    expect(spend).toHaveAttribute('aria-sort', 'ascending');
  });

  it('cancels the Ads trend on Sales and restores the date scope on back navigation', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getReportTrend.mockImplementation(() => new Promise(() => {}));
    renderReportsPage('/app/reports/ads');

    await waitFor(() => expect(adPulseApiMock.getReportTrend).toHaveBeenCalledTimes(1));
    const firstSignal: AbortSignal = adPulseApiMock.getReportTrend.mock.calls[0][3];
    await user.click(screen.getByRole('button', { name: 'Navigate to Sales' }));
    await waitFor(() => expect(firstSignal.aborted).toBe(true));
    expect(adPulseApiMock.getReportTrend).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Browser back' }));
    await waitFor(() => expect(adPulseApiMock.getReportTrend).toHaveBeenCalledTimes(2));
    expect(adPulseApiMock.getReportTrend).toHaveBeenLastCalledWith('token-1',
      expect.objectContaining({ startDate: '2026-04-10', endDate: '2026-04-10' }), 'workspace-owner', expect.any(AbortSignal));
  });

  it('sends the current report range from the redesigned primary action', async () => {
    const user = userEvent.setup();
    renderReportsPage('/app/reports/business');

    expect(await screen.findByRole('heading', { name: 'Main Trend' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send report now' }));

    await waitFor(() => {
      expect(adPulseApiMock.sendReportNow).toHaveBeenCalledWith('token-1', {
        startDate: '2026-04-10',
        endDate: '2026-04-10',
      }, 'workspace-owner');
    });
    expect(await screen.findByText('Report sent.')).toBeInTheDocument();
  });

  it('shows honest degraded states when live trend data is unavailable', async () => {
    adPulseApiMock.getLatestReport.mockResolvedValueOnce({
      ...latestReport,
      summary: emptySummary,
      rows: [],
      topCampaigns: [],
      conversionBreakdown: { ...conversionBreakdown, totalConversions: 0, totalConversionValue: 0, rows: [] },
    });
    adPulseApiMock.getCoreFunnelDashboard.mockRejectedValueOnce(new Error('backend unavailable'));
    adPulseApiMock.getReportTrend.mockResolvedValueOnce({ startDate: '2026-04-10', endDate: '2026-04-10', points: [], comparison: null });
    adPulseApiMock.getReportSummary.mockResolvedValueOnce({ startDate: '2026-04-10', endDate: '2026-04-10', summary: emptySummary, comparison: null });
    adPulseApiMock.getReportDistribution.mockResolvedValueOnce({ startDate: '2026-04-10', endDate: '2026-04-10', spendByPlatform: [], spendByCampaign: [], revenueByCampaign: [], conversionsByCampaign: [] });
    adPulseApiMock.getReportConversionBreakdown.mockResolvedValueOnce({ startDate: '2026-04-10', endDate: '2026-04-10', currency: 'USD', ...conversionBreakdown, totalConversions: 0, totalConversionValue: 0, rows: [] });

    renderReportsPage('/app/reports/business');

    expect(await screen.findByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();
    expect((await screen.findAllByText('No time-series data for the selected range yet.')).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Directional View' })).toBeInTheDocument();
  });
});
