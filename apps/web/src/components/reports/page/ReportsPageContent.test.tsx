import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ReportsPageContent } from './ReportsPageContent';
import type { ReportsPageData } from './ReportsPageContent.types';
import type { ReportChartChangeMarkerGroup } from '../../../lib/changeMarkers';
import type { CampaignRow, ChangeMarker, CoreFunnelDashboardResponse, InsightsResponse } from '../../../lib/types';

const campaignRows: CampaignRow[] = [
  {
    platform: 'google',
    accountId: 'account-1',
    accountName: 'Search Account',
    campaignId: 'campaign-1',
    campaignName: 'Alpha Search',
    status: 'ACTIVE',
    spend: 120,
    impressions: 12000,
    clicks: 600,
    ctr: 5,
    cpc: 0.2,
    cpm: 10,
    conversions: 42,
    cpa: 2.86,
    instagramProfileVisits: 320,
    costPerInstagramProfileVisit: 0.38,
    revenue: 240,
    roas: 2,
    deltas: { spend: 12, revenue: 25, impressions: 18, clicks: 9, ctr: 4, cpc: -7, cpm: -3, cpa: -9, roas: 8, conversions: 5, instagramProfileVisits: 25, costPerInstagramProfileVisit: -10 },
  },
  {
    platform: 'meta',
    accountId: 'account-2',
    accountName: 'Social Account',
    campaignId: 'campaign-2',
    campaignName: 'Beta Social',
    status: 'ACTIVE',
    spend: 80,
    impressions: 8000,
    clicks: 320,
    ctr: 4,
    cpc: 0.25,
    cpm: 10,
    conversions: 12,
    cpa: 6.67,
    instagramProfileVisits: 120,
    costPerInstagramProfileVisit: 0.67,
    revenue: 40,
    roas: 0.5,
    deltas: { spend: -4, revenue: -15, impressions: -20, clicks: -16, ctr: -6, cpc: 8, cpm: 2, cpa: 11, roas: -18, conversions: -8, instagramProfileVisits: -12, costPerInstagramProfileVisit: 14 },
  },
];

function buildCampaignRows(count: number): CampaignRow[] {
  return Array.from({ length: count }, (_, index) => {
    const base = campaignRows[index % campaignRows.length];
    const number = index + 1;

    return {
      ...base,
      accountId: `account-${number}`,
      campaignId: `campaign-${number}`,
      campaignName: `Campaign ${number}`,
      platform: index % 2 === 0 ? 'google' : 'meta',
      spend: 200 - index,
      revenue: 100 + index,
      conversions: 20 + index,
      roas: 1 + index / 10,
      impressions: 10000 + index * 100,
      clicks: 500 + index * 10,
    };
  });
}

const coreFunnelResponse: CoreFunnelDashboardResponse = {
  currency: 'EUR',
  dateRange: { start: '2026-04-23', end: '2026-04-27' },
  comparisonRange: { start: '2026-04-18', end: '2026-04-22' },
  stages: [
    { key: 'spend', label: 'Ad Spend', type: 'money', value: 200, previousValue: 160, changePercent: 25, hasData: true, breakdown: [{ source: 'google', value: 120 }, { source: 'meta', value: 80 }] },
    { key: 'intentSignals', label: 'Intent signals', type: 'count', value: 54, previousValue: 40, changePercent: 35, hasData: true, breakdown: [{ source: 'link_clicks', value: 54 }] },
    { key: 'audience', label: 'Audience / Growth', type: 'count', value: 18, previousValue: 9, changePercent: 100, hasData: true, breakdown: [{ source: 'instagram', value: 18 }] },
    { key: 'payments', label: 'Payments Received', type: 'money', value: 280, previousValue: 120, changePercent: 133.3, hasData: true, breakdown: [{ source: 'stripe', value: 280 }] },
  ],
  timeseries: [
    { date: '2026-04-23', spend: 40, intentSignals: 10, audience: 2, payments: 20, netCashPerIntentSignal: 2 },
    { date: '2026-04-24', spend: 160, intentSignals: 44, audience: 16, payments: 260, netCashPerIntentSignal: 260 / 44 },
  ],
  ratios: { costPerIntentSignal: 3.7, netAudienceGrowthPerIntentSignal: 0.33, netCashPerIntentSignal: 280 / 54, netCashPerNetAudienceGrowth: 280 / 18, cashToSpend: 1.4 },
  insights: [],
};

const funnelImpactResponse = {
  dateRange: { start: '2026-04-23', end: '2026-04-27' },
  totals: {
    spend: 174.49,
    newAudience: 15,
    audienceLoss: 27,
    netAudienceChange: -12,
    paymentsCount: 2,
    uniquePayers: 2,
    grossRevenue: 210,
    refunds: 16.7,
    netRevenue: 193.3,
    cashToSpend: 1.108,
    costPerAudienceMember: 11.63,
    costPerPayer: 87.25,
  },
  daily: [
    { date: '2026-04-23', spend: 40, newAudience: 4, audienceLoss: 2, netAudienceChange: 2, audienceTotal: 1200, paymentsCount: 1, grossRevenue: 60, refunds: 0, netRevenue: 60, currency: 'EUR' },
    { date: '2026-04-24', spend: 134.49, newAudience: 11, audienceLoss: 25, netAudienceChange: -14, audienceTotal: 1186, paymentsCount: 1, grossRevenue: 150, refunds: 16.7, netRevenue: 133.3, currency: 'EUR' },
  ],
  lagAnalysis: [],
  dataQuality: { hasSpend: true, hasAudience: true, hasPayments: true, overlappingDays: 2, confidence: 'low' as const, attributionConfidence: 'directional' as const, notes: [] },
};

const paybackSignalMetrics = {
  totalSpend: 174.49,
  newAudience: 15,
  audienceLoss: 27,
  netAudienceChange: -12,
  paymentsCount: 2,
  netRevenue: 193.3,
  costPerProfileVisit: null,
  costPerNewAudienceMember: 11.63,
  audienceChurnRate: 1.8,
  directionalRevenuePerAudienceMember: 12.89,
  paybackRatio: 1.11,
  delayedPaymentSignal: null,
};

const paymentsReportResponse = {
  startDate: '2026-04-23',
  endDate: '2026-04-27',
  currency: 'EUR',
  summary: {
    grossReceived: 210,
    refunds: 16.7,
    netReceived: 193.3,
    paymentCount: 2,
    uniquePayerCount: 2,
    refundCount: 1,
  },
  points: [
    { date: '2026-04-23', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, refundCount: 0 },
    { date: '2026-04-24', grossReceived: 100.52, refunds: 0, netReceived: 100.52, paymentCount: 1, uniquePayerCount: 1, refundCount: 0 },
    { date: '2026-04-27', grossReceived: 109.48, refunds: 16.7, netReceived: 92.78, paymentCount: 1, uniquePayerCount: 1, refundCount: 1 },
  ],
  providerBreakdown: [
    { label: 'WayForPay', sourceType: 'provider', grossReceived: 210, refunds: 16.7, netReceived: 193.3, paymentCount: 2, uniquePayerCount: 2, refundCount: 1 },
  ],
  sourceBreakdown: [
    { label: 'applePay', sourceType: 'payment_system', grossReceived: 100.52, refunds: 0, netReceived: 100.52, paymentCount: 1, uniquePayerCount: 1, refundCount: 0 },
    { label: 'googlePay', sourceType: 'payment_system', grossReceived: 109.48, refunds: 16.7, netReceived: 92.78, paymentCount: 1, uniquePayerCount: 1, refundCount: 1 },
  ],
  insights: [{ type: 'payment_drop' as const, tone: 'warning' as const, title: 'Payments slowed down', description: 'Net received dropped over the selected range.' }],
  comparison: null,
};

const groupedCurrentTrend = [
  {
    key: '2026-04-23',
    label: 'Apr 23',
    startDate: '2026-04-23',
    endDate: '2026-04-23',
    rows: [campaignRows[0]],
    summary: { spend: 40, revenue: 60, roas: 1.5, conversions: 42, impressions: 12000, clicks: 600, ctr: 5, cpc: 0.2, cpm: 10, cpa: 2.86 },
  },
  {
    key: '2026-04-24',
    label: 'Apr 24',
    startDate: '2026-04-24',
    endDate: '2026-04-24',
    rows: campaignRows,
    summary: { spend: 160, revenue: 220, roas: 1.38, conversions: 54, impressions: 20000, clicks: 920, ctr: 4.6, cpc: 0.17, cpm: 8, cpa: 2.96 },
  },
];

const groupedPreviousTrend = [
  {
    key: '2026-04-21',
    label: 'Apr 21',
    startDate: '2026-04-21',
    endDate: '2026-04-21',
    rows: [],
    summary: { spend: 25, revenue: 30, roas: 1.2, conversions: 20, impressions: 9000, clicks: 380, ctr: 4.22, cpc: 0.07, cpm: 2.78, cpa: 1.25 },
  },
  {
    key: '2026-04-22',
    label: 'Apr 22',
    startDate: '2026-04-22',
    endDate: '2026-04-22',
    rows: [],
    summary: { spend: 35, revenue: 45, roas: 1.29, conversions: 24, impressions: 10000, clicks: 440, ctr: 4.4, cpc: 0.08, cpm: 3.5, cpa: 1.46 },
  },
];

const hourlyCell = {
  dayOfWeek: 1,
  dayLabel: 'Mon',
  hour: 9,
  rows: [],
  summary: { spend: 80, revenue: 120, roas: 1.5, conversions: 14, impressions: 4000, clicks: 220, ctr: 5.5, cpc: 0.36, cpm: 20, cpa: 5.71 },
};

const triageOptions = [
  { value: 'all', label: 'All groups' },
  { value: 'fixNow', label: 'Fix now' },
  { value: 'watch', label: 'Watch' },
  { value: 'scalingCandidates', label: 'Scaling candidates' },
  { value: 'stable', label: 'Stable' },
  { value: 'unproven', label: 'Unproven' },
];

function getFunnelRatioLeft(label: string) {
  const ratio = screen.getByText(label).closest('.adpulse-funnel-ratio') as HTMLElement | null;
  expect(ratio).not.toBeNull();

  return Number.parseFloat(ratio?.style.getPropertyValue('--funnel-ratio-left') || '');
}

function createProps(overrides: Record<string, unknown> = {}) {
  return {
    activeMarkerId: null,
    activeMarker: null,
    activeMarkerScopeSummary: null,
    beginMarkerEdit: vi.fn(),
    chartError: null,
    chartGrouping: 'day',
    chartLabels: ['Apr 23', 'Apr 24'],
    chartMarkerGroupsWithTooltips: [],
    chartMetric: 'spend',
    chartScopeLabel: 'Full reporting scope',
    chartSeries: [{ id: 'total', label: 'Total', color: '#95f6ff', values: [40, 160] }],
    closeMarkerDialog: vi.fn(),
    comparisonError: null,
    comparisonLegendLabel: 'Previous period',
    comparisonModeLabel: 'previous period',
    compareWithPrevious: true,
    coreFunnelError: null,
    coreFunnelLoading: false,
    coreFunnelResponse,
    displayKpiMetricKeys: ['spend', 'revenue', 'roas', 'conversions', 'cpa', 'cpc'],
    displayMetricDeltas: { spend: 12, revenue: 20, roas: 8, conversions: 14, cpa: -5, cpc: 3, instagramProfileVisits: 18, costPerInstagramProfileVisit: -9 },
    displaySummary: { spend: 200, revenue: 280, roas: 1.4, conversions: 54, cpa: 3.7, cpc: 0.22, instagramProfileVisits: 440, costPerInstagramProfileVisit: 0.45 },
    distributionError: null,
    distributionNarrative: 'Google contributes 60% of spend after filters.',
    distributionSectionState: 'ready',
    endDate: '2026-04-27',
    accountOptions: [{ value: 'account-1', label: 'Search Account' }],
    executiveSummary: [
      { id: 'overall', label: 'Overall verdict', title: 'Performance is stable.', detail: 'Spend is translating into measurable outcomes.', tone: 'watch' },
      { id: 'risk', label: 'Biggest risk', title: 'Beta Social is weak.', detail: 'Return is below break-even.', tone: 'fix' },
      { id: 'best', label: 'Best current performer', title: 'Alpha Search is leading.', detail: 'It has the strongest ROAS in scope.', tone: 'grow' },
    ],
    filteredHourlyCells: [hourlyCell],
    gainersContent: <p>Alpha Search improved</p>,
    handleDateRangeApply: vi.fn(),
    handleAccountChange: vi.fn(),
    handleMarkerGroupSelect: vi.fn(),
    handleDeleteMarker: vi.fn(),
    handleSaveMarker: vi.fn(),
    handlePlatformChange: vi.fn(),
    handleSendNow: vi.fn(),
    handleStatusChange: vi.fn(),
    heatmapNarrative: { title: 'Weekday mornings lead.', detail: 'Most spend concentrates before noon.' },
    hourlySectionState: 'ready',
    hourlyTemporaryFailureMessage: null,
    hourlyUnexpectedDetail: null,
    hourlyUnsupportedMessage: null,
    funnelImpactLoading: false,
    funnelImpactComparisonSignalsResponse: null,
    funnelImpactPaymentsResponse: paymentsReportResponse,
    funnelImpactResponse,
    funnelImpactSignalsResponse: { ok: true },
    groupedCurrentTrend,
    groupedPreviousTrend,
    handleSortChange: vi.fn(),
    hasInstagramFollowData: false,
    hasInstagramProfileVisitData: true,
    instagramProfileVisitRanking: [{ id: 'profile-alpha', label: 'Alpha Search', value: 320, color: '#a855f7', platform: 'google' }],
    isSectionCollapsed: vi.fn(() => false),
    contributionHighlights: [
      { id: 'top-platform', label: 'Top platform by spend', title: 'Google leads spend.', detail: 'Google has the highest selected spend.', tone: 'watch' },
      { id: 'top-campaign', label: 'Top campaign', title: 'Alpha Search leads revenue.', detail: 'Alpha Search has the strongest revenue.', tone: 'grow' },
      { id: 'audience', label: 'Audience engagement', title: 'Profile visits are active.', detail: 'Instagram profile visits are available.', tone: 'watch' },
    ],
    loadNotices: [],
    markerActionError: null,
    markerActionLoading: 'idle',
    markerActionMessage: null,
    markerCampaignOptions: [],
    markerFormState: { accountSelection: '', campaignId: '', category: 'marketing', date: '', note: '', scope: 'global', type: 'changed_landing_page' },
    platformDistribution: [
      { id: 'google', label: 'Google', value: 120, color: '#22c55e', platform: 'google' },
      { id: 'meta', label: 'Meta', value: 80, color: '#3b82f6', platform: 'meta' },
    ],
    platformOptions: ['google', 'meta'],
    rangeValidationMessage: null,
    reportActionState: 'idle',
    reportCurrency: 'EUR',
    revenueRanking: [{ id: 'revenue-alpha', label: 'Alpha Search', value: 240, color: '#22c55e', platform: 'google' }],
    rowSectionState: 'ready',
    scatterGuide: {
      spendPivot: 100,
      performancePivot: 1,
      quadrants: [
        { id: 'scale', label: 'Scale', tone: 'grow', description: 'High spend and strong efficiency.', pointCount: 1 },
        { id: 'monitor', label: 'Monitor', tone: 'watch', description: 'Efficient but smaller.', pointCount: 0 },
        { id: 'fix', label: 'Fix', tone: 'fix', description: 'Small but under target.', pointCount: 0 },
        { id: 'cut', label: 'Cut', tone: 'urgent', description: 'High spend and weak efficiency.', pointCount: 1 },
      ],
    },
    scatterPoints: [
      { id: 'campaign-1', label: 'Alpha Search', platform: 'google', spend: 120, y: 2, size: 42, revenue: 240, conversions: 42 },
      { id: 'campaign-2', label: 'Beta Social', platform: 'meta', spend: 80, y: 0.5, size: 12, revenue: 40, conversions: 12 },
    ],
    searchQuery: '',
    searchedRows: campaignRows,
    selectedAttributionModel: 'last_click',
    selectedAccountId: 'all',
    selectedCampaignTriage: 'all',
    selectedDateRange: { startDate: '2026-04-23', endDate: '2026-04-27' },
    selectedMarkerPeers: [],
    selectedPlatform: 'all',
    selectedStatus: 'all',
    setChartBreakdown: vi.fn(),
    setChartGrouping: vi.fn(),
    setChartMetric: vi.fn(),
    setCompareWithPrevious: vi.fn(),
    setActiveMarkerId: vi.fn(),
    setMarkerFormState: vi.fn(),
    setSelectedAttributionModel: vi.fn(),
    setSearchQuery: vi.fn(),
    setSelectedCampaignTriage: vi.fn(),
    setTopCampaignCount: vi.fn(),
    sortColumn: 'spend',
    sortDirection: 'desc',
    sortedRows: campaignRows,
    spendRanking: [
      { id: 'spend-alpha', label: 'Alpha Search', value: 120, color: '#22c55e', platform: 'google' },
      { id: 'spend-beta', label: 'Beta Social', value: 80, color: '#3b82f6', platform: 'meta' },
    ],
    startDate: '2026-04-23',
    summaryError: null,
    summarySectionState: 'ready',
    toggleSection: vi.fn(),
    trendLoading: false,
    trendSectionState: 'ready',
    triageCounts: { fixNow: 1, scalingCandidates: 1, stable: 0, unproven: 0, watch: 0 },
    triageOptions,
    triageRangeDays: 5,
    triageSummary: '2 active campaigns are visible after filters.',
    user: { id: 'user-1', email: 'sample@example.com', name: 'Sample Person' },
    ...overrides,
  };
}

function buildDecisionInsights(): InsightsResponse {
  const insight = {
    id: 'decision-1',
    type: 'wasted_spend' as const,
    severity: 'critical' as const,
    score: 92,
    confidence: 0.86,
    platform: 'meta' as const,
    entityLevel: 'campaign' as const,
    entityLabel: 'campaign',
    entityId: 'campaign-2',
    entityName: 'Beta Social',
    accountId: 'account-2',
    accountName: 'Social Account',
    currency: 'EUR',
    whatHappened: 'Beta Social is wasting spend.',
    why: 'Spend is not creating enough visible outcomes.',
    action: 'Reduce budget on Beta Social.',
  };

  return {
    range: { start: '2026-04-23', end: '2026-04-27' },
    summary: 'Reduce inefficient spend first.',
    brief: 'Reduce inefficient spend first.',
    primaryRecommendation: {
      id: insight.id,
      title: 'Reduce budget on Beta Social',
      shortReason: 'Spend is not creating enough visible outcomes.',
      category: 'fix_now',
      urgencyScore: 90,
      estimatedImpactMinor: 8800,
      confidence: 'high',
      action: 'reduce_budget',
      entityLevel: 'campaign',
      entityId: insight.entityId,
      explanation: 'The campaign is below the visible benchmark.',
      whyNow: 'The inefficient spend is meaningful for the range.',
      suggestedNextCheckHours: null,
    },
    insights: [insight],
    groupedBySeverity: { critical: [insight], high: [], medium: [], low: [] },
    meta: {
      selectedAccountId: null,
      selectedPlatform: null,
      returnedInsights: 1,
      evaluatedEntities: 1,
      availableDataDays: 5,
      latestDataDate: '2026-04-27',
    },
  };
}

function renderReportsPageContent(props = createProps(), initialEntry = '/app/reports') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ReportsPageContent {...props as unknown as ReportsPageData} />
    </MemoryRouter>,
  );
}

describe('ReportsPageContent business dashboard', () => {
  it('renders report header controls without a tab-level date picker', () => {
    renderReportsPageContent();

    expect(screen.getByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send report now' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Attribution model' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Date range:/ })).not.toBeInTheDocument();
  });

  it('disables report sending for read-only workspaces', () => {
    const handleSendNow = vi.fn();
    renderReportsPageContent(createProps({ handleSendNow, isWorkspaceReadOnly: true }));

    const sendButton = screen.getByRole('button', { name: 'Send report now' });
    expect(sendButton).toBeDisabled();
    expect(sendButton).toHaveAttribute('title', 'Only the workspace owner can send reports.');
  });

  it('renders the full-width business report layout with unwrapped impact metrics and charts', () => {
    const { container } = renderReportsPageContent(createProps(), '/app/reports/business');

    expect(screen.getByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Business', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();
    expect(screen.getByText('Compare spend, audience signals, and first-party revenue over time.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Directional View' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Performance over time' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Main Trend' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Spend distribution' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Campaign efficiency' })).not.toBeInTheDocument();
    expect(screen.getByText('Total Spend')).toBeInTheDocument();
    expect(screen.getByText('Net Received')).toBeInTheDocument();
    expect(screen.getByText('Net cash per intent signal')).toBeInTheDocument();
    expect(screen.getAllByText('Cash-to-spend ratio').length).toBeGreaterThan(0);
    const businessCardLabels = Array.from(document.querySelectorAll('.business-hero-metric-strip article, .business-secondary-metric-grid article')).map((card) => card.textContent || '');
    expect(businessCardLabels.filter((label) => /^new audience/i.test(label))).toHaveLength(1);
    expect(screen.getAllByText('Audience Loss')).toHaveLength(1);
    expect(screen.queryByText('Spend Lost to Churn')).not.toBeInTheDocument();
    expect(screen.queryByText('Audience Payback Signal')).not.toBeInTheDocument();
    expect(screen.queryByText('Net audience change')).not.toBeInTheDocument();
    const audienceCostLabel = screen.getByText('Cost per new audience member');
    const audienceCostCard = audienceCostLabel.closest('article') as HTMLElement;
    expect(audienceCostLabel).toHaveAttribute('aria-describedby');
    expect(within(audienceCostCard).getByRole('tooltip')).toHaveTextContent('Selected ad spend divided by new follows or joins in this date range. Uses gross acquisitions before subtracting unfollows and leaves.');
    expect(within(audienceCostCard).getByText('Based on new audience.')).toBeInTheDocument();
    expect(within(audienceCostCard).queryByText('Audience calculation: New audience. New audience uses follows/joins before subtracting unfollows/leaves. Directional only, not attribution.')).not.toBeInTheDocument();
    const payerCostLabel = screen.getByText('Blended cost per payer');
    const payerCostCard = payerCostLabel.closest('article') as HTMLElement;
    expect(payerCostLabel).toHaveAttribute('aria-describedby');
    expect(within(payerCostCard).getByRole('tooltip')).toHaveTextContent('Ad spend divided by distinct payers when every payment has a known payer. This is a directional workspace ratio.');
    expect(screen.getByRole('checkbox', { name: 'Normalize series' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Show changes' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Date').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Impressions').length).toBeGreaterThan(0);

    const impactHeading = screen.getByRole('heading', { name: 'Business Impact' });
    const impactRow = container.querySelector('.business-hero-metric-strip') as HTMLElement;
    const directionalSection = screen.getByRole('heading', { name: 'Directional View' }).closest('section') as HTMLElement;
    const performanceSection = screen.getByRole('heading', { name: 'Performance over time' }).closest('section') as HTMLElement;
    const mainTrendSection = screen.getByRole('heading', { name: 'Main Trend' }).closest('section') as HTMLElement;
    expect(container.querySelector('.business-impact-section')).toBeNull();
    expect(impactRow).not.toBeNull();
    expect(within(impactRow).getByText('Total Spend')).toBeInTheDocument();
    expect(within(within(impactRow).getByText('Net cash per intent signal').closest('article') as HTMLElement).getByText('€5.19')).toBeInTheDocument();
    const cashToSpendLabel = within(impactRow).getByText('Cash-to-spend ratio');
    const cashToSpendCard = cashToSpendLabel.closest('article') as HTMLElement;
    expect(cashToSpendLabel).toHaveAttribute('aria-describedby');
    expect(within(cashToSpendCard).getByRole('tooltip')).toHaveTextContent('Net cash received from every payment divided by selected ad spend. It includes sales that no campaign is credited with, so it is not attributed ROAS.');
    expect(within(impactRow).queryByText('Audience Loss')).not.toBeInTheDocument();
    expect(container.querySelectorAll('.business-impact-card-grid .business-metric-card')).toHaveLength(8);
    expect(container.querySelectorAll('.business-hero-metric-strip > .business-metric-card')).toHaveLength(5);
    expect(container.querySelectorAll('.business-hero-metric-strip .business-mini-sparkline')).toHaveLength(5);
    expect(Boolean(impactHeading.compareDocumentPosition(impactRow) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(impactRow.compareDocumentPosition(directionalSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(directionalSection.compareDocumentPosition(performanceSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(performanceSection.compareDocumentPosition(mainTrendSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(container.querySelectorAll('.business-secondary-metric-grid > .business-metric-card')).toHaveLength(3);
    expect(container.querySelectorAll('.business-metric-card__icon svg')).toHaveLength(8);
    expect(container.querySelectorAll('.report-line-chart__kpi-icon svg')).toHaveLength(4);
  });

  it('uses previous plus current trend rows for Business Impact card sparklines only', () => {
    const businessCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 174.49, previousValue: 80 };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 193.3, previousValue: 80 };
        }

        return stage;
      }),
      comparisonTimeseries: [
        { date: '2026-04-23', spend: 20, intentSignals: 5, audience: 1, payments: 30, netCashPerIntentSignal: 6 },
      ],
      timeseries: [
        { date: '2026-04-23', spend: 40, intentSignals: 10, audience: 2, payments: 60, netCashPerIntentSignal: 6 },
        { date: '2026-04-24', spend: 134.49, intentSignals: 20, audience: -14, payments: 133.3, netCashPerIntentSignal: 133.3 / 20 },
      ],
      ratios: { ...coreFunnelResponse.ratios, cashToSpend: 1.108 },
    };
    const businessTrendCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...businessCoreFunnelResponse,
      comparisonRange: { start: '2026-04-21', end: '2026-04-22' },
      comparisonTimeseries: [
        { date: '2026-04-21', spend: 20, intentSignals: 5, audience: 1, payments: 30, netCashPerIntentSignal: 6 },
        { date: '2026-04-22', spend: 60, intentSignals: 10, audience: 2, payments: 50, netCashPerIntentSignal: 5 },
      ],
    };
    const trendImpactResponse = {
      ...funnelImpactResponse,
      trendDaily: [
        { ...funnelImpactResponse.daily[0], date: '2026-04-21', spend: 20, newAudience: 1, audienceLoss: 0, netAudienceChange: 1, netRevenue: 30 },
        { ...funnelImpactResponse.daily[0], date: '2026-04-22', spend: 60, newAudience: 2, audienceLoss: 1, netAudienceChange: 1, netRevenue: 50 },
        ...funnelImpactResponse.daily,
      ],
    };

    const { container } = renderReportsPageContent(createProps({
      coreFunnelResponse: businessTrendCoreFunnelResponse,
      funnelImpactResponse: trendImpactResponse,
    }), '/app/reports/business');

    const impactRow = container.querySelector('.business-hero-metric-strip') as HTMLElement;
    const spendCard = within(impactRow).getByText('Total Spend').closest('article') as HTMLElement;
    const netCashPerIntentSignalCard = within(impactRow).getByText('Net cash per intent signal').closest('article') as HTMLElement;

    expect(within(spendCard).getByText('€174.49')).toBeInTheDocument();
    expect(within(spendCard).queryByText('€254.49')).not.toBeInTheDocument();
    expect(spendCard.querySelector('.business-mini-sparkline__line')?.getAttribute('d')?.match(/ C /g)).toHaveLength(3);
    expect(netCashPerIntentSignalCard.querySelector('.business-mini-sparkline__line')?.getAttribute('d')?.match(/ C /g)).toHaveLength(3);
  });

  it('shows previous-period changes on secondary business impact metrics', () => {
    renderReportsPageContent(createProps({
      funnelImpactResponse: {
        ...funnelImpactResponse,
        comparison: {
          dateRange: { start: '2026-04-18', end: '2026-04-22' },
          totals: {
            spend: 120,
            newAudience: 10,
            audienceLoss: 30,
            netAudienceChange: 9,
            paymentsCount: 1,
            uniquePayers: 1,
            grossRevenue: 120,
            refunds: 0,
            netRevenue: 120,
            cashToSpend: 1,
            costPerAudienceMember: 12,
            costPerPayer: 120,
          },
        },
      },
    }), '/app/reports/business');

    const audienceCostCard = screen.getByText('Cost per new audience member').closest('article') as HTMLElement;
    const payerCostCard = screen.getByText('Blended cost per payer').closest('article') as HTMLElement;
    const newAudienceCard = within(document.querySelector('.business-hero-metric-strip') as HTMLElement).getByText('New audience').closest('article') as HTMLElement;
    const audienceLossCard = screen.getByText('Audience Loss').closest('article') as HTMLElement;

    expect(within(audienceCostCard).getByText('-16.7%')).toBeInTheDocument();
    expect(within(audienceCostCard).getByText('vs previous period')).toBeInTheDocument();
    expect(within(payerCostCard).getByText('-37.5%')).toBeInTheDocument();
    expect(within(payerCostCard).getByText('vs previous period')).toBeInTheDocument();
    expect(within(newAudienceCard).getByText('+50%')).toBeInTheDocument();
    expect(within(newAudienceCard).getByText('vs previous period')).toBeInTheDocument();
    expect(within(audienceLossCard).getByText('-10%')).toBeInTheDocument();
    expect(within(audienceLossCard).getByText('vs previous period')).toBeInTheDocument();
  });

  it('keeps large real business values instead of replacing them with mock display data', () => {
    const highValueImpactResponse = {
      ...funnelImpactResponse,
      totals: {
        ...funnelImpactResponse.totals,
        spend: 76126.34,
        netRevenue: 6619.1,
        newAudience: 279,
        paymentsCount: 54,
        uniquePayers: 54,
        costPerAudienceMember: 272.85,
        costPerPayer: 1409.75,
      },
    };
    const highValueCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      currency: 'USD',
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 76126.34 };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 6619.1 };
        }

        return stage;
      }),
      ratios: { ...coreFunnelResponse.ratios, cashToSpend: 0.09 },
    };

    renderReportsPageContent(createProps({
      coreFunnelResponse: highValueCoreFunnelResponse,
      funnelImpactPaymentsResponse: { ...paymentsReportResponse, currency: 'USD' },
      funnelImpactResponse: highValueImpactResponse,
      reportCurrency: 'USD',
    }), '/app/reports/business');

    expect(screen.getByText('US$76,126.34')).toBeInTheDocument();
    expect(screen.getByText('US$6,619.10')).toBeInTheDocument();
    expect(screen.getByText('US$272.85')).toBeInTheDocument();
    expect(screen.getByText('US$1,409.75')).toBeInTheDocument();
  });

  it('uses core funnel totals for Business impact shared metrics when funnel impact totals disagree', () => {
    const businessCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      currency: 'EUR',
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 155.61, previousValue: 120, changePercent: 29.7 };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 28, previousValue: 10, changePercent: 180 };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 525.78, previousValue: 0, changePercent: null };
        }

        return stage;
      }),
      timeseries: [
        { date: '2026-04-23', spend: 55.61, intentSignals: 1200, audience: 10, payments: 200 },
        { date: '2026-04-24', spend: 100, intentSignals: 2067, audience: 18, payments: 325.78 },
      ],
      ratios: { ...coreFunnelResponse.ratios, cashToSpend: 3.38 },
    };
    const mismatchedFunnelImpactResponse = {
      ...funnelImpactResponse,
      totals: {
        ...funnelImpactResponse.totals,
        spend: 289.89,
        newAudience: 46,
        audienceLoss: 18,
        netAudienceChange: 28,
        netRevenue: 525.78,
        cashToSpend: 1.81,
      },
      daily: [
        { ...funnelImpactResponse.daily[0], spend: 140, newAudience: 20, audienceLoss: 8, netAudienceChange: 12, netRevenue: 200 },
        { ...funnelImpactResponse.daily[1], spend: 149.89, newAudience: 26, audienceLoss: 10, netAudienceChange: 16, netRevenue: 325.78 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({
      coreFunnelResponse: businessCoreFunnelResponse,
      funnelImpactResponse: mismatchedFunnelImpactResponse,
    }), '/app/reports/business');

    const impactRow = container.querySelector('.business-hero-metric-strip') as HTMLElement;
    const spendCard = within(impactRow).getByText('Total Spend').closest('article') as HTMLElement;
    const roasCard = within(impactRow).getByText('Cash-to-spend ratio').closest('article') as HTMLElement;
    const audienceCard = within(impactRow).getByText('New audience').closest('article') as HTMLElement;

    expect(within(spendCard).getByText('€155.61')).toBeInTheDocument();
    expect(within(roasCard).getByText('3.38x')).toBeInTheDocument();
    expect(within(audienceCard).getByText('46')).toBeInTheDocument();
    expect(within(impactRow).queryByText('€289.89')).not.toBeInTheDocument();
    expect(within(impactRow).queryByText('1.81x')).not.toBeInTheDocument();
  });

  it('keeps cash in the Business Directional View when attributed revenue differs', () => {
    const cashFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      timeseries: [
        { date: '2026-04-23', spend: 2.4, intentSignals: 10, audience: 2, payments: 7 },
        { date: '2026-04-24', spend: 41.95, intentSignals: 44, audience: 16, payments: 64.32 },
      ],
    };
    const attributedTrend = groupedCurrentTrend.map((bucket) => ({
      ...bucket,
      summary: { ...bucket.summary, revenue: 88.88 },
    }));

    renderReportsPageContent(createProps({
      coreFunnelResponse: cashFunnelResponse,
      funnelImpactResponse: {
        ...funnelImpactResponse,
        daily: funnelImpactResponse.daily.map((row, index) => ({ ...row, netRevenue: index === 0 ? 7 : 64.32 })),
      },
      groupedCurrentTrend: attributedTrend,
    }), '/app/reports/business');

    const directionalSection = screen.getByRole('heading', { name: 'Directional View' }).closest('section') as HTMLElement;

    expect(within(directionalSection).getByText('€41.95')).toBeInTheDocument();
    expect(within(directionalSection).getByText('€64.32')).toBeInTheDocument();
    expect(within(directionalSection).queryByText('€88.88')).not.toBeInTheDocument();
  });

  it('uses the selected audience basis for Business impact and Directional View charts', () => {
    renderReportsPageContent(createProps({ audienceCalculationMode: 'net_growth' }), '/app/reports/business');

    const impactRow = document.querySelector('.business-hero-metric-strip') as HTMLElement;
    const directionalSection = screen.getByRole('heading', { name: 'Directional View' }).closest('section') as HTMLElement;

    expect(within(impactRow).getByText('Net audience change')).toBeInTheDocument();
    expect(within(impactRow).getByText('-12')).toBeInTheDocument();
    expect(within(directionalSection).getAllByText('Net audience change').length).toBeGreaterThan(0);
    expect(within(directionalSection).queryByText('New audience')).not.toBeInTheDocument();
  });

  it('keeps redesigned section controls wired to report view state and campaign performance filters', async () => {
    const user = userEvent.setup();
    const toggleSection = vi.fn();
    const handlePlatformChange = vi.fn();
    const handleAccountChange = vi.fn();
    const handleStatusChange = vi.fn();
    const setSearchQuery = vi.fn();
    const setSelectedCampaignTriage = vi.fn();
    renderReportsPageContent(createProps({ handleAccountChange, handlePlatformChange, handleStatusChange, setSearchQuery, setSelectedCampaignTriage, toggleSection }));

    await user.click(screen.getByRole('link', { name: 'Ads' }));

    await user.click(screen.getByRole('button', { name: 'Collapse Spend distribution' }));
    expect(toggleSection).toHaveBeenCalledWith('spendDistribution');

    await user.selectOptions(screen.getByLabelText('Platform filter'), 'google');
    expect(handlePlatformChange).toHaveBeenCalledWith('google');

    await user.selectOptions(screen.getByLabelText('Account filter'), 'account-1');
    expect(handleAccountChange).toHaveBeenCalledWith('account-1');

    await user.selectOptions(screen.getByLabelText('Status filter'), 'enabled');
    expect(handleStatusChange).toHaveBeenCalledWith('enabled');

    await user.type(screen.getByLabelText('Search campaigns'), 'A');
    expect(setSearchQuery).toHaveBeenLastCalledWith('A');

    await user.selectOptions(screen.getByLabelText('Campaign group'), 'scalingCandidates');
    expect(setSelectedCampaignTriage).toHaveBeenCalledWith('scalingCandidates');
  });

  it('renders redesigned ads distribution cards from real report data only', () => {
    renderReportsPageContent(createProps(), '/app/reports/ads');

    const section = screen.getByRole('heading', { name: 'Spend distribution' }).closest('section') as HTMLElement;
    expect(section).not.toBeNull();
    expect(within(section).getByRole('heading', { name: 'Top platform by spend' })).toBeInTheDocument();
    expect(within(section).getByRole('heading', { name: 'Top campaign' })).toBeInTheDocument();
    expect(within(section).getByRole('heading', { name: 'Audience engagement' })).toBeInTheDocument();
    expect(within(section).getAllByText('€120').length).toBeGreaterThan(0);
    expect(within(section).getAllByText('€240').length).toBeGreaterThan(0);
    expect(within(section).getAllByText(/320/).length).toBeGreaterThan(0);
    expect(within(section).queryByText('Google leads spend.')).not.toBeInTheDocument();
  });

  it('shows a revenue campaign chart when data exists and the required empty state when it does not', async () => {
    const user = userEvent.setup();
    const { rerender } = renderReportsPageContent();

    await user.click(screen.getByRole('link', { name: 'Ads' }));

    const revenueCard = screen.getByRole('heading', { name: 'Revenue by campaign' }).closest('article');
    expect(revenueCard).not.toBeNull();
    expect(within(revenueCard as HTMLElement).getByText('Alpha Search')).toBeInTheDocument();
    expect(screen.queryByText('Revenue has not been attributed to campaigns yet.')).not.toBeInTheDocument();

    rerender(
      <MemoryRouter initialEntries={['/app/reports']}>
        <ReportsPageContent {...createProps({ revenueRanking: [] }) as unknown as ReportsPageData} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('link', { name: 'Ads' }));

    expect(screen.getByText('Revenue has not been attributed to campaigns yet.')).toBeInTheDocument();
  });

  it('keeps primary actions and existing controls wired', async () => {
    const user = userEvent.setup();
    const handleSendNow = vi.fn();
    const setSelectedAttributionModel = vi.fn();
    const setChartMetric = vi.fn();
    const setChartGrouping = vi.fn();
    const setChartBreakdown = vi.fn();
    const setCompareWithPrevious = vi.fn();
    renderReportsPageContent(createProps({ handleSendNow, setChartBreakdown, setChartGrouping, setChartMetric, setCompareWithPrevious, setSelectedAttributionModel }), '/app/reports/business');

    await user.click(screen.getByRole('button', { name: 'Send report now' }));
    expect(handleSendNow).toHaveBeenCalledTimes(1);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Attribution model' }), 'community_aware');
    expect(setSelectedAttributionModel).toHaveBeenCalledWith('community_aware');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Metric' }), 'revenue');
    expect(setChartMetric).toHaveBeenCalledWith('revenue');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Group by' }), 'week');
    expect(setChartGrouping).toHaveBeenCalledWith('week');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Breakdown' }), 'topCampaigns');
    expect(setChartBreakdown).toHaveBeenCalledWith('topCampaigns');

    await user.click(screen.getByRole('checkbox', { name: 'Compare with previous period' }));
    expect(setCompareWithPrevious).toHaveBeenCalledWith(false);

    await user.click(screen.getByRole('checkbox', { name: 'Normalize series' }));
    expect(screen.getByRole('checkbox', { name: 'Normalize series' })).toBeChecked();
  });

  it('omits change-marker controls from the redesigned business main trend', () => {
    const handleMarkerGroupSelect = vi.fn();
    const marker = {
      id: 'marker-1',
      accountId: null,
      platform: null,
      campaignId: null,
      subcampaignId: null,
      date: '2026-04-23',
      type: 'changed_landing_page',
      typeLabel: 'Changed landing page',
      note: 'Hero swap',
      createdAt: '2026-04-23T12:00:00.000Z',
      updatedAt: '2026-04-23T12:00:00.000Z',
      evaluation: null,
    };
    const markerGroup = {
      id: 'marker-group-1',
      bucketIndex: 0,
      count: 1,
      positionRatio: 0.5,
      title: '23 Apr 2026\nChanged landing page\nNote: Hero swap',
      markers: [marker],
    };

    renderReportsPageContent(createProps({
      chartMarkerGroups: [markerGroup],
      chartMarkerGroupsWithTooltips: [markerGroup],
      handleMarkerGroupSelect,
    }), '/app/reports/business');

    const mainTrendSection = screen.getByRole('heading', { name: 'Main Trend' }).closest('section') as HTMLElement;
    expect(within(mainTrendSection).queryByRole('checkbox', { name: 'Show changes' })).not.toBeInTheDocument();
    expect(within(mainTrendSection).queryByRole('button', { name: 'Open change marker for 23 Apr 2026' })).not.toBeInTheDocument();
    expect(handleMarkerGroupSelect).not.toHaveBeenCalled();
  });

  it('opens change marker details from the active Business tab chart', async () => {
    const user = userEvent.setup();
    const marker: ChangeMarker = {
      id: 'marker-1',
      accountId: null,
      platform: null,
      campaignId: null,
      subcampaignId: null,
      date: '2026-04-23',
      type: 'changed_landing_page',
      typeLabel: 'Changed landing page',
      note: 'Hero swap',
      createdAt: '2026-04-23T12:00:00.000Z',
      updatedAt: '2026-04-23T12:00:00.000Z',
      evaluation: null,
    };
    const markerGroup: ReportChartChangeMarkerGroup = {
      id: 'marker-group-1',
      bucketIndex: 0,
      count: 1,
      positionRatio: 0.5,
      title: '23 Apr 2026\nChanged landing page\nNote: Hero swap',
      markers: [marker],
    };

    function BusinessMarkerHarness() {
      const [activeMarker, setActiveMarker] = useState<ChangeMarker | null>(null);

      return (
        <MemoryRouter initialEntries={['/app/reports/business']}>
          <ReportsPageContent {...createProps({
            activeMarker,
            activeMarkerId: activeMarker?.id || null,
            chartMarkerGroupsWithTooltips: [markerGroup],
            handleMarkerGroupSelect: (groupId: string, groups: ReportChartChangeMarkerGroup[]) => {
              const selectedGroup = groups.find((group) => group.id === groupId);
              setActiveMarker(selectedGroup?.markers[0] || null);
            },
            markerFormState: { accountSelection: '', campaignId: '', category: marker.category || '', date: marker.date, note: '', scope: 'global', type: marker.type },
            selectedMarkerPeers: activeMarker ? [activeMarker] : [],
          }) as unknown as ReportsPageData} />
        </MemoryRouter>
      );
    }

    render(<BusinessMarkerHarness />);

    expect(screen.getByRole('link', { name: 'Business', current: 'page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open change marker for 23 Apr 2026' }));

    expect(screen.getByRole('dialog', { name: 'Change details' })).toBeInTheDocument();
    expect(screen.getByText('Business change')).toBeInTheDocument();
    expect(screen.getByText('2026-04-23 · Hero swap')).toBeInTheDocument();
  });

  it('renders General as funnel-only without report segment controls', () => {
    const { container } = renderReportsPageContent(createProps(), '/app/reports/general');

    expect(screen.getByRole('heading', { name: 'Core Funnel' })).toBeInTheDocument();
    expect(container.querySelector('.adpulse-breakdown-row')).toBeNull();
    expect(screen.getByText('Net cash per unit of net growth')).toHaveAttribute('aria-describedby');
    expect(getFunnelRatioLeft('Net cash per unit of net growth')).toBeGreaterThan(70);
    expect(getFunnelRatioLeft('Net cash per unit of net growth')).toBeLessThan(80);
    expect(container.querySelector('.adpulse-funnel-ratio__info')).not.toBeNull();
    expect(screen.getByText('Net cash divided by positive net audience growth for the period.')).toHaveAttribute('role', 'tooltip');
    expect(screen.queryByRole('heading', { name: 'Flow Overview' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Performance over time' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Funnel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Flow' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Charts' })).not.toBeInTheDocument();
  });

  it('surfaces the core funnel audience payback signal on General with attribution caveats', () => {
    renderReportsPageContent(createProps({
      coreFunnelResponse: {
        ...coreFunnelResponse,
        paybackSignal: {
          paybackStatus: 'visible_after_growth',
          explanation: 'Audience growth was followed by stronger payment activity 7 days later.',
          confidence: 'directional',
          directionalOnly: true,
          metrics: {
            ...paybackSignalMetrics,
            delayedPaymentSignal: {
              lagDays: 7,
              targetMetric: 'netRevenue',
              afterGrowthAverage: 90,
              baselineAverage: 20,
              growthDayCount: 4,
              targetActiveDays: 3,
            },
          },
          missingData: ['Acquisitions and losses include estimates from net movement.'],
          supportingSignals: ['Cost per new audience member: €11.63.'],
          caveats: ['Payback signal is directional because campaign-level attribution is weak.'],
        },
      },
    }), '/app/reports/general');

    const paybackPanel = screen.getByRole('heading', { name: 'Audience payback signal' }).closest('section') as HTMLElement;
    expect(paybackPanel.querySelector('.audience-impact-panel')).toBeNull();
    expect(within(paybackPanel).getByText('Audience growth was followed by stronger payment activity 7 days later.')).toBeInTheDocument();
    expect(within(paybackPanel).getByText('Attribution caveat: directional only. Do not treat this as proof that ads directly caused payments unless tracking supports it.')).toBeInTheDocument();
    expect(within(paybackPanel).getByText('€11.63')).toBeInTheDocument();
    expect(within(paybackPanel).getByText('-12')).toBeInTheDocument();
    expect(within(paybackPanel).getByText('7 days to revenue')).toBeInTheDocument();
    expect(within(paybackPanel).getByText(/Acquisitions and losses include estimates from net movement/)).toBeInTheDocument();
  });

  it('orders General funnel and metrics from top to bottom without summary or highlights', () => {
    const { container } = renderReportsPageContent(createProps({ decisionInsights: buildDecisionInsights() }), '/app/reports/general');

    const funnelSection = screen.getByRole('heading', { name: 'Core Funnel' }).closest('section') as HTMLElement;
    const metricsSection = screen.getByRole('heading', { name: 'Key metrics' }).closest('section') as HTMLElement;

    expect(Boolean(funnelSection.compareDocumentPosition(metricsSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Executive summary' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Highlights' })).not.toBeInTheDocument();
    expect(container.querySelector('.adpulse-general-lower-grid')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Reduce budget on Beta Social' })).not.toBeInTheDocument();
    expect(container.querySelector('.report-decision-card')).toBeNull();
  });

  it.each([
    ['/app/reports/general', 'Primary recommendation'],
    ['/app/reports/business', 'Business decision focus'],
    ['/app/reports/ads', 'Ad decision focus'],
    ['/app/reports/audience', 'Audience decision focus'],
    ['/app/reports/sales', 'Sales decision focus'],
  ])('does not render removed decision cards on %s', (route, removedTitle) => {
    const { container } = renderReportsPageContent(createProps({
      decisionInsights: buildDecisionInsights(),
      paymentsReportLoading: false,
      paymentsReportResponse,
      wayForPayPaymentsReportLoading: false,
      wayForPayPaymentsReportResponse: paymentsReportResponse,
    }), route);

    expect(screen.queryByText(removedTitle)).not.toBeInTheDocument();
    expect(container.querySelector('.report-decision-card')).toBeNull();
  });

  it.each([
    ['omitted ratios', {}, false],
    ['explicitly unavailable ratios', { netAudienceGrowthPerIntentSignal: null, netCashPerNetAudienceGrowth: null }, false],
    ['a measured zero', { netAudienceGrowthPerIntentSignal: 0, netCashPerNetAudienceGrowth: 0 }, true],
  ] as const)('uses the API result for %s without filling in a funnel ratio', (_case, ratios, showsZero) => {
    const response = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => stage.key === 'payments' ? { ...stage, value: showsZero ? 0 : null } : stage),
      ratios,
    };
    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: response }), '/app/reports/general');
    const strip = container.querySelector('.adpulse-funnel-ratio-strip');
    if (showsZero) {
      expect(strip).toHaveTextContent('0Net growth per 100 signals');
      expect(strip).toHaveTextContent('€0.00Net cash per unit of net growth');
    } else {
      expect(strip).toBeNull();
    }
  });

  it('shows net cash per intent signal when net growth is zero', () => {
    const coreFunnelWithoutAudienceGrowth: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'audience') {
          return { ...stage, value: 0, previousValue: 0, changePercent: 0, breakdown: [] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 270 };
        }

        return stage;
      }),
      ratios: { ...coreFunnelResponse.ratios, netCashPerIntentSignal: 5, netCashPerNetAudienceGrowth: null },
    };

    renderReportsPageContent(createProps({ coreFunnelResponse: coreFunnelWithoutAudienceGrowth }), '/app/reports/general');

    expect(screen.queryByText('ARPU')).not.toBeInTheDocument();
    expect(screen.getByText('€5.00')).toBeInTheDocument();
    expect(screen.getByText('Net cash per intent signal')).toHaveAttribute('aria-describedby');
    expect(getFunnelRatioLeft('Net cash per intent signal')).toBeGreaterThan(70);
    expect(getFunnelRatioLeft('Net cash per intent signal')).toBeLessThan(80);
    expect(screen.getByText('Net cash divided by the mixed intent signals counted in this period.')).toHaveAttribute('role', 'tooltip');
  });

  it('renders the Business performance trend as one combined mixed-visual graph with controls below', async () => {
    const user = userEvent.setup();
    renderReportsPageContent(createProps(), '/app/reports/business');

    expect(screen.getAllByRole('heading', { name: 'Performance over time' })).toHaveLength(1);
    const directionalSection = screen.getByRole('heading', { name: 'Directional View' }).closest('section') as HTMLElement;
    const mainTrendSection = screen.getByRole('heading', { name: 'Main Trend' }).closest('section') as HTMLElement;
    const section = screen.getByRole('heading', { name: 'Performance over time' }).closest('section') as HTMLElement;
    const chart = section.querySelector('.multi-metric-chart') as HTMLElement;
    const metricControls = within(section).getByLabelText('Chart metrics');

    expect(Boolean(directionalSection.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(section.compareDocumentPosition(mainTrendSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(chart).not.toBeNull();
    expect(section.querySelector('.core-funnel-trend')).toBeNull();
    expect(section.querySelectorAll('.multi-metric-chart__canvas')).toHaveLength(1);
    expect(section.querySelectorAll('.multi-metric-chart__metric')).toHaveLength(5);
    expect(section.querySelector('[data-metric="spend"][data-visual="bar"]')).not.toBeNull();
    expect(section.querySelector('[data-metric="revenue"][data-visual="bar"]')).not.toBeNull();
    expect(section.querySelector('[data-metric="impressions"][data-visual="area"]')).not.toBeNull();
    expect(section.querySelector('[data-metric="clicks"][data-visual="line"]')).not.toBeNull();
    expect(Boolean(chart.compareDocumentPosition(metricControls) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    await user.click(within(metricControls).getByRole('button', { name: 'Attributed ROAS' }));
    await user.click(within(metricControls).getByRole('button', { name: 'CPA' }));
    await user.click(within(metricControls).getByRole('button', { name: 'CPC' }));
    await user.click(within(metricControls).getByRole('button', { name: 'CPM' }));

    expect(section.querySelector('[data-metric="roas"][data-visual="line"]')).not.toBeNull();
    expect(section.querySelector('[data-metric="cpa"][data-visual="dashedLine"]')).not.toBeNull();
    expect(section.querySelector('[data-metric="cpc"][data-visual="dashedLine"]')).not.toBeNull();
    expect(section.querySelector('[data-metric="cpm"][data-visual="dashedLine"]')).not.toBeNull();
  });

  it('shows cash beside attributed revenue in General key metrics instead of replacing it', () => {
    const generalCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      ratios: { ...coreFunnelResponse.ratios, cashToSpend: 4.8 },
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 40.24, previousValue: 127.75, changePercent: -68.5 };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 193.3, previousValue: 0, changePercent: null };
        }

        if (stage.key === 'intentSignals') {
          return { ...stage, value: 73, previousValue: 50, changePercent: 46 };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe', value: 525.78 },
      ],
    };

    renderReportsPageContent(createProps({
      comparisonRangeLabel: '18 Apr to 22 Apr',
      coreFunnelResponse: generalCoreFunnelResponse,
      displayMetricDeltas: { spend: -31.17, revenue: 0, roas: 0 },
      displaySummary: { spend: 174.49, revenue: 0, roas: 0, conversions: 54 },
    }), '/app/reports/general');

    const keyMetricsSection = screen.getByRole('heading', { name: 'Key metrics' }).closest('section') as HTMLElement;

    expect(within(keyMetricsSection).getByText('€40.24')).toBeInTheDocument();
    const metricCard = (label: string) => within(keyMetricsSection).getByText(label).closest('article') as HTMLElement;
    expect(metricCard('Net cash revenue')).toHaveTextContent('€193.3');
    expect(metricCard('Cash-to-spend ratio')).toHaveTextContent('4.8');
    expect(metricCard('Attributed revenue')).toHaveTextContent('€0.00');
    expect(metricCard('Attributed ROAS')).not.toHaveTextContent('4.8');
    const leadsLabel = within(keyMetricsSection).getByText('Intent signals');
    const leadsCard = leadsLabel.closest('article') as HTMLElement;
    expect(leadsLabel).toHaveAttribute('aria-describedby');
    expect(within(leadsCard).getByRole('tooltip')).toHaveTextContent('Clicks, conversions, profile visits, and bot starts.');
    [
      ['Attributed ROAS', 'Return on ad spend: attributed revenue divided by ad spend. 2x means attributed revenue was twice the spend.'],
      ['CPA', 'CPA means cost per acquisition: ad spend divided by tracked conversions.'],
      ['CPC', 'CPC means cost per click: ad spend divided by clicks.'],
    ].forEach(([label, tooltip]) => {
      const metricLabel = within(keyMetricsSection).getByText(label);
      const metricCard = metricLabel.closest('article') as HTMLElement;

      expect(metricLabel).toHaveAttribute('aria-describedby');
      expect(within(metricCard).getByRole('tooltip')).toHaveTextContent(tooltip);
    });
    expect(leadsCard.querySelector('.metric-card__detail')).toBeNull();
    expect(within(keyMetricsSection).getByText('73')).toBeInTheDocument();
    expect(within(keyMetricsSection).getByText('Overall +46% vs 18 Apr to 22 Apr')).toBeInTheDocument();
    expect(within(keyMetricsSection).queryByText('€174.49')).not.toBeInTheDocument();
    expect(within(keyMetricsSection).getByText('Overall -68.5% vs 18 Apr to 22 Apr')).toBeInTheDocument();
    expect(keyMetricsSection.querySelectorAll('.metric-card__trend')).toHaveLength(9);
    expect(keyMetricsSection.querySelectorAll('.metric-card__trend-line')).toHaveLength(9);
    expect((within(keyMetricsSection).getByText('CPC').closest('article') as HTMLElement).querySelector('.metric-card__trend-line')?.getAttribute('d')?.match(/ C /g)).toHaveLength(3);
  });

  it('shows unassigned revenue, marks it unavailable for a filtered report, and surfaces data warnings', () => {
    const attribution = { status: 'available', dateBasis: 'conversion_day', attributionModel: 'last_click', assigned: 150, unassigned: 60, total: 210, unassignedByReason: { noCampaign: 20, campaignNotInReport: 40, ambiguousCampaign: 0 } };
    const missingRate = 'Some payments or refunds were excluded because exchange rates were unavailable for BRL/EUR on 2026-03-27.';
    const { unmount } = renderReportsPageContent(createProps({
      analyticsWarnings: [missingRate],
      coreFunnelResponse: { ...coreFunnelResponse, warnings: [{ code: 'missing_fx_rate', message: missingRate, affectedAccounts: [] }] },
      reportAttribution: attribution,
    }), '/app/reports/general');

    expect(screen.getByText('Unassigned revenue').closest('article')).toHaveTextContent('€60.00');
    expect(screen.getAllByText(missingRate)).toHaveLength(1);
    unmount();

    renderReportsPageContent(createProps({
      reportAttribution: { ...attribution, unassigned: null, total: null, unassignedByReason: null },
    }), '/app/reports/general');
    expect(screen.getByText('Unassigned revenue').closest('article')).toHaveTextContent('n/a');
  });

  it('leaves the cash-to-spend ratio unavailable when an ad filter covers part of the spend', () => {
    const narrowed = { ...coreFunnelResponse, ratios: { ...coreFunnelResponse.ratios, cashToSpend: null } };
    const { unmount } = renderReportsPageContent(createProps({ coreFunnelResponse: narrowed }), '/app/reports/general');
    expect(screen.getByText('Cash-to-spend ratio').closest('article')).toHaveTextContent('n/a');
    unmount();

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: narrowed }), '/app/reports/business');
    const impactRow = container.querySelector('.business-hero-metric-strip') as HTMLElement;
    expect(within(impactRow).getByText('Cash-to-spend ratio').closest('article')).toHaveTextContent('n/a');
  });

  it('adds an explanatory tooltip to CTR in General key metrics', () => {
    renderReportsPageContent(createProps({
      displayKpiMetricKeys: ['ctr'],
      displayMetricDeltas: { ctr: 4 },
      displaySummary: { ctr: 4.8 },
    }), '/app/reports/general');

    const keyMetricsSection = screen.getByRole('heading', { name: 'Key metrics' }).closest('section') as HTMLElement;
    const ctrLabel = within(keyMetricsSection).getByText('CTR');
    const ctrCard = ctrLabel.closest('article') as HTMLElement;

    expect(ctrLabel).toHaveAttribute('aria-describedby');
    expect(within(ctrCard).getByRole('tooltip')).toHaveTextContent('CTR means click-through rate: clicks divided by impressions.');
  });

  it('uses the dedicated key metrics trend window for General sparklines', () => {
    const keyMetricsTrend = [
      {
        key: '2026-03-29',
        label: 'Mar 29',
        startDate: '2026-03-29',
        endDate: '2026-03-29',
        rows: [],
        summary: { spend: 0, revenue: 0, roas: 0, conversions: 0, impressions: 100, clicks: 10, ctr: 10, cpc: 0.4, cpm: 0, cpa: null },
      },
      {
        key: '2026-03-30',
        label: 'Mar 30',
        startDate: '2026-03-30',
        endDate: '2026-03-30',
        rows: [],
        summary: { spend: 0, revenue: 0, roas: 0, conversions: 0, impressions: 120, clicks: 12, ctr: 10, cpc: 0.3, cpm: 0, cpa: null },
      },
      {
        key: '2026-03-31',
        label: 'Mar 31',
        startDate: '2026-03-31',
        endDate: '2026-03-31',
        rows: [],
        summary: { spend: 0, revenue: 0, roas: 0, conversions: 0, impressions: 150, clicks: 15, ctr: 10, cpc: 0.2, cpm: 0, cpa: null },
      },
    ];

    renderReportsPageContent(createProps({
      displayKpiMetricKeys: ['cpc'],
      displayMetricDeltas: { cpc: -50 },
      displaySummary: { cpc: 0.2 },
      keyMetricsGroupedCurrentTrend: keyMetricsTrend,
      keyMetricsGroupedPreviousTrend: [],
      keyMetricsIncludeComparisonTrend: false,
    }), '/app/reports/general');

    const keyMetricsSection = screen.getByRole('heading', { name: 'Key metrics' }).closest('section') as HTMLElement;
    const cpcCard = within(keyMetricsSection).getByText('CPC').closest('article') as HTMLElement;

    expect(cpcCard.querySelector('.metric-card__trend-line')?.getAttribute('d')?.match(/ C /g)).toHaveLength(2);
  });

  it('does not show core funnel comparison arrows when comparison is disabled', () => {
    renderReportsPageContent(createProps({
      compareWithPrevious: false,
      comparisonMode: 'none',
      comparisonRangeLabel: 'Disabled in report settings',
      displayMetricDeltas: {},
    }), '/app/reports/general');

    const keyMetricsSection = screen.getByRole('heading', { name: 'Key metrics' }).closest('section') as HTMLElement;
    const spendCard = within(keyMetricsSection).getByText('Spend').closest('article') as HTMLElement;

    expect(spendCard.querySelector('.metric-card__value-arrow')).toBeNull();
    expect(within(keyMetricsSection).queryByText(/Overall/)).not.toBeInTheDocument();
  });

  it('keeps skeletons on General key metric cards that are still loading', () => {
    renderReportsPageContent(createProps({
      displayKpiMetricKeys: ['spend', 'revenue', 'cpc', 'ctr'],
      displayMetricDeltas: { spend: 12, revenue: 20, cpc: 3, ctr: 4 },
      displaySummary: { spend: 200, revenue: 280, cpc: 0.22, ctr: 4.8 },
      keyMetricsTrendLoading: true,
    }), '/app/reports/general');

    const keyMetricsSection = screen.getByRole('heading', { name: 'Key metrics' }).closest('section') as HTMLElement;
    const metricsGrid = keyMetricsSection.querySelector('.adpulse-metrics-grid') as HTMLElement;
    const spendCard = within(keyMetricsSection).getByText('Spend').closest('article') as HTMLElement;
    const cpcCard = within(keyMetricsSection).getByText('CPC').closest('article') as HTMLElement;
    const ctrCard = within(keyMetricsSection).getByText('CTR').closest('article') as HTMLElement;

    expect(metricsGrid).toHaveAttribute('aria-busy', 'true');
    expect(spendCard).not.toHaveAttribute('aria-busy');
    expect(within(spendCard).getByText('€200')).toBeInTheDocument();
    expect(cpcCard).toHaveAttribute('aria-busy', 'true');
    expect(ctrCard).toHaveAttribute('aria-busy', 'true');
    expect(cpcCard.querySelector('.loading-skeleton--value')).not.toBeNull();
    expect(ctrCard.querySelector('.loading-skeleton--value')).not.toBeNull();
    expect(within(cpcCard).queryByText('€0.22')).not.toBeInTheDocument();
    expect(within(ctrCard).queryByText('4.8%')).not.toBeInTheDocument();
  });

  it('uses core funnel totals for Ads flow when campaign rows disagree', () => {
    const mismatchPlatforms: CampaignRow['platform'][] = ['google', 'meta', 'tiktok', 'linkedin', 'reddit', 'google'];
    const mismatchRows: CampaignRow[] = buildCampaignRows(6).map((row, index) => ({
      ...row,
      campaignName: `Mismatch Campaign ${index + 1}`,
      platform: mismatchPlatforms[index],
      conversions: index === 0 ? 400 : 258 / 5,
      revenue: 0,
      roas: 0,
    }));
    const flowCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      currency: 'EUR',
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 155.61, breakdown: [{ source: 'meta', value: 155.61 }] };
        }

        if (stage.key === 'intentSignals') {
          return { ...stage, value: 3267, breakdown: [{ source: 'link_clicks', value: 3267 }] };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 28, breakdown: [{ source: 'instagram', value: 28 }] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 525.78, breakdown: [{ source: 'stripe', value: 525.78 }] };
        }

        return stage;
      }),
    };

    const { container } = renderReportsPageContent(createProps({
      coreFunnelResponse: flowCoreFunnelResponse,
      displaySummary: { spend: 289.89, revenue: 525.78, conversions: 658, roas: 1.81 },
      sortedRows: mismatchRows,
    }), '/app/reports/ads');

    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const links = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasLink = (sourceId: string, targetPattern: RegExp) => links.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));
    expect(within(flowGraph).getAllByText('€155.61').length).toBeGreaterThan(0);
    expect(within(flowGraph).getAllByText('3,267').length).toBeGreaterThan(0);
    expect(within(flowGraph).getAllByText('€525.78').length).toBeGreaterThan(0);
    expect(hasLink('channel:link_clicks', /^payment:Stripe:/)).toBe(true);
    expect(hasLink('channel:meta', /^payment:Stripe:/)).toBe(false);
    expect(within(flowGraph).queryByText('Mismatch Campaign 1')).not.toBeInTheDocument();
    expect(within(flowGraph).queryByText('658')).not.toBeInTheDocument();
  });

  it('does not render paid platform sources as channels while audience data is partial', () => {
    const partialAudienceResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 80, breakdown: [{ source: 'meta', value: 80 }] };
        }

        if (stage.key === 'intentSignals') {
          return { ...stage, value: 0, breakdown: [] };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 12, breakdown: [{ source: 'meta', value: 12 }] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 120, breakdown: [{ source: 'stripe', value: 120 }] };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe', value: 120 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: partialAudienceResponse, sortedRows: [] }), '/app/reports/ads');
    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const channelLabels = Array.from(flowGraph.querySelectorAll('.adpulse-flow-node--channel')).map((node) => node.getAttribute('aria-label') || '');
    const links = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasLink = (sourceId: string, targetPattern: RegExp) => links.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));

    expect(channelLabels.some((label) => /Meta/.test(label))).toBe(false);
    expect(channelLabels.some((label) => /^Audience growth: 12/.test(label))).toBe(true);
    expect(hasLink('channel:activity', /^payment:Stripe:/)).toBe(true);
    expect(hasLink('channel:meta', /^payment:Stripe:/)).toBe(false);
  });

  it('keeps small global Ads flow on campaign rows when core funnel totals disagree', () => {
    const mismatchRows: CampaignRow[] = [
      { ...campaignRows[0], spend: 180, conversions: 40, revenue: 120, roas: 0.67 },
      { ...campaignRows[1], spend: 109.89, conversions: 14, revenue: 40, roas: 0.36 },
    ];
    const flowCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      currency: 'EUR',
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 155.61, breakdown: [{ source: 'meta', value: 155.61 }] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 525.78, breakdown: [{ source: 'stripe', value: 525.78 }] };
        }

        return stage;
      }),
    };

    const { container } = renderReportsPageContent(createProps({
      coreFunnelResponse: flowCoreFunnelResponse,
      displaySummary: { spend: 289.89, revenue: 160, conversions: 54, roas: 0.55 },
      sortedRows: mismatchRows,
    }), '/app/reports/ads');

    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    expect(within(flowGraph).getByRole('button', { name: /Alpha Search:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Beta Social:/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Meta Campaigns:/ })).not.toBeInTheDocument();
  });

  it('keeps low-provider Ads flow on campaign rows when core funnel totals disagree', () => {
    const twoProviderRows = buildCampaignRows(10).map((row, index) => ({
      ...row,
      accountName: index < 5 ? 'Meta Account' : 'LinkedIn Account',
      campaignName: `${index < 5 ? 'Meta' : 'LinkedIn'} Campaign ${index + 1}`,
      platform: index < 5 ? 'meta' : 'linkedin',
      spend: 120 - index,
      revenue: 20,
    } satisfies CampaignRow));
    const flowCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return {
            ...stage,
            value: 155.61,
            breakdown: [
              { source: 'meta', value: 90 },
              { source: 'linkedin', value: 65.61 },
            ],
          };
        }

        return stage;
      }),
    };

    const { container } = renderReportsPageContent(createProps({
      coreFunnelResponse: flowCoreFunnelResponse,
      displaySummary: { spend: 1_155, revenue: 200, conversions: 200, roas: 0.17 },
      sortedRows: twoProviderRows,
    }), '/app/reports/ads');

    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    expect(within(flowGraph).getByRole('button', { name: /Meta Campaign 1:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Other campaigns:/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Meta Campaigns:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Linkedin: €65\.61/i })).not.toBeInTheDocument();
  });

  it('keeps selected-account Ads flow on campaign rows when global core funnel totals disagree', () => {
    const accountRows = [{ ...campaignRows[1], spend: 80, conversions: 12, revenue: 40, roas: 0.5 }];
    const globalCoreFunnelResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'payments') {
          return {
            ...stage,
            value: 280,
            breakdown: [
              { source: 'stripe', value: 180 },
              { source: 'stripe:not_attributed', value: 100 },
            ],
          };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe', value: 180 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'not_attributed', target: 'stripe:not_attributed', value: 100 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({
      coreFunnelResponse: globalCoreFunnelResponse,
      displaySummary: { spend: 80, revenue: 40, conversions: 12, roas: 0.5 },
      searchedRows: accountRows,
      selectedAccountId: 'account-2',
      sortedRows: accountRows,
    }), '/app/reports/ads');

    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const salesFilter = screen.getByLabelText('Filter sales');

    expect(within(flowGraph).getByRole('button', { name: /Beta Social:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Payments: Total EUR €40\.00/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Meta Campaigns:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Not Attributed:/ })).not.toBeInTheDocument();
    expect(within(salesFilter).getByRole('option', { name: 'Payments' })).toBeInTheDocument();
    expect(within(salesFilter).queryByRole('option', { name: 'Stripe' })).not.toBeInTheDocument();
  });

  it('renders the directional selected-day ribbon from existing chart data', async () => {
    const user = userEvent.setup();
    renderReportsPageContent(createProps(), '/app/reports/business');
    const directionalSection = screen.getByRole('heading', { name: 'Directional View' }).closest('section') as HTMLElement;
    const summaryRibbon = directionalSection.querySelector('.funnel-impact-chart__summary-ribbon') as HTMLElement;
    const plotFrame = directionalSection.querySelector('.funnel-impact-chart__plot-frame') as HTMLElement;

    expect(screen.getByText('Directional comparison only. This view does not provide exact attribution.')).toBeInTheDocument();
    expect(screen.getAllByText('Payments #').length).toBeGreaterThan(0);
    expect(summaryRibbon).not.toBeNull();
    expect(plotFrame).not.toBeNull();
    expect(Boolean(summaryRibbon.compareDocumentPosition(plotFrame) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    await user.click(screen.getAllByRole('button', { name: 'Inspect Apr 23' })[0]);

    expect(screen.getByText('23 Apr 2026')).toBeInTheDocument();
  });

  it('opens the audience report tab from the report tab query', () => {
    renderReportsPageContent(createProps(), '/app/reports?tab=audience');

    expect(screen.getByRole('link', { name: 'Audience', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience Impact' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Business Impact' })).not.toBeInTheDocument();
  });

  it('opens the audience report tab from audience section links', () => {
    renderReportsPageContent(createProps(), '/app/reports?section=mobileAttribution');

    expect(screen.getByRole('link', { name: 'Audience', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience Impact' })).toBeInTheDocument();
  });

  it('keeps zero net movement and refund-only payment counts in the source tables', () => {
    const date = '2026-04-23';
    renderReportsPageContent(createProps({
      audienceCalculationMode: 'net_growth',
      funnelImpactSignalsResponse: {
        currency: 'EUR', dateFrom: date, dateTo: date, audienceMetric: 'growth',
        sources: { spend: [], audience: [], payments: [] },
        series: [{
          key: 'audience_total', label: 'New audience', sourceName: 'Measured source', type: 'audience_growth',
          data: [{ date, value: 4, newAudience: 4, audienceLoss: 4, audienceGrowth: 0, movementStatus: 'exact' }],
        }],
      },
      funnelImpactPaymentsResponse: {
        ...paymentsReportResponse,
        summary: { grossReceived: 0, refunds: 7, netReceived: -7, paymentCount: 0, refundCount: 1 },
        providerBreakdown: [{ label: 'Stripe', sourceType: 'provider', grossReceived: 0, refunds: 7, netReceived: -7, paymentCount: 0, refundCount: 1 }],
      },
    }), '/app/reports/audience');

    const audienceRow = screen.getByText('Measured Source').closest('tr') as HTMLElement;
    expect(within(audienceRow).getAllByRole('cell').map((cell) => cell.textContent).slice(2)).toEqual(['0', 'n/a']);
    const paymentRow = screen.getByText('Stripe').closest('tr') as HTMLElement;
    expect(within(paymentRow).getAllByRole('cell').map((cell) => cell.textContent).slice(2)).toEqual(['0-€7.00', 'n/a']);
  });

  it('keeps unavailable channel movement distinct from measured zero and estimates', () => {
    const date = '2026-04-23';
    renderReportsPageContent(createProps({
      funnelImpactSignalsResponse: {
        currency: 'EUR', dateFrom: date, dateTo: date, audienceMetric: 'total',
        sources: { spend: [], audience: [], payments: [] },
        series: [
          { key: 'audience:ig-unknown', label: 'No Movement', type: 'audience_growth', provider: 'instagram', sourceId: 'ig-unknown', data: [
            { date, value: 100, audienceSize: 100, movementStatus: 'unavailable' },
          ] },
          { key: 'audience:ig-zero', label: 'Measured Zero', type: 'audience_growth', provider: 'instagram', sourceId: 'ig-zero', data: [
            { date, value: 100, audienceSize: 100, newAudience: 0, audienceLoss: 0, audienceGrowth: 0, movementStatus: 'exact' },
          ] },
          { key: 'audience:ig-loss', label: 'Inferred Loss', type: 'audience_growth', provider: 'instagram', sourceId: 'ig-loss', data: [
            { date, value: 97, audienceSize: 97, audienceGrowth: -3, movementStatus: 'inferred' },
          ] },
        ],
      },
    }), '/app/reports/audience');

    const table = screen.getByRole('heading', { name: 'Audience channels' }).closest('article') as HTMLElement;
    const movementCells = (label: string) => within(within(table).getByText(label).closest('tr') as HTMLElement)
      .getAllByRole('cell').slice(2, 5).map((cell) => cell.textContent);
    expect(movementCells('No Movement')).toEqual(['n/a', 'n/a', '100']);
    expect(movementCells('Measured Zero')).toEqual(['0', '0', '100']);
    expect(movementCells('Inferred Loss')).toEqual(['0Includes estimates', '-3', '97']);
  });

  it('shows only the measured total when per-provider charge counts are absent', () => {
    renderReportsPageContent(createProps({
      funnelImpactPaymentsResponse: { ...paymentsReportResponse, providerBreakdown: [] },
    }), '/app/reports/audience');

    const table = screen.getByRole('heading', { name: 'Payment sources' }).closest('article') as HTMLElement;
    expect(within(table).queryByText('Stripe')).not.toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('First-party')).toBeInTheDocument();
    expect(within(table).getByText('€193.30')).toBeInTheDocument();
  });

  it('renders the redesigned audience report with separate source and detail sections', () => {
    const { container } = renderReportsPageContent(createProps({
      funnelImpactPaymentsResponse: paymentsReportResponse,
      conversionBreakdownSummary: {
        startDate: '2026-04-23',
        endDate: '2026-04-27',
        currency: 'EUR',
        totalConversions: 6,
        totalConversionValue: 120,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          { platform: 'google', accountId: 'account-1', accountName: 'Search Account', campaignId: 'campaign-1', campaignName: 'Alpha Search', status: 'ACTIVE', conversionKey: 'purchase', conversionLabel: 'Purchase', sourceLabel: 'Completed in-app purchases', count: 6, value: 120, availability: 'full' },
        ],
      },
      funnelImpactSignalsResponse: {
        currency: 'EUR',
        audienceMetric: 'growth',
        series: [
          {
            key: 'audience:instagram:ig-1',
            label: 'Instagram · @brand',
            type: 'audience_growth',
            provider: 'instagram',
            sourceId: 'ig-1',
            sourceName: '@brand',
            data: [{ date: '2026-04-24', value: 8, newAudience: 15, audienceLoss: 7, audienceGrowth: 8, audienceSize: 1208 }],
          },
        ],
        sources: {
          spend: [],
          audience: [{ selectionId: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null }],
          selectedAudience: [{ selectionId: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null }],
          payments: [],
        },
      },
    }), '/app/reports/audience');

    expect(screen.getByRole('heading', { name: 'Audience Impact' })).toBeInTheDocument();
    expect(container.querySelector('.audience-impact-report.business-report-section')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Time period' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Acquisition vs Churn' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Directional ratios' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience leak rate' })).toBeInTheDocument();
    expect(screen.getByText('180% losses per acquisition.')).toBeInTheDocument();
    const audienceEfficiency = screen.getByRole('heading', { name: 'Audience Efficiency' }).closest('section') as HTMLElement;
    const paybackCard = within(audienceEfficiency).getByRole('heading', { name: 'Audience Payback Signal' }).closest('article') as HTMLElement;
    const costCard = within(audienceEfficiency).getByRole('heading', { name: 'Cost Per New Audience Member' }).closest('article') as HTMLElement;
    const netChangeCard = within(audienceEfficiency).getByRole('heading', { name: 'Net Audience Change' }).closest('article') as HTMLElement;
    const churnCard = within(audienceEfficiency).getByRole('heading', { name: 'Audience Churn and Leakage' }).closest('article') as HTMLElement;
    const revenueCard = within(audienceEfficiency).getByRole('heading', { name: 'Net Cash per New Audience Member' }).closest('article') as HTMLElement;
    const delayedCard = within(audienceEfficiency).getByRole('heading', { name: 'Delayed Payment Signal' }).closest('article') as HTMLElement;
    expect(within(paybackCard).getByText('€12.89 directional revenue per €13.33 audience cost.')).toBeInTheDocument();
    expect(within(costCard).getByText('€13.33 cost per new audience member.')).toBeInTheDocument();
    expect(within(netChangeCard).getByText('-12 net audience change.')).toBeInTheDocument();
    expect(within(churnCard).getByText('n/a churn · 180% leakage')).toBeInTheDocument();
    expect(within(revenueCard).getByText('€12.89 directional revenue per new audience member.')).toBeInTheDocument();
    expect(within(delayedCard).getByText('No delayed payment signal yet.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Spend sources' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience sources' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payment sources' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader', { name: 'New audience' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Conversion breakdown' })).toBeInTheDocument();
    const conversionBreakdown = screen.getByRole('heading', { name: 'Conversion breakdown' }).closest('section') as HTMLElement;
    expect(screen.getByText('Completed in-app purchases')).toBeInTheDocument();
    expect(within(conversionBreakdown).queryByRole('columnheader', { name: 'Platform' })).not.toBeInTheDocument();
    expect(within(conversionBreakdown).queryByText('Google')).not.toBeInTheDocument();
    expect(screen.getAllByText('Google').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Instagram').length).toBeGreaterThan(0);
    expect(screen.getAllByText('WayForPay').length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: 'Conversion mix' })).not.toBeInTheDocument();
  });

  it('shows sent and received organic social replies separately', () => {
    renderReportsPageContent(createProps({
      organicSocialResponse: {
        dateFrom: '2026-04-23',
        dateTo: '2026-04-27',
        providers: ['threads'],
        rows: [{
          date: '2026-04-24',
          provider: 'threads',
          providerLabel: 'Threads',
          externalAccountId: 'threads-1',
          sourceName: '@brand',
          sourceUsername: 'brand',
          timezone: null,
          postsPublished: 2,
          repliesSent: 4,
          repliesReceived: 7,
          followerCount: 120,
          followerDelta: 3,
          impressions: 900,
          views: 800,
          profileViews: 20,
          reach: 650,
          engagements: 30,
          rawMetrics: null,
          rawPayload: null,
        }],
        totals: {
          postsPublished: 2,
          repliesSent: 4,
          repliesReceived: 7,
          followerDelta: 3,
          followerCountEndOfPeriod: 120,
          impressions: 900,
          views: 800,
          profileViews: 20,
          reach: 650,
          engagements: 30,
        },
      },
    }), '/app/reports/audience');

    expect(screen.queryByRole('heading', { name: 'Organic social' })).not.toBeInTheDocument();

    const audienceChannelsPanel = screen.getByRole('heading', { name: 'Audience channels' }).closest('article') as HTMLElement;
    expect(within(audienceChannelsPanel).getByRole('table', { name: 'Audience channel metrics' })).toBeInTheDocument();
    expect(within(audienceChannelsPanel).getAllByText('Replies sent').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).getAllByText('Replies received').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).getAllByText('Impressions').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).queryByText('Views')).not.toBeInTheDocument();
    expect(within(audienceChannelsPanel).queryByText('Profile views')).not.toBeInTheDocument();
    expect(within(audienceChannelsPanel).getAllByText('Reach').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Replies sent' })).toBeInTheDocument();
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Replies received' })).toBeInTheDocument();
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Impressions' })).toBeInTheDocument();
    expect(within(audienceChannelsPanel).queryByRole('columnheader', { name: 'Views' })).not.toBeInTheDocument();
    expect(within(audienceChannelsPanel).queryByRole('columnheader', { name: 'Profile views' })).not.toBeInTheDocument();
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Reach' })).toBeInTheDocument();
    expect(within(audienceChannelsPanel).getByText('@brand')).toBeInTheDocument();
    expect(within(audienceChannelsPanel).getAllByText('Threads').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).getAllByText('4').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).getAllByText('7').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).getAllByText('900').length).toBeGreaterThan(0);
    expect(within(audienceChannelsPanel).queryByText('800')).not.toBeInTheDocument();
    expect(within(audienceChannelsPanel).queryByText('20')).not.toBeInTheDocument();
    expect(within(audienceChannelsPanel).getAllByText('650').length).toBeGreaterThan(0);
  });

  it('shows Facebook page names below the audience channel network', () => {
    renderReportsPageContent(createProps({
      organicSocialResponse: {
        dateFrom: '2026-04-23',
        dateTo: '2026-04-27',
        providers: ['facebook_page'],
        rows: [{
          date: '2026-04-24',
          provider: 'facebook_page',
          providerLabel: 'Facebook Pages',
          externalAccountId: 'page-1',
          sourceName: 'Brand Page',
          sourceUsername: null,
          timezone: null,
          postsPublished: 1,
          repliesSent: 0,
          repliesReceived: 2,
          followerCount: 350,
          followerDelta: 6,
          impressions: 1200,
          views: null,
          profileViews: 14,
          reach: 900,
          engagements: 45,
          rawMetrics: null,
          rawPayload: null,
        }],
        totals: {
          postsPublished: 1,
          repliesSent: 0,
          repliesReceived: 2,
          followerDelta: 6,
          followerCountEndOfPeriod: 350,
          impressions: 1200,
          views: 0,
          profileViews: 14,
          reach: 900,
          engagements: 45,
        },
      },
    }), '/app/reports/audience');

    const audienceChannelsPanel = screen.getByRole('heading', { name: 'Audience channels' }).closest('article') as HTMLElement;
    const facebookRow = within(audienceChannelsPanel).getByText('Brand Page').closest('tr') as HTMLElement;

    expect(within(facebookRow).getByText('Facebook Pages')).toBeInTheDocument();
    expect(within(facebookRow).getByText('Brand Page')).toBeInTheDocument();
  });

  it('shows previous-period change pills in Audience channels metric cells', () => {
    renderReportsPageContent(createProps({
      organicSocialResponse: {
        dateFrom: '2026-04-23',
        dateTo: '2026-04-27',
        providers: ['instagram'],
        rows: [{
          date: '2026-04-24',
          provider: 'instagram',
          providerLabel: 'Instagram',
          externalAccountId: 'ig-1',
          sourceName: '@brandig',
          sourceUsername: 'brandig',
          timezone: null,
          postsPublished: 4,
          repliesSent: 2,
          repliesReceived: 6,
          followerCount: 150,
          followerDelta: 10,
          impressions: null,
          views: 1200,
          profileViews: 80,
          reach: 900,
          engagements: 60,
          rawMetrics: null,
          rawPayload: null,
        }],
        totals: {
          postsPublished: 4,
          repliesSent: 2,
          repliesReceived: 6,
          followerDelta: 10,
          followerCountEndOfPeriod: 150,
          impressions: 0,
          views: 1200,
          profileViews: 80,
          reach: 900,
          engagements: 60,
        },
      },
      organicSocialComparisonResponse: {
        dateFrom: '2026-04-18',
        dateTo: '2026-04-22',
        providers: ['instagram'],
        rows: [{
          date: '2026-04-20',
          provider: 'instagram',
          providerLabel: 'Instagram',
          externalAccountId: 'ig-1',
          sourceName: '@brandig',
          sourceUsername: 'brandig',
          timezone: null,
          postsPublished: 2,
          repliesSent: 1,
          repliesReceived: 3,
          followerCount: 100,
          followerDelta: 5,
          impressions: 1000,
          views: 1000,
          profileViews: 40,
          reach: 600,
          engagements: 30,
          rawMetrics: null,
          rawPayload: null,
        }],
        totals: {
          postsPublished: 2,
          repliesSent: 1,
          repliesReceived: 3,
          followerDelta: 5,
          followerCountEndOfPeriod: 100,
          impressions: 1000,
          views: 1000,
          profileViews: 40,
          reach: 600,
          engagements: 30,
        },
      },
      funnelImpactSignalsResponse: {
        series: [{
          type: 'audience_growth',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brandig',
          data: [{ date: '2026-04-24', value: 12, newAudience: 15, audienceLoss: 3, audienceGrowth: 12, audienceSize: 150 }],
        }],
      },
      funnelImpactComparisonSignalsResponse: {
        series: [{
          type: 'audience_growth',
          provider: 'instagram',
          sourceId: 'ig-1',
          sourceName: '@brandig',
          data: [{ date: '2026-04-20', value: 8, newAudience: 10, audienceLoss: 2, audienceGrowth: 8, audienceSize: 100 }],
        }],
      },
    }), '/app/reports/audience');

    const audienceChannelsPanel = screen.getByRole('heading', { name: 'Audience channels' }).closest('article') as HTMLElement;
    const instagramRow = within(audienceChannelsPanel).getByText('@brandig').closest('tr') as HTMLElement;

    expect(within(instagramRow).getByLabelText('New audience change +50% vs previous period')).toHaveTextContent('+50%');
    expect(within(instagramRow).getByLabelText('Net audience change +50% vs previous period')).toHaveTextContent('+50%');
    expect(within(instagramRow).getByLabelText('Followers change +50% vs previous period')).toHaveTextContent('+50%');
    expect(within(instagramRow).getByLabelText('Impressions change +20% vs previous period')).toHaveTextContent('+20%');
    expect(within(instagramRow).getByLabelText('Profile views change +100% vs previous period')).toHaveTextContent('+100%');
  });

  it('adds derived audience channel efficiency metrics with reusable fallbacks', () => {
    renderReportsPageContent(createProps({
      organicSocialResponse: {
        dateFrom: '2026-04-23',
        dateTo: '2026-04-27',
        providers: ['reddit', 'x', 'threads'],
        rows: [
          {
            date: '2026-04-24',
            provider: 'reddit',
            providerLabel: 'Reddit',
            externalAccountId: 'reddit-1',
            sourceName: 'r/brand',
            sourceUsername: 'r/brand',
            timezone: null,
            postsPublished: 2,
            repliesSent: 3,
            repliesReceived: 1,
            followerCount: 50,
            followerDelta: 4,
            impressions: null,
            views: 2400,
            profileViews: null,
            reach: null,
            engagements: 12,
            rawMetrics: null,
            rawPayload: null,
          },
          {
            date: '2026-04-24',
            provider: 'x',
            providerLabel: 'X',
            externalAccountId: 'x-1',
            sourceName: '@brandx',
            sourceUsername: 'brandx',
            timezone: null,
            postsPublished: 2,
            repliesSent: 1,
            repliesReceived: 0,
            followerCount: 120,
            followerDelta: 2,
            impressions: 800,
            views: 2400,
            profileViews: null,
            reach: null,
            engagements: 8,
            rawMetrics: null,
            rawPayload: null,
          },
          {
            date: '2026-04-24',
            provider: 'threads',
            providerLabel: 'Threads',
            externalAccountId: 'threads-1',
            sourceName: '@brandthreads',
            sourceUsername: 'brandthreads',
            timezone: null,
            postsPublished: 1,
            repliesSent: 1,
            repliesReceived: 0,
            followerCount: 4,
            followerDelta: -1,
            impressions: 100,
            views: 100,
            profileViews: null,
            reach: null,
            engagements: 1,
            rawMetrics: null,
            rawPayload: null,
          },
        ],
        totals: {
          postsPublished: 5,
          repliesSent: 5,
          repliesReceived: 1,
          followerDelta: 5,
          followerCountEndOfPeriod: 174,
          impressions: 900,
          views: 4900,
          profileViews: 0,
          reach: 0,
          engagements: 21,
        },
      },
      organicSocialComparisonResponse: {
        dateFrom: '2026-04-18',
        dateTo: '2026-04-22',
        providers: ['reddit'],
        rows: [{
          date: '2026-04-20',
          provider: 'reddit',
          providerLabel: 'Reddit',
          externalAccountId: 'reddit-1',
          sourceName: 'r/brand',
          sourceUsername: 'r/brand',
          timezone: null,
          postsPublished: 2,
          repliesSent: 1,
          repliesReceived: 0,
          followerCount: 48,
          followerDelta: 2,
          impressions: null,
          views: 1200,
          profileViews: null,
          reach: null,
          engagements: 4,
          rawMetrics: null,
          rawPayload: null,
        }],
        totals: {
          postsPublished: 2,
          repliesSent: 1,
          repliesReceived: 0,
          followerDelta: 2,
          followerCountEndOfPeriod: 48,
          impressions: 0,
          views: 1200,
          profileViews: 0,
          reach: 0,
          engagements: 4,
        },
      },
      funnelImpactSignalsResponse: {
        series: [
          {
            type: 'audience_growth',
            provider: 'reddit',
            sourceId: 'reddit-1',
            sourceName: 'r/brand',
            data: [{ date: '2026-04-24', value: 4, newAudience: 5, audienceLoss: 1, audienceGrowth: 4, audienceSize: 54 }],
          },
        ],
      },
      funnelImpactComparisonSignalsResponse: {
        series: [{
          type: 'audience_growth',
          provider: 'reddit',
          sourceId: 'reddit-1',
          sourceName: 'r/brand',
          data: [{ date: '2026-04-20', value: 2, newAudience: 2, audienceLoss: 0, audienceGrowth: 2, audienceSize: 48 }],
        }],
      },
    }), '/app/reports/audience');

    const audienceChannelsPanel = screen.getByRole('heading', { name: 'Audience channels' }).closest('article') as HTMLElement;
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Impressions per post' })).toBeInTheDocument();
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Posts per net follower' })).toBeInTheDocument();
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Replies sent per net follower' })).toBeInTheDocument();

    const redditRow = within(audienceChannelsPanel).getByText('r/brand').closest('tr') as HTMLElement;
    expect(within(redditRow).getByText('Reddit')).toBeInTheDocument();
    expect(within(redditRow).getByText('1.2k')).toBeInTheDocument();
    expect(within(redditRow).getByText('0.5')).toBeInTheDocument();
    expect(within(redditRow).getByText('0.75')).toBeInTheDocument();
    expect(within(redditRow).getByLabelText('Impressions per post change +100% vs previous period')).toHaveTextContent('+100%');
    expect(within(redditRow).getByLabelText('Posts per net follower change -50% vs previous period')).toHaveTextContent('-50%');
    expect(within(redditRow).getByLabelText('Replies sent per net follower change +50% vs previous period')).toHaveTextContent('+50%');

    const xRow = within(audienceChannelsPanel).getByText('@brandx').closest('tr') as HTMLElement;
    expect(within(xRow).getByText('X')).toBeInTheDocument();
    expect(within(xRow).getByText('400')).toBeInTheDocument();
    expect(within(xRow).getAllByText('1')).toHaveLength(2);
    expect(within(xRow).getByText('0.5')).toBeInTheDocument();

    const threadsRow = within(audienceChannelsPanel).getByText('@brandthreads').closest('tr') as HTMLElement;
    expect(within(threadsRow).getByText('Threads')).toBeInTheDocument();
    expect(within(threadsRow).getAllByText('Negative growth')).toHaveLength(2);
  });

  it('shows profile views only when a connected organic network supports them', () => {
    renderReportsPageContent(createProps({
      organicSocialResponse: {
        dateFrom: '2026-04-23',
        dateTo: '2026-04-27',
        providers: ['instagram', 'x'],
        rows: [
          {
            date: '2026-04-24',
            provider: 'instagram',
            providerLabel: 'Instagram',
            externalAccountId: 'ig-1',
            sourceName: '@brandig',
            sourceUsername: 'brandig',
            timezone: null,
            postsPublished: 1,
            repliesSent: 0,
            repliesReceived: 2,
            followerCount: 300,
            followerDelta: 5,
            impressions: null,
            views: 1200,
            profileViews: 44,
            reach: 900,
            engagements: 60,
            rawMetrics: null,
            rawPayload: null,
          },
          {
            date: '2026-04-24',
            provider: 'x',
            providerLabel: 'X',
            externalAccountId: 'x-1',
            sourceName: '@brandx',
            sourceUsername: 'brandx',
            timezone: null,
            postsPublished: 1,
            repliesSent: 0,
            repliesReceived: 1,
            followerCount: 120,
            followerDelta: 1,
            impressions: 700,
            views: 700,
            profileViews: null,
            reach: null,
            engagements: 20,
            rawMetrics: null,
            rawPayload: null,
          },
        ],
        totals: {
          postsPublished: 2,
          repliesSent: 0,
          repliesReceived: 3,
          followerDelta: 6,
          followerCountEndOfPeriod: 420,
          impressions: 700,
          views: 1900,
          profileViews: 44,
          reach: 900,
          engagements: 80,
        },
      },
    }), '/app/reports/audience');

    const audienceChannelsPanel = screen.getByRole('heading', { name: 'Audience channels' }).closest('article') as HTMLElement;
    expect(within(audienceChannelsPanel).queryByRole('columnheader', { name: 'Views' })).not.toBeInTheDocument();
    expect(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Profile views' })).toBeInTheDocument();

    const instagramRow = within(audienceChannelsPanel).getByText('@brandig').closest('tr') as HTMLElement;
    const xRow = within(audienceChannelsPanel).getByText('@brandx').closest('tr') as HTMLElement;
    expect(within(instagramRow).getByText('1,200')).toBeInTheDocument();
    expect(within(instagramRow).getByText('44')).toBeInTheDocument();
    const profileViewsIndex = within(audienceChannelsPanel).getAllByRole('columnheader')
      .indexOf(within(audienceChannelsPanel).getByRole('columnheader', { name: 'Profile views' }));
    expect(within(xRow).getAllByRole('cell')[profileViewsIndex]).toHaveTextContent('n/a');
  });

  it('renders one audience growth card per social network above the channel table', () => {
    renderReportsPageContent(createProps({
      organicSocialResponse: {
        dateFrom: '2026-04-23',
        dateTo: '2026-04-27',
        providers: ['threads', 'x'],
        rows: [
          {
            date: '2026-04-24',
            provider: 'threads',
            providerLabel: 'Threads',
            externalAccountId: 'threads-1',
            sourceName: '@brand',
            sourceUsername: 'brand',
            timezone: null,
            postsPublished: 2,
            repliesSent: 1,
            repliesReceived: 1,
            followerCount: 1000,
            followerDelta: 2,
            impressions: 2000,
            views: 0,
            profileViews: null,
            reach: 1800,
            engagements: 100,
            rawMetrics: null,
            rawPayload: null,
          },
          {
            date: '2026-04-25',
            provider: 'threads',
            providerLabel: 'Threads',
            externalAccountId: 'threads-1',
            sourceName: '@brand',
            sourceUsername: 'brand',
            timezone: null,
            postsPublished: 2,
            repliesSent: 0,
            repliesReceived: 3,
            followerCount: 1003,
            followerDelta: 3,
            impressions: 3000,
            views: 0,
            profileViews: null,
            reach: 2600,
            engagements: 150,
            rawMetrics: null,
            rawPayload: null,
          },
          {
            date: '2026-04-24',
            provider: 'x',
            providerLabel: 'X',
            externalAccountId: 'x-1',
            sourceName: '@brandx',
            sourceUsername: 'brandx',
            timezone: null,
            postsPublished: 1,
            repliesSent: 2,
            repliesReceived: 0,
            followerCount: 500,
            followerDelta: 0,
            impressions: 10000,
            views: 10000,
            profileViews: null,
            reach: 0,
            engagements: 10,
            rawMetrics: null,
            rawPayload: null,
          },
          {
            date: '2026-04-25',
            provider: 'x',
            providerLabel: 'X',
            externalAccountId: 'x-1',
            sourceName: '@brandx',
            sourceUsername: 'brandx',
            timezone: null,
            postsPublished: 1,
            repliesSent: 1,
            repliesReceived: 0,
            followerCount: 500,
            followerDelta: 0,
            impressions: 12000,
            views: 12000,
            profileViews: null,
            reach: 0,
            engagements: 10,
            rawMetrics: null,
            rawPayload: null,
          },
        ],
        totals: {
          postsPublished: 6,
          repliesSent: 4,
          repliesReceived: 4,
          followerDelta: 5,
          followerCountEndOfPeriod: 1503,
          impressions: 27000,
          views: 22000,
          profileViews: 0,
          reach: 4400,
          engagements: 270,
        },
      },
    }), '/app/reports/audience');

    const audienceChannelsPanel = screen.getByRole('heading', { name: 'Audience channels' }).closest('article') as HTMLElement;
    const cardGrid = audienceChannelsPanel.querySelector('.audience-channel-card-grid') as HTMLElement;
    const tableShell = audienceChannelsPanel.querySelector('.audience-channel-table-shell') as HTMLElement;
    const cards = Array.from(cardGrid.querySelectorAll('.audience-channel-growth-card'));

    expect(cards).toHaveLength(2);
    expect(Boolean(cardGrid.compareDocumentPosition(tableShell) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(within(cardGrid).getByText('Threads Audience Growth')).toBeInTheDocument();
    expect(within(cardGrid).getByText('X Audience Growth')).toBeInTheDocument();
    expect(within(cardGrid).getByText(/50\/100/)).toBeInTheDocument();
    expect(within(cardGrid).getByText('Healthy attention')).toBeInTheDocument();
    expect(within(cardGrid).getByText('High reach, weak follower conversion')).toBeInTheDocument();
    expect(within(cardGrid).getByText('5K impressions · 5% engagement · +5 followers')).toBeInTheDocument();
    expect(cardGrid.querySelectorAll('.business-mini-sparkline')).toHaveLength(2);
    expect(within(audienceChannelsPanel).getByRole('table', { name: 'Audience channel metrics' })).toBeInTheDocument();
  });

  it('shows safe audience efficiency fallbacks when acquisition data is unavailable', () => {
    renderReportsPageContent(createProps({
      funnelImpactResponse: {
        ...funnelImpactResponse,
        totals: {
          ...funnelImpactResponse.totals,
          newAudience: 0,
          audienceLoss: 0,
          netAudienceChange: 0,
          spend: 100,
          netRevenue: 50,
        },
        daily: [
          { ...funnelImpactResponse.daily[0], spend: 100, newAudience: 0, audienceLoss: 0, netAudienceChange: 0, netRevenue: 50 },
          { ...funnelImpactResponse.daily[1], spend: 0, newAudience: 0, audienceLoss: 0, netAudienceChange: 0, netRevenue: 0 },
        ],
        dataQuality: { ...funnelImpactResponse.dataQuality, hasAudience: false },
      },
    }), '/app/reports/audience');

    const audienceEfficiency = screen.getByRole('heading', { name: 'Audience Efficiency' }).closest('section') as HTMLElement;
    expect(screen.getByText('No audience acquisition data detected.')).toBeInTheDocument();
    expect(within(audienceEfficiency).getByText('No audience cost signal yet.')).toBeInTheDocument();
    expect(within(audienceEfficiency).getByText('No payback signal yet.')).toBeInTheDocument();
    expect(within(audienceEfficiency).getByText('Missing audience movement data.')).toBeInTheDocument();
    expect(within(audienceEfficiency).getByText('n/a churn · n/a leakage')).toBeInTheDocument();
    expect(within(audienceEfficiency).getByText('No revenue-per-audience signal yet.')).toBeInTheDocument();
    expect(within(audienceEfficiency).getByText('No delayed payment signal yet.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('surfaces audience data-quality notes for direct organic-only filters', () => {
    renderReportsPageContent(createProps({
      coreFunnelResponse: null,
      funnelImpactPaymentsResponse: null,
      funnelImpactSignalsResponse: null,
      funnelImpactResponse: {
        ...funnelImpactResponse,
        totals: {
          ...funnelImpactResponse.totals,
          spend: 0,
          newAudience: 0,
          audienceLoss: 0,
          netAudienceChange: 0,
          paymentsCount: 0,
          uniquePayers: 0,
          grossRevenue: 0,
          refunds: 0,
          netRevenue: 0,
          cashToSpend: null,
          costPerAudienceMember: null,
          costPerPayer: null,
        },
        daily: [],
        dataQuality: {
          hasSpend: false,
          hasAudience: false,
          hasPayments: false,
          overlappingDays: 0,
          confidence: 'low' as const,
          attributionConfidence: 'directional' as const,
          notes: ['Selected direct audience channel sources do not produce funnel audience signals.'],
        },
      },
    }), '/app/reports/audience');

    expect(screen.getByText('Selected direct audience channel sources do not produce funnel audience signals.')).toBeInTheDocument();
    expect(screen.getByText(/Attribution confidence: directional/i)).toBeInTheDocument();
  });

  it('renders the backend directional audience payback signal in the existing payback card', () => {
    renderReportsPageContent(createProps({
      funnelImpactResponse: {
        ...funnelImpactResponse,
        paybackSignal: {
          paybackStatus: 'visible_after_growth',
          explanation: 'Audience growth was followed by stronger payment activity 7 days later.',
          confidence: 'directional',
          directionalOnly: true,
          metrics: {
            ...paybackSignalMetrics,
            delayedPaymentSignal: {
              lagDays: 7,
              targetMetric: 'netRevenue',
              afterGrowthAverage: 90,
              baselineAverage: 20,
              growthDayCount: 4,
              targetActiveDays: 3,
            },
          },
          missingData: [],
          supportingSignals: [
            'Cost per new audience member: €13.33.',
            'Payment activity averaged €90 7 days after growth days.',
          ],
          caveats: ['Payback signal is directional because campaign-level attribution is weak.'],
        },
      },
    }), '/app/reports/audience');

    const audienceEfficiency = screen.getByRole('heading', { name: 'Audience Efficiency' }).closest('section') as HTMLElement;
    const paybackCard = within(audienceEfficiency).getByRole('heading', { name: 'Audience Payback Signal' }).closest('article') as HTMLElement;

    expect(within(paybackCard).getByText('Audience growth was followed by stronger payment activity 7 days later.')).toBeInTheDocument();
    expect(within(paybackCard).getByText(/Confidence: directional\./)).toBeInTheDocument();
    expect(within(paybackCard).getByText(/Payback signal is directional because campaign-level attribution is weak\./)).toBeInTheDocument();
  });

  it('uses net audience change in audience source tables when net-growth basis is selected', () => {
    renderReportsPageContent(createProps({
      audienceCalculationMode: 'net_growth',
      funnelImpactResponse: {
        ...funnelImpactResponse,
        totals: { ...funnelImpactResponse.totals, newAudience: 20, audienceLoss: 8, netAudienceChange: 12 },
      },
      funnelImpactSignalsResponse: {
        currency: 'EUR',
        audienceMetric: 'growth',
        series: [
          {
            key: 'audience:instagram:ig-1',
            label: 'Instagram · @brand',
            type: 'audience_growth',
            provider: 'instagram',
            sourceId: 'ig-1',
            sourceName: '@brand',
            data: [{ date: '2026-04-24', value: 12, newAudience: 20, audienceLoss: 8, audienceGrowth: 12, audienceSize: 1212 }],
          },
          {
            key: 'audience:instagram:ig-2',
            label: 'Instagram · @backup',
            type: 'audience_growth',
            provider: 'instagram',
            sourceId: 'ig-2',
            sourceName: '@backup',
            data: [{ date: '2026-04-24', value: -8, newAudience: 2, audienceLoss: 10, audienceGrowth: -8, audienceSize: 904 }],
          },
        ],
        sources: {
          spend: [],
          audience: [
            { selectionId: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
            { selectionId: 'audience-2', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-2', sourceName: '@backup', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
          ],
          selectedAudience: [
            { selectionId: 'audience-1', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-1', sourceName: '@brand', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
            { selectionId: 'audience-2', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-2', sourceName: '@backup', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
          ],
          payments: [],
        },
      },
    }), '/app/reports/audience');

    const audienceSources = screen.getByRole('heading', { name: 'Audience sources' }).closest('article') as HTMLElement;
    expect(within(audienceSources).getByRole('columnheader', { name: 'Net audience change' })).toBeInTheDocument();
    expect(within(audienceSources).getByRole('columnheader', { name: 'Share of movement' })).toBeInTheDocument();
    expect(within(audienceSources).getByText('12')).toBeInTheDocument();
    expect(within(audienceSources).getByText('-8')).toBeInTheDocument();
    expect(within(audienceSources).queryByText('20')).not.toBeInTheDocument();
  });

  it('sorts audience source rows by new followers', () => {
    renderReportsPageContent(createProps({
      funnelImpactResponse: {
        ...funnelImpactResponse,
        totals: { ...funnelImpactResponse.totals, newAudience: 17, audienceLoss: 1, netAudienceChange: 16 },
      },
      funnelImpactSignalsResponse: {
        currency: 'EUR',
        audienceMetric: 'growth',
        series: [
          {
            key: 'audience:instagram:ig-low',
            label: 'Instagram · @low',
            type: 'audience_growth',
            provider: 'instagram',
            sourceId: 'ig-low',
            sourceName: '@low',
            data: [{ date: '2026-04-24', value: 4, newAudience: 4, audienceLoss: 0, audienceGrowth: 4, audienceSize: 104 }],
          },
          {
            key: 'audience:instagram:ig-high',
            label: 'Instagram · @high',
            type: 'audience_growth',
            provider: 'instagram',
            sourceId: 'ig-high',
            sourceName: '@high',
            data: [{ date: '2026-04-24', value: 12, newAudience: 13, audienceLoss: 1, audienceGrowth: 12, audienceSize: 213 }],
          },
        ],
        sources: {
          spend: [],
          audience: [
            { selectionId: 'audience-low', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-low', sourceName: '@low', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
            { selectionId: 'audience-high', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-high', sourceName: '@high', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
          ],
          selectedAudience: [
            { selectionId: 'audience-low', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-low', sourceName: '@low', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
            { selectionId: 'audience-high', provider: 'instagram', providerLabel: 'Instagram', sourceId: 'ig-high', sourceName: '@high', isSelected: true, status: 'CONNECTED', lastSyncedAt: null, metadata: null },
          ],
          payments: [],
        },
      },
    }), '/app/reports/audience');

    const audienceSources = screen.getByRole('heading', { name: 'Audience sources' }).closest('article') as HTMLElement;
    const sourceRows = Array.from(audienceSources.querySelectorAll('tbody tr')).map((row) => row.textContent || '');

    expect(sourceRows[0]).toContain('@High');
    expect(sourceRows[1]).toContain('@Low');
  });

  it('keeps the audience conversion breakdown section with an empty state when no conversion data exists', () => {
    renderReportsPageContent(createProps({
      conversionBreakdownSummary: {
        startDate: '2026-04-23',
        endDate: '2026-04-27',
        currency: 'EUR',
        totalConversions: 0,
        totalConversionValue: 0,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [],
      },
      conversionRanking: [],
    }), '/app/reports/audience');

    expect(screen.getByRole('heading', { name: 'Conversion breakdown' })).toBeInTheDocument();
    expect(screen.getByText('No tracked conversion events were recorded for the selected range.')).toBeInTheDocument();
  });

  it('keeps conversion breakdown data out of the redesigned ads tab', () => {
    renderReportsPageContent(createProps({
      conversionBreakdownSummary: {
        startDate: '2026-04-23',
        endDate: '2026-04-27',
        currency: 'EUR',
        totalConversions: 6,
        totalConversionValue: 120,
        breakdownAvailability: 'available',
        breakdownNotes: [],
        unsupportedPlatforms: [],
        partialPlatforms: [],
        rows: [
          { platform: 'google', accountId: 'account-1', accountName: 'Search Account', campaignId: 'campaign-1', campaignName: 'Alpha Search', status: 'ACTIVE', conversionKey: 'purchase', conversionLabel: 'Purchase', sourceLabel: 'Completed in-app purchases', count: 6, value: 120, availability: 'full' },
        ],
      },
    }), '/app/reports/ads');

    expect(screen.getByRole('link', { name: 'Ads', current: 'page' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Audience Growth Efficiency Trend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Conversion mix' })).not.toBeInTheDocument();
    expect(screen.queryByText('Completed in-app purchases')).not.toBeInTheDocument();
  });

  it('paginates Ads campaign leaderboard without dropping real rows', async () => {
    const user = userEvent.setup();
    const rows = buildCampaignRows(17);
    renderReportsPageContent(createProps({ searchedRows: rows, sortedRows: rows }), '/app/reports/ads');

    const campaignLeaderboard = screen.getByRole('heading', { name: 'Campaign leaderboard' }).closest('section') as HTMLElement;
    expect(campaignLeaderboard).not.toBeNull();
    expect(within(campaignLeaderboard).getByText('Showing 1 to 15 of 17 campaigns')).toBeInTheDocument();
    expect(within(campaignLeaderboard).getByText('Campaign 1')).toBeInTheDocument();
    expect(within(campaignLeaderboard).getByText('Campaign 15')).toBeInTheDocument();
    expect(within(campaignLeaderboard).queryByText('Campaign 16')).not.toBeInTheDocument();

    await user.click(within(campaignLeaderboard).getByRole('button', { name: 'Next campaign page' }));
    expect(within(campaignLeaderboard).getByText('Showing 16 to 17 of 17 campaigns')).toBeInTheDocument();
    expect(within(campaignLeaderboard).getByText('Campaign 16')).toBeInTheDocument();
    expect(within(campaignLeaderboard).getByText('Campaign 17')).toBeInTheDocument();
  });

  it('shows previous-period change pills in Ads campaign leaderboard metric cells', () => {
    renderReportsPageContent(createProps(), '/app/reports/ads');

    const campaignLeaderboard = screen.getByRole('heading', { name: 'Campaign leaderboard' }).closest('section') as HTMLElement;
    const alphaRow = within(campaignLeaderboard).getByText('Alpha Search').closest('tr') as HTMLElement;

    expect(within(alphaRow).getByLabelText('Spend change +12% vs previous period')).toHaveTextContent('+12%');
    expect(within(alphaRow).getByLabelText('Attributed revenue change +25% vs previous period')).toHaveTextContent('+25%');
    expect(within(alphaRow).getByLabelText('Impr. change +18% vs previous period')).toHaveTextContent('+18%');
    expect(within(alphaRow).getByLabelText('Clicks change +9% vs previous period')).toHaveTextContent('+9%');
    expect(within(alphaRow).getByLabelText('CTR change +4% vs previous period')).toHaveTextContent('+4%');
    expect(within(alphaRow).getByLabelText('CPC change -7% vs previous period')).toHaveTextContent('-7%');
  });

  it('shows the full audience report skeleton while initial audience data loads', () => {
    renderReportsPageContent(createProps({
      funnelImpactLoading: true,
      funnelImpactResponse: null,
    }), '/app/reports/audience');

    expect(screen.getByRole('region', { name: 'Loading audience impact' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('heading', { name: 'Audience Impact' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Acquisition vs Churn' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Directional ratios' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Spend sources' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience sources' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payment sources' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Conversion breakdown' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mobile Attribution' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Telegram acquisition' })).toBeInTheDocument();
    expect(screen.queryByText('Building audience impact from spend, audience signals, and revenue.')).not.toBeInTheDocument();
  });

  it('shows a core funnel skeleton instead of loading copy on the General tab', () => {
    const { container } = renderReportsPageContent(createProps({
      coreFunnelLoading: true,
      coreFunnelResponse: null,
    }), '/app/reports/general');

    expect(screen.queryByText('Building core funnel from spend, intent, audience growth, and revenue.')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading core funnel' })).toBeInTheDocument();
    expect(container.querySelector('.adpulse-funnel-block .chart-skeleton .overview-chart--skeleton')).not.toBeNull();
  });

  it('shows a flow skeleton while Ads flow data loads', () => {
    const { container } = renderReportsPageContent(createProps({
      coreFunnelLoading: true,
      coreFunnelResponse: null,
    }), '/app/reports/ads');

    expect(screen.getByRole('heading', { name: 'Flow Overview' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading flow' })).toBeInTheDocument();
    expect(screen.queryByText('Connect campaign, channel, and payment sources to see your flow.')).not.toBeInTheDocument();
    expect(container.querySelector('.adpulse-flow-block .chart-skeleton .overview-chart--skeleton')).not.toBeNull();
  });

  it('keeps the audience skeleton when only the payments have arrived', () => {
    renderReportsPageContent(createProps({ funnelImpactLoading: true, funnelImpactSignalsResponse: null }), '/app/reports/audience');

    expect(screen.getByRole('region', { name: 'Loading audience impact' })).toBeInTheDocument();
  });

  it('says that audience data failed to load instead of showing zeros', () => {
    const { container } = renderReportsPageContent(createProps({ funnelImpactLoading: false, funnelImpactSignalsResponse: null }), '/app/reports/audience');

    expect(screen.getByText(/Audience and spend data could not be loaded/)).toBeInTheDocument();
    expect(container.querySelector('.audience-metric-pair')).toBeNull();
  });

  it('shows business impact card skeletons instead of loading copy on the Business tab', () => {
    const { container } = renderReportsPageContent(createProps({
      funnelImpactLoading: true,
      funnelImpactResponse: null,
    }), '/app/reports/business');

    expect(screen.queryByText('Building business impact from spend, audience, and payment sources.')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading business impact' })).toBeInTheDocument();
    expect(container.querySelector('.business-impact-skeleton .loading-skeleton')).not.toBeNull();
    expect(container.querySelector('.business-impact-secondary-skeleton .loading-skeleton')).not.toBeNull();
  });

  it('renders available Business Impact cards while other tab data is still loading', () => {
    const { container } = renderReportsPageContent(createProps({
      coreFunnelLoading: true,
      coreFunnelResponse: null,
      funnelImpactLoading: false,
      funnelImpactResponse,
    }), '/app/reports/business');

    expect(screen.queryByRole('status', { name: 'Loading business impact' })).not.toBeInTheDocument();
    expect(container.querySelector('.business-impact-loading-skeleton')).toBeNull();

    const spendCard = screen.getByText('Total Spend').closest('article') as HTMLElement;
    expect(within(spendCard).getByText('€174.49')).toBeInTheDocument();
    expect(spendCard.querySelector('.loading-skeleton--value')).toBeNull();
  });

  it('opens the sales report tab with the payments-only layout', () => {
    const { container } = renderReportsPageContent(createProps({
      paymentsReportLoading: false,
      paymentsReportResponse,
      wayForPayPaymentsReportLoading: false,
      wayForPayPaymentsReportResponse: paymentsReportResponse,
    }), '/app/reports/sales');

    expect(screen.getByRole('link', { name: 'Sales', current: 'page' })).toBeInTheDocument();
    expect(container.querySelector('.report-decision-card')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Monitor sales movement before changing budgets.' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payments Received' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payments Sources' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'History' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Payments over time' })).toBeInTheDocument();
    expect(screen.getByText('Payments slowed down')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Business Impact' })).not.toBeInTheDocument();
  });

  it('switches between the segmented report tabs', async () => {
    const user = userEvent.setup();
    renderReportsPageContent();

    expect(screen.getByRole('link', { name: 'General', current: 'page' })).toHaveAttribute('href', '/app/reports/general');
    expect(screen.getByRole('link', { name: 'Business' })).toHaveAttribute('href', '/app/reports/business');
    expect(screen.getByRole('link', { name: 'Ads' })).toHaveAttribute('href', '/app/reports/ads');

    await user.click(screen.getByRole('link', { name: 'General' }));
    expect(screen.getByRole('link', { name: 'General', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Core Funnel' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Ads' }));
    expect(screen.getByRole('link', { name: 'Ads', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Flow Overview' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Spend distribution' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Campaign leaderboard' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Other' })).toBeInTheDocument();
    expect(screen.getAllByText('Alpha Search').length).toBeGreaterThan(0);

    const flowSection = screen.getByRole('heading', { name: 'Flow Overview' }).closest('section') as HTMLElement;
    const spendDistributionSection = screen.getByRole('heading', { name: 'Spend distribution' }).closest('section') as HTMLElement;
    expect(Boolean(flowSection.compareDocumentPosition(spendDistributionSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    await user.click(screen.getByRole('link', { name: 'Audience' }));
    expect(screen.getByRole('link', { name: 'Audience', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Audience Impact' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Business Impact' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Reports' }));
    expect(screen.getByRole('link', { name: 'Reports', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recent runs' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Business' }));
    expect(screen.getByRole('link', { name: 'Business', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Business Impact' })).toBeInTheDocument();
  });

  it('groups Ads flow payment bubbles by provider and labels attribution share', () => {
    const splitPaymentsResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => stage.key === 'payments'
        ? {
            ...stage,
            value: 280,
            breakdown: [
              { source: 'stripe', value: 180 },
              { source: 'stripe:not_attributed', value: 60 },
              { source: 'paddle', value: 40 },
            ],
          }
        : stage),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe', value: 180 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe:not_attributed', value: 60 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'google', target: 'paddle', value: 40 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: splitPaymentsResponse }), '/app/reports/ads');
    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const links = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasLink = (sourceId: string, targetPattern: RegExp) => links.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));
    const nodeLabels = Array.from(flowGraph.querySelectorAll('.adpulse-flow-node')).map((node) => node.getAttribute('aria-label') || '');
    const hasNode = (pattern: RegExp) => nodeLabels.some((label) => pattern.test(label));
    expect(links).toHaveLength(7);
    expect(hasNode(/Audience \/ Growth/)).toBe(false);
    expect(hasNode(/Not Attributed: No matched ad spend/)).toBe(true);
    expect(hasNode(/Not Attributed: No count, €60\.00 in sales/)).toBe(true);
    // The ad reported 42 conversions. They are not audience growth, so this column does not add them.
    expect(hasNode(/Google Search: No count, €220\.00 in sales|Google Search: No count, €40\.00 in sales/)).toBe(true);
    expect(hasNode(/Instagram:/)).toBe(true);
    expect(hasNode(/Meta:/)).toBe(false);
    expect(hasLink('campaign:google:account-1:campaign-1', /^channel:google_search$/)).toBe(true);
    expect(hasLink('campaign:google:account-1:campaign-1', /^channel:google$/)).toBe(false);
    expect(hasLink('campaign:meta:account-2:campaign-2', /^channel:instagram$/)).toBe(true);
    expect(hasLink('channel:google_search', /^payment:Paddle:/)).toBe(true);
    expect(screen.getByRole('option', { name: 'Stripe' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Stripe (not attributed)' })).not.toBeInTheDocument();
    expect(hasNode(/Stripe: Total EUR €240, 85\.7% of net cash, 25% not attributed/)).toBe(true);
    expect(hasNode(/Paddle: Total EUR €40\.00, 14\.3% of net cash/)).toBe(true);

    const getNodeIndex = (pattern: RegExp) => nodeLabels.findIndex((label) => pattern.test(label));
    expect(getNodeIndex(/^Not Attributed: No matched/)).toBeGreaterThan(getNodeIndex(/^Beta Social:/));
    expect(getNodeIndex(/^Google Search:/)).toBeLessThan(getNodeIndex(/^Instagram:/));
    expect(getNodeIndex(/^Stripe:/)).toBeGreaterThan(getNodeIndex(/^Instagram:/));
  });

  describe('flow conservation', () => {
    const renderFlow = (value: number, breakdown: Array<{ source: string; value: number }>, links: Array<[string, string, number]>, rows = campaignRows) => {
      const response: CoreFunnelDashboardResponse = {
        ...coreFunnelResponse,
        stages: coreFunnelResponse.stages.map((stage) => {
          if (stage.key === 'payments') return { ...stage, value, breakdown };
          // Two channels, so an ad platform without a campaign has no obvious landing channel.
          return stage.key === 'audience' ? { ...stage, value: 30, breakdown: [{ source: 'instagram', value: 10 }, { source: 'telegram', value: 20 }] } : stage;
        }),
        flowLinks: links.map(([source, target, amount]) => ({ sourceStage: 'audience', targetStage: 'payments', source, target, value: amount })),
      };
      const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: response, sortedRows: rows }), '/app/reports/ads');
      const paymentLinks = Array.from(container.querySelectorAll('.adpulse-flow-link'))
        .filter((link) => link.getAttribute('data-target-id')?.startsWith('payment:'))
        .map((link) => ({ source: link.getAttribute('data-source-id'), value: Number(link.getAttribute('data-flow-value')) }));
      return { container, paymentLinks, total: paymentLinks.reduce((sum, link) => sum + link.value, 0) };
    };

    it('shows every payment once, also when its ad platform has no campaign in the table', () => {
      const { paymentLinks, total } = renderFlow(140, [{ source: 'stripe', value: 100 }, { source: 'stripe:not_attributed', value: 40 }], [
        ['tiktok', 'stripe', 100], ['not_attributed', 'stripe:not_attributed', 40],
      ]);

      expect(total).toBeCloseTo(140);
      expect(paymentLinks).toContainEqual({ source: 'channel:tiktok', value: 100 });
    });

    it('nets a refund of an earlier sale and explains one that cannot be drawn', () => {
      const { container, paymentLinks, total } = renderFlow(90, [{ source: 'stripe', value: 100 }, { source: 'stripe:not_attributed', value: -10 }], [
        ['tiktok', 'stripe', 130], ['tiktok', 'stripe', -30], ['not_attributed', 'stripe:not_attributed', -10],
      ]);

      expect(paymentLinks).toHaveLength(1);
      expect(total).toBeCloseTo(100);
      expect(container.textContent).toContain('Net refunds of €10.00 on negative paths reduce the total. The chart draws positive paths.');
      expect(container.querySelector('.adpulse-flow-graph')?.textContent).toContain('€90.00');
    });
  });

  it('leaves ratios out when a filter covers only one side', () => {
    const response: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      ratios: { costPerIntentSignal: 3, netCashPerIntentSignal: null, cashToSpend: null, costPerNetAudienceGrowth: null, netAudienceGrowthPerIntentSignal: null, netCashPerNetAudienceGrowth: null },
      populations: { adsMatchCash: false, adsMatchAudience: false, cashMatchesAudience: true },
    };
    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: response }), '/app/reports/business');
    const strip = container.querySelector('.business-hero-metric-strip') as HTMLElement;

    expect(within(within(strip).getByText('Net cash per intent signal').closest('article') as HTMLElement).getByText('n/a')).toBeInTheDocument();
    expect(within(screen.getByText('Blended cost per payer').closest('article') as HTMLElement).getByText('n/a')).toBeInTheDocument();
  });

  it('keeps not-attributed sales disconnected from campaigns when payment links are unavailable', async () => {
    const user = userEvent.setup();
    const splitPaymentsResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => stage.key === 'payments'
        ? {
            ...stage,
            value: 240,
            breakdown: [
              { source: 'stripe', value: 180 },
              { source: 'stripe:not_attributed', value: 60 },
            ],
          }
        : stage),
      flowLinks: [],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: splitPaymentsResponse }), '/app/reports/ads');
    const stripeSalesOption = screen.getByRole('option', { name: 'Stripe' }) as HTMLOptionElement;
    await user.selectOptions(screen.getByLabelText('Filter sales'), stripeSalesOption.value);
    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;

    expect(container.querySelectorAll('.adpulse-flow-link')).toHaveLength(2);
    expect(within(flowGraph).queryByRole('button', { name: /Alpha Search:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Beta Social:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).getAllByRole('button', { name: /Not Attributed: No (matched ad spend|count, €60\.00 in sales)/ })).toHaveLength(2);
    expect(within(flowGraph).getByRole('button', { name: /Stripe: Total EUR €240, 100% of net cash, 25% not attributed/ })).toBeInTheDocument();
  });

  it('keeps attributed platform paths while grouping attributed and not-attributed sales', async () => {
    const user = userEvent.setup();
    const instagramRows: CampaignRow[] = [{
      ...campaignRows[1],
      accountName: 'Instagram Ads Account',
      campaignName: 'Instagram Growth',
      conversions: 18,
      revenue: 180,
      spend: 80,
    }];
    const instagramFlowResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 80, breakdown: [{ source: 'meta', value: 80 }] };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 18, breakdown: [{ source: 'instagram', value: 18 }] };
        }

        if (stage.key === 'payments') {
          return {
            ...stage,
            value: 240,
            breakdown: [
              { source: 'stripe', value: 180 },
              { source: 'stripe:not_attributed', value: 60 },
            ],
          };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe', value: 180 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'not_attributed', target: 'stripe:not_attributed', value: 60 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: instagramFlowResponse, sortedRows: instagramRows }), '/app/reports/ads');
    let flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const initialLinks = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasInitialLink = (sourceId: string, targetPattern: RegExp) => initialLinks.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));

    expect(within(flowGraph).getByRole('button', { name: /Instagram:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Instagram Growth:/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Meta Campaigns:/ })).not.toBeInTheDocument();
    expect(hasInitialLink('channel:instagram', /^payment:Stripe:/)).toBe(true);
    expect(hasInitialLink('channel:meta', /^payment:Stripe:/)).toBe(false);
    expect(within(flowGraph).getByRole('button', { name: /Stripe: Total EUR €240, 100% of net cash, 25% not attributed/ })).toBeInTheDocument();

    const stripeSalesOption = screen.getByRole('option', { name: 'Stripe' }) as HTMLOptionElement;
    await user.selectOptions(screen.getByLabelText('Filter sales'), stripeSalesOption.value);
    flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;

    expect(within(flowGraph).getByRole('button', { name: /Instagram Growth:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Instagram:/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Meta Campaigns:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Stripe: Total EUR €240, 100% of net cash, 25% not attributed/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Stripe \(not attributed\):/ })).not.toBeInTheDocument();
  });

  it('routes one paid attribution source through multiple campaign destinations', () => {
    const multiDestinationRows: CampaignRow[] = [
      {
        ...campaignRows[1],
        accountId: 'account-meta',
        accountName: 'Meta Social',
        campaignId: 'meta-instagram',
        campaignName: 'Meta Growth to instagram',
        conversions: 10,
        revenue: 200,
        spend: 100,
      },
      {
        ...campaignRows[1],
        accountId: 'account-meta',
        accountName: 'Meta Social',
        campaignId: 'meta-telegram',
        campaignName: 'Meta Broadcast to telegram',
        conversions: 20,
        revenue: 100,
        spend: 50,
      },
    ];
    const multiDestinationResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 150, breakdown: [{ source: 'meta', value: 150 }] };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 30, breakdown: [{ source: 'instagram', value: 10 }, { source: 'telegram', value: 20 }] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 300, breakdown: [{ source: 'stripe', value: 300 }] };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'stripe', value: 300 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: multiDestinationResponse, sortedRows: multiDestinationRows }), '/app/reports/ads');
    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const links = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasLink = (sourceId: string, targetPattern: RegExp) => links.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));

    expect(within(flowGraph).queryByRole('button', { name: /Meta Campaigns:/ })).not.toBeInTheDocument();
    expect(hasLink('campaign:meta:account-meta:meta-instagram', /^channel:instagram$/)).toBe(true);
    expect(hasLink('campaign:meta:account-meta:meta-telegram', /^channel:telegram$/)).toBe(true);
    expect(hasLink('channel:instagram', /^payment:Stripe:/)).toBe(true);
    expect(hasLink('channel:telegram', /^payment:Stripe:/)).toBe(true);
    expect(hasLink('channel:meta', /^payment:Stripe:/)).toBe(false);
  });

  it('connects unattributed payment income to grouped provider cards', () => {
    const sourcePaymentResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'audience') {
          return {
            ...stage,
            value: 52,
            breakdown: [
              { source: 'website', value: 20 },
              { source: 'facebook_page', value: 18 },
              { source: 'discord', value: 14 },
            ],
          };
        }

        if (stage.key === 'payments') {
          return {
            ...stage,
            value: 240,
            breakdown: [
              { source: 'stripe:not_attributed', value: 100 },
              { source: 'paddle:not_attributed', value: 80 },
              { source: 'stripe', value: 60 },
            ],
          };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'website', target: 'stripe:not_attributed', value: 100 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'facebook_page', target: 'paddle:not_attributed', value: 80 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'discord', target: 'stripe', value: 60 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: sourcePaymentResponse, sortedRows: [] }), '/app/reports/ads');
    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const links = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasLink = (sourceId: string, targetPattern: RegExp) => links.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));

    expect(within(flowGraph).getByRole('button', { name: /Website:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Facebook Page:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Discord:/ })).toBeInTheDocument();
    expect(hasLink('channel:not_attributed', /^payment:Stripe:/)).toBe(true);
    expect(hasLink('channel:not_attributed', /^payment:Paddle:/)).toBe(true);
    expect(hasLink('channel:discord', /^payment:Stripe:/)).toBe(true);
  });

  it('connects campaign destinations to payment inputs with matching source keys', () => {
    const destinationRows: CampaignRow[] = [
      {
        ...campaignRows[0],
        platform: 'tiktok',
        accountId: 'account-tiktok',
        accountName: 'TikTok Growth',
        campaignId: 'tt-website',
        campaignName: 'TikTok Growth to website',
        spend: 120,
        revenue: 100,
      },
      {
        ...campaignRows[1],
        platform: 'meta',
        accountId: 'account-meta',
        accountName: 'Meta Social',
        campaignId: 'meta-facebook-page',
        campaignName: 'Meta Scale to facebook page',
        spend: 90,
        revenue: 80,
      },
    ];
    const destinationFlowResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 210, breakdown: [{ source: 'tiktok', value: 120 }, { source: 'meta', value: 90 }] };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 0, breakdown: [] };
        }

        if (stage.key === 'intentSignals') {
          return { ...stage, value: 0, breakdown: [] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 180, breakdown: [{ source: 'stripe', value: 100 }, { source: 'paddle', value: 80 }] };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'website', target: 'stripe', value: 100 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'facebook_page', target: 'paddle', value: 80 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: destinationFlowResponse, sortedRows: destinationRows }), '/app/reports/ads');
    const links = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasLink = (sourceId: string, targetPattern: RegExp) => links.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));

    expect(hasLink('campaign:tiktok:account-tiktok:tt-website', /^channel:website$/)).toBe(true);
    expect(hasLink('channel:website', /^payment:Stripe:/)).toBe(true);
    expect(hasLink('campaign:meta:account-meta:meta-facebook-page', /^channel:facebook_page$/)).toBe(true);
    expect(hasLink('channel:facebook_page', /^payment:Paddle:/)).toBe(true);
    expect(within(container.querySelector('.adpulse-flow-graph') as HTMLElement).queryByRole('button', { name: /channel:website/ })).not.toBeInTheDocument();
  });

  it('connects paid attribution sources back to same-platform campaigns', () => {
    const paidSourceRows: CampaignRow[] = [
      {
        ...campaignRows[0],
        platform: 'google',
        accountId: 'account-google',
        accountName: 'Google Search',
        campaignId: 'google-website',
        campaignName: 'Google Search to website',
        spend: 130,
        revenue: 100,
      },
      {
        ...campaignRows[1],
        platform: 'linkedin',
        accountId: 'account-linkedin',
        accountName: 'LinkedIn ABM',
        campaignId: 'linkedin-website',
        campaignName: 'LinkedIn ABM to website',
        spend: 110,
        revenue: 90,
      },
      {
        ...campaignRows[1],
        platform: 'reddit',
        accountId: 'account-reddit',
        accountName: 'Reddit Tests',
        campaignId: 'reddit-website',
        campaignName: 'Reddit Test to website',
        spend: 70,
        revenue: 80,
      },
    ];
    const paidSourceResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return { ...stage, value: 310, breakdown: [{ source: 'google', value: 130 }, { source: 'linkedin', value: 110 }, { source: 'reddit', value: 70 }] };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 0, breakdown: [] };
        }

        if (stage.key === 'intentSignals') {
          return { ...stage, value: 0, breakdown: [] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 270, breakdown: [{ source: 'stripe', value: 270 }] };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'google', target: 'stripe', value: 100 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'linkedin', target: 'stripe', value: 90 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'reddit', target: 'stripe', value: 80 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: paidSourceResponse, sortedRows: paidSourceRows }), '/app/reports/ads');
    const links = Array.from(container.querySelectorAll('.adpulse-flow-link'));
    const hasLink = (sourceId: string, targetPattern: RegExp) => links.some((link) => (
      link.getAttribute('data-source-id') === sourceId
      && targetPattern.test(link.getAttribute('data-target-id') || '')
    ));

    expect(hasLink('campaign:google:account-google:google-website', /^channel:website$/)).toBe(true);
    expect(hasLink('campaign:google:account-google:google-website', /^channel:google$/)).toBe(false);
    expect(hasLink('campaign:linkedin:account-linkedin:linkedin-website', /^channel:website$/)).toBe(true);
    expect(hasLink('campaign:linkedin:account-linkedin:linkedin-website', /^channel:linkedin$/)).toBe(false);
    expect(hasLink('campaign:reddit:account-reddit:reddit-website', /^channel:website$/)).toBe(true);
    expect(hasLink('campaign:reddit:account-reddit:reddit-website', /^channel:reddit$/)).toBe(false);
    expect(hasLink('channel:website', /^payment:Stripe:/)).toBe(true);
    expect(hasLink('channel:google', /^payment:Stripe:/)).toBe(false);
    expect(hasLink('channel:linkedin', /^payment:Stripe:/)).toBe(false);
    expect(hasLink('channel:reddit', /^payment:Stripe:/)).toBe(false);
  });

  it('groups default flow campaigns and lets users narrow campaign, lead, and sales sources', async () => {
    const user = userEvent.setup();
    const manyCampaignRows: CampaignRow[] = Array.from({ length: 12 }, (_, index) => {
      const isGoogle = index < 6;
      const base = isGoogle ? campaignRows[0] : campaignRows[1];

      return {
        ...base,
        accountId: `account-${index}`,
        accountName: isGoogle ? 'Search Account' : 'Social Account',
        campaignId: `flow-campaign-${index}`,
        campaignName: `${isGoogle ? 'Google' : 'Meta'} Flow ${index + 1} to ${isGoogle ? 'instagram' : 'telegram'}`,
        conversions: isGoogle ? 8 : 5,
        revenue: isGoogle ? 30 : 10,
        spend: 120 - index,
        status: index === 11 ? 'PAUSED' : 'ACTIVE',
      };
    });
    const flowResponse: CoreFunnelDashboardResponse = {
      ...coreFunnelResponse,
      stages: coreFunnelResponse.stages.map((stage) => {
        if (stage.key === 'spend') {
          return {
            ...stage,
            value: manyCampaignRows.reduce((sum, row) => sum + row.spend, 0),
            breakdown: [
              { source: 'google', value: manyCampaignRows.filter((row) => row.platform === 'google').reduce((sum, row) => sum + row.spend, 0) },
              { source: 'meta', value: manyCampaignRows.filter((row) => row.platform === 'meta').reduce((sum, row) => sum + row.spend, 0) },
            ],
          };
        }

        if (stage.key === 'audience') {
          return { ...stage, value: 50, breakdown: [{ source: 'instagram', value: 30 }, { source: 'telegram', value: 20 }] };
        }

        if (stage.key === 'payments') {
          return { ...stage, value: 220, breakdown: [{ source: 'stripe', value: 180 }, { source: 'paddle', value: 40 }] };
        }

        return stage;
      }),
      flowLinks: [
        { sourceStage: 'audience', targetStage: 'payments', source: 'google', target: 'stripe', value: 180 },
        { sourceStage: 'audience', targetStage: 'payments', source: 'meta', target: 'paddle', value: 40 },
      ],
    };

    const { container } = renderReportsPageContent(createProps({ coreFunnelResponse: flowResponse, sortedRows: manyCampaignRows }), '/app/reports/ads');
    const flowGraph = container.querySelector('.adpulse-flow-graph') as HTMLElement;
    const flowCanvas = flowGraph.querySelector('.adpulse-flow-canvas') as HTMLElement;
    const flowFilters = flowGraph.querySelector('.adpulse-flow-filter-bar') as HTMLElement;
    const flowMetrics = flowGraph.querySelector('.adpulse-flow-metric-row') as HTMLElement;

    expect(Boolean(flowCanvas.compareDocumentPosition(flowFilters) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(flowFilters.compareDocumentPosition(flowMetrics) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(screen.getByRole('option', { name: 'Top 5' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Active' })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Other campaigns:/ })).toBeInTheDocument();
    expect(screen.getByText(/Showing 5 campaigns \+ 7 grouped/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter campaigns'), 'campaign:platform:google');

    expect(within(flowGraph).getByRole('button', { name: /Other campaigns:/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Google Flow 1 to instagram:/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Meta Flow 7 to telegram:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Stripe: Total EUR €180, 81\.8% of net cash/ })).toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Paddle: Total EUR €40\.00, 18\.2% of net cash/ })).toBeInTheDocument();
    expect(screen.getByText(/Showing 5 campaigns \+ 1 grouped, 1 channel, 2 sales sources/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter campaigns'), 'all');
    await user.selectOptions(screen.getByLabelText('Filter channels'), 'channel:telegram');

    expect(within(flowGraph).getByRole('button', { name: /Meta Flow 7 to telegram:/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Google Flow 1 to instagram:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Paddle: Total EUR €40\.00, 18\.2% of net cash/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Stripe:/ })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter channels'), 'all');
    await user.selectOptions(screen.getByLabelText('Filter sales'), 'payment:Paddle:1');

    expect(within(flowGraph).getByRole('button', { name: /Meta Flow 7 to telegram:/ })).toBeInTheDocument();
    expect(within(flowGraph).queryByRole('button', { name: /Google Flow 1 to instagram:/ })).not.toBeInTheDocument();
    expect(within(flowGraph).getByRole('button', { name: /Paddle: Total EUR €40\.00, 18\.2% of net cash/ })).toBeInTheDocument();
  });

  it('does not render a campaign table on General', () => {
    renderReportsPageContent(createProps(), '/app/reports/general');

    expect(screen.queryByRole('heading', { name: 'Quick evidence' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Campaign performance' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Campaign leaderboard' })).not.toBeInTheDocument();
  });

  it('adds filters, compact fields, sorting, and pagination to Ads campaign leaderboard', async () => {
    const user = userEvent.setup();
    const handleSortChange = vi.fn();
    renderReportsPageContent(createProps({ handleSortChange }), '/app/reports/ads');

    const campaignSection = screen.getByRole('heading', { name: 'Campaign leaderboard' }).closest('section') as HTMLElement;
    const campaignTable = within(campaignSection).getByRole('table');
    expect(within(campaignSection).getByLabelText('Platform filter')).toBeInTheDocument();
    expect(within(campaignSection).getByLabelText('Account filter')).toBeInTheDocument();
    expect(within(campaignSection).getByLabelText('Status filter')).toBeInTheDocument();
    expect(within(campaignSection).getByLabelText('Search campaigns')).toBeInTheDocument();
    expect(within(campaignSection).getByLabelText('Campaign group')).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Campaign name' })).toBeInTheDocument();
    expect(within(campaignTable).queryByRole('columnheader', { name: 'Platform' })).not.toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Performance status' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Spend' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Attributed revenue' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Attributed ROAS' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Impr.' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Clicks' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'CTR' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'CPC' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'CPM' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Conversions' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Profile visits' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'Cost per profile visit' })).toBeInTheDocument();
    expect(within(campaignTable).getByRole('columnheader', { name: 'CPA' })).toBeInTheDocument();

    const alphaRow = within(campaignTable).getByText('Alpha Search').closest('tr') as HTMLElement;
    expect(within(alphaRow).getByLabelText('Google platform')).toBeInTheDocument();
    expect(within(alphaRow).getByText(/Search Account/)).toBeInTheDocument();
    expect(within(alphaRow).getByText('€120')).toBeInTheDocument();
    expect(within(alphaRow).getByText('€240')).toBeInTheDocument();
    expect(within(alphaRow).getByText('42')).toBeInTheDocument();
    expect(within(alphaRow).getByText('2')).toBeInTheDocument();
    expect(within(alphaRow).getByText('€2.86')).toBeInTheDocument();
    expect(within(alphaRow).getAllByText('Active').length).toBeGreaterThan(0);
    expect(within(alphaRow).getByText('5%')).toBeInTheDocument();
    expect(within(alphaRow).getByText('€0.20')).toBeInTheDocument();
    expect(within(alphaRow).getByText('€10.00')).toBeInTheDocument();
    expect(within(alphaRow).getByText('12,000')).toBeInTheDocument();
    expect(within(alphaRow).getByText('600')).toBeInTheDocument();
    expect(within(alphaRow).getByText('320')).toBeInTheDocument();
    expect(within(alphaRow).getByText('€0.38')).toBeInTheDocument();
    expect(within(campaignSection).getByText('Showing 1 to 2 of 2 campaigns')).toBeInTheDocument();

    await user.click(within(campaignTable).getByRole('button', { name: 'Clicks' }));
    expect(handleSortChange).toHaveBeenCalledWith('clicks');
  });

  it('renders the Reports tab delivery preview and run table with wired actions', async () => {
    const user = userEvent.setup();
    const handleExport = vi.fn();
    const handleOpenRun = vi.fn();
    const toggleSection = vi.fn();
    const runSummary = { spend: 42.5, revenue: 120, roas: 2.82, conversions: 8, impressions: 2400, clicks: 120, ctr: 5, cpc: 0.35, cpa: 5.31 };
    const deliveryMessage = [
      'AdPulse / 27 Apr 2026',
      'Overall situation\nPerformance is stable.',
      'Top issue\nNo urgent issue stands out.',
      'Top opportunity\nAlpha Search is separating itself.',
      'What to do next\n1. Keep monitoring before budget changes.',
      'Open in AdPulse: https://app.adpulse.example/app/reports?run=run-1',
    ].join('\n\n');

    renderReportsPageContent(createProps({
      deliveryChannels: ['email'],
      handleExport,
      handleOpenRun,
      runs: [{
        currency: 'EUR',
        id: 'run-1',
        status: 'previewed',
        createdAt: '2026-04-28T16:49:00.000Z',
        periodStart: '2026-04-23T00:00:00.000Z',
        periodEnd: '2026-04-27T23:59:59.999Z',
        summary: runSummary,
      }],
      selectedRun: {
        id: 'run-1',
        createdAt: '2026-04-28T16:49:00.000Z',
        currency: 'EUR',
        summary: runSummary,
        message: deliveryMessage,
        rows: campaignRows,
        issues: [],
        topCampaigns: campaignRows,
        periodStart: '2026-04-23T00:00:00.000Z',
        periodEnd: '2026-04-27T23:59:59.999Z',
        comparisonStart: null,
        comparisonEnd: null,
      },
      toggleSection,
    }), '/app/reports/reports');

    expect(screen.getByRole('link', { name: 'Reports', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delivery preview' })).toBeInTheDocument();
    expect(screen.getByText('Shared delivery summary')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in AdPulse' })).toHaveAttribute('href', 'https://app.adpulse.example/app/reports?run=run-1');
    expect(screen.queryByText('Overall verdict')).not.toBeInTheDocument();

    const runsTable = screen.getByRole('table');
    expect(within(runsTable).getByRole('columnheader', { name: 'Generated' })).toBeInTheDocument();
    expect(within(runsTable).queryByRole('columnheader', { name: 'Covers' })).not.toBeInTheDocument();
    expect(within(runsTable).getByRole('columnheader', { name: 'Snapshot' })).toBeInTheDocument();
    expect(within(runsTable).getByRole('columnheader', { name: 'Spend' })).toBeInTheDocument();
    expect(within(runsTable).getByText(/28 Apr 2026/)).toBeInTheDocument();
    expect(within(runsTable).getByText('23 Apr 2026 to 27 Apr 2026')).toBeInTheDocument();
    expect(within(runsTable).getByText('ROAS 2.82')).toBeInTheDocument();
    expect(within(runsTable).getByText('€42.50')).toBeInTheDocument();

    await user.click(within(runsTable).getByRole('button', { name: 'View details' }));
    expect(handleOpenRun).toHaveBeenCalledWith('run-1');

    await user.click(within(runsTable).getByRole('button', { name: 'Export CSV' }));
    expect(handleExport).toHaveBeenCalledWith('run-1');

    await user.click(screen.getByRole('button', { name: 'Collapse Delivery preview' }));
    await user.click(screen.getByRole('button', { name: 'Collapse Recent runs' }));
    expect(toggleSection).toHaveBeenCalledWith('deliveryPreview');
    expect(toggleSection).toHaveBeenCalledWith('recentRuns');
  });

  it('shows explicit degraded states for unavailable funnel, chart, and campaign data', () => {
    renderReportsPageContent(createProps({
      funnelImpactResponse: null,
      sortedRows: [],
      trendSectionState: 'unavailable',
    }), '/app/reports/business');

    expect(screen.getByText('Select a valid date range to inspect business impact.')).toBeInTheDocument();
    expect(screen.getByText('Select a valid date range to inspect directional business impact.')).toBeInTheDocument();
    expect(screen.getAllByText('Trend data unavailable for the selected date range.').length).toBeGreaterThan(0);
  });

  it('keeps the other marker fields when one of them changes', async () => {
    const setMarkerFormState = vi.fn();
    const formState = { accountSelection: '', campaignId: '', category: '', date: '2026-04-23', note: 'Old note', scope: 'global', type: 'other' };
    renderReportsPageContent(createProps({ markerFormState: formState, pendingMarkerDate: '2026-04-23', setMarkerFormState }));

    fireEvent.change(screen.getByDisplayValue('Old note'), { target: { value: 'New note' } });

    const update = setMarkerFormState.mock.calls[0][0] as (current: typeof formState) => typeof formState;
    expect(update(formState)).toEqual({ ...formState, note: 'New note' });
  });

  it('lists reports that failed without hiding the ones that loaded', () => {
    renderReportsPageContent(createProps({ partialFailureNotices: ['Change markers could not be loaded: Request failed'] }), '/app/reports/general');

    expect(screen.getByRole('status')).toHaveTextContent('Change markers could not be loaded: Request failed');
    expect(screen.getByRole('heading', { name: 'Key metrics' })).toBeInTheDocument();
  });

  it('says when only the WayForPay history failed', () => {
    renderReportsPageContent(createProps({
      paymentsReportLoading: false,
      paymentsReportResponse,
      wayForPayPaymentsReportError: 'Request failed',
      wayForPayPaymentsReportLoading: false,
      wayForPayPaymentsReportResponse: null,
    }), '/app/reports/sales');

    expect(screen.getByRole('alert')).toHaveTextContent('The WayForPay daily payer trend could not be loaded: Request failed');
    expect(screen.getByRole('heading', { name: 'By provider' })).toBeInTheDocument();
  });
});
