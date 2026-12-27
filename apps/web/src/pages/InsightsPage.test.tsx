import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTopNav } from '../components/AppTopNav';
import { TopNavProvider, useTopNavControls } from '../context/TopNavContext';
import { getDefaultLastTwoWeeksDateRange } from '../lib/dateRanges';
import type { ChangeMarker, InsightItem, InsightsResponse, PaymentsReportResponse } from '../lib/types';
import { InsightsPage } from './InsightsPage';

function TestTopNav() {
  const { actionControl, dateRangeControl } = useTopNavControls();

  return <AppTopNav actionControl={actionControl} dateRangeControl={dateRangeControl} user={null} />;
}

function renderInsightsPage(initialEntries = ['/app/insights']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <TopNavProvider>
        <TestTopNav />
        <InsightsPage />
      </TopNavProvider>
    </MemoryRouter>,
  );
}

const { adPulseApiMock, authContextMock, telemetryMock, workspaceContextMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    createChangeMarker: vi.fn(),
    getInsights: vi.fn(),
    getIntegrations: vi.fn(),
    getPaymentsReport: vi.fn(),
    getReportConfig: vi.fn(),
    listChangeMarkers: vi.fn(),
  },
  authContextMock: {
    token: 'token-1' as string | null,
  },
  telemetryMock: {
    captureFrontendException: vi.fn(),
    trackEvent: vi.fn(),
  },
  workspaceContextMock: {
      selectedWorkspace: {
        canWrite: true,
        id: 'workspace-owner',
      name: 'Owner Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
    },
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => authContextMock,
}));

vi.mock('../context/WorkspaceContext', () => ({
  useWorkspace: () => workspaceContextMock,
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => telemetryMock);

function metric(current: number | null, baseline: number | null = null, deltaPercentage: number | null = null) {
  return { baseline, comparison: 'previous_window' as const, current, deltaPercentage };
}

function buildInsight(overrides: Partial<InsightItem>): InsightItem {
  return {
    accountId: 'account-1',
    accountName: 'Growth Account',
    action: 'Keep watching this item.',
    confidence: 0.72,
    entityId: 'campaign-default',
    entityLabel: 'campaign',
    entityLevel: 'campaign',
    entityName: 'Default Campaign',
    externalAccountId: 'ext-1',
    id: 'insight-default',
    platform: 'meta',
    score: 70,
    severity: 'medium',
    type: 'stable_performance',
    whatHappened: 'The campaign has a stable signal.',
    why: 'The current read is not urgent.',
    ...overrides,
  };
}

function buildInsightsResponse(insights: InsightItem[]): InsightsResponse {
  return {
    brief: 'Command center brief.',
    groupedBySeverity: {
      critical: insights.filter((insight) => insight.severity === 'critical'),
      high: insights.filter((insight) => insight.severity === 'high'),
      low: insights.filter((insight) => insight.severity === 'low'),
      medium: insights.filter((insight) => insight.severity === 'medium'),
    },
    insights,
    meta: {
      availableDataDays: 7,
      evaluatedEntities: insights.length,
      latestDataDate: '2026-04-10',
      returnedInsights: insights.length,
      selectedAccountId: null,
      selectedPlatform: null,
    },
    overview: {
      evaluatedCampaigns: insights.length,
      fixNow: insights.filter((insight) => insight.priorityGroup === 'fix_now').length,
      learning: insights.filter((insight) => insight.priorityGroup === 'learning').length,
      opportunities: insights.filter((insight) => insight.priorityGroup === 'opportunity').length,
      stable: insights.filter((insight) => insight.priorityGroup === undefined).length,
      watch: insights.filter((insight) => insight.priorityGroup === 'watch').length,
    },
    range: { end: '2026-04-10', start: '2026-04-01' },
    sharedCaveats: ['Revenue attribution is weak for some audience campaigns.'],
    summary: 'Revenue Winner leads sales while Prospecting is wasting spend.',
  };
}

function buildPaymentsResponse(overrides: Partial<PaymentsReportResponse> = {}): PaymentsReportResponse {
  return {
    availability: { configuredCount: 1, connectedCount: 1, data: 'available', state: 'complete', measuredMovements: 7, excludedMovements: 0, uncoveredProviders: [] },
    comparison: {
      deltas: { grossReceived: 12, netReceived: 8, refunds: -20 },
      endDate: '2026-03-31',
      startDate: '2026-03-22',
      summary: { grossReceived: 400, netReceived: 350, paymentCount: 4, refundCount: 1, refunds: 50 },
    },
    currency: 'EUR',
    endDate: '2026-04-10',
    insights: [
      { description: 'Net received dropped over the selected range.', title: 'Payments slowed down', tone: 'warning', type: 'payment_drop' },
    ],
    points: [],
    providerBreakdown: [],
    sourceBreakdown: [],
    startDate: '2026-04-01',
    summary: { grossReceived: 520, netReceived: 480, paymentCount: 6, refundCount: 1, refunds: 40 },
    ...overrides,
  };
}

function buildChangeMarker(): ChangeMarker {
  return {
    accountId: 'account-1',
    campaignId: 'campaign-sales',
    category: null,
    createdAt: '2026-04-09T12:00:00.000Z',
    date: '2026-04-09',
    evaluation: {
      afterMetrics: null,
      beforeMetrics: null,
      markerId: 'marker-1',
      status: 'worsened',
      summary: 'CPA worsened after this change.',
      windowDays: 3,
    },
    id: 'marker-1',
    note: 'Audience expansion',
    platform: 'meta',
    subcampaignId: null,
    type: 'changed_targeting',
    typeLabel: 'Changed targeting',
    updatedAt: '2026-04-09T12:00:00.000Z',
  };
}

const revenueLeader = buildInsight({
  action: 'Hold budget and inspect sales efficiency.',
  confidence: 0.86,
  currency: 'EUR',
  entityId: 'campaign-sales',
  entityName: 'Revenue Winner Campaign With A Very Long Name',
  id: 'insight-sales-impact',
  metrics: {
    revenue: metric(1200, 900, 33.3),
    roas: metric(3.1, 2.5, 24),
    spend: metric(380, 360, 5.5),
  },
  priority: {
    confidenceLabel: 'High recommendation confidence',
    confidenceLevel: 'high',
    explanation: 'Strong revenue and enough data to trust the signal.',
    reasons: ['Revenue leader', 'Strong efficiency'],
    score: 86,
    summary: 'Highest attributed revenue',
    tier: 'watch',
    tierLabel: 'Monitor',
  },
  priorityGroup: 'watch',
  statusLabel: 'Sales leader',
  trustExplanation: {
    caveats: ['Campaign-level revenue attribution is partial.'],
    confidenceReason: 'High recommendation confidence because revenue and spend volume are both meaningful.',
    evidence: ['Revenue is EUR 1,200', 'ROAS is 3.1x'],
    expectedOutcome: 'Holding budget should preserve the current sales signal.',
    missingEvidence: ['More post-purchase attribution would improve the read.'],
    whatWouldChangeThis: 'A ROAS drop below the account target would move this to review.',
    why: 'It produced the most attributed revenue in the window.',
  },
  type: 'positive_spike',
  whatHappened: 'Revenue reached EUR 1,200.',
  why: 'Sales volume is leading the account.',
});

const efficiencyLeader = buildInsight({
  action: 'Keep live while efficiency holds.',
  confidence: 0.83,
  currency: 'EUR',
  entityId: 'campaign-efficiency',
  entityName: 'Efficiency Winner',
  id: 'insight-sales-efficiency',
  metrics: {
    revenue: metric(700, 500, 40),
    roas: metric(5.4, 3.4, 58.8),
    spend: metric(130, 150, -13.3),
  },
  priorityGroup: 'watch',
  statusLabel: 'Efficiency leader',
  type: 'stable_performance',
  whatHappened: 'ROAS is the strongest sales efficiency signal.',
  why: 'It produces more revenue per euro than the rest.',
});

const wastedSpend = buildInsight({
  action: 'Pause this campaign if the next check does not recover.',
  confidence: 0.91,
  currency: 'EUR',
  entityId: 'campaign-waste',
  entityName: 'Prospecting Waste',
  id: 'insight-waste',
  metrics: {
    revenue: metric(0, 120, -100),
    spend: metric(260, 180, 44.4),
  },
  priority: {
    confidenceLabel: 'High recommendation confidence',
    confidenceLevel: 'high',
    explanation: 'High spend with no attributed revenue.',
    reasons: ['High spend', 'No revenue'],
    score: 96,
    summary: 'High spend with weak output',
    tier: 'fix_now',
    tierLabel: 'Fix now',
  },
  priorityGroup: 'fix_now',
  severity: 'critical',
  statusLabel: 'Wasting spend',
  type: 'wasted_spend',
  whatHappened: 'Spend rose while revenue stayed at zero.',
  why: 'The campaign is consuming budget without sales output.',
});

const trafficLeader = buildInsight({
  action: 'Hold budget and compare traffic efficiency.',
  confidence: 0.76,
  context: {
    attributionQuality: 'weak',
    evidenceQuality: 'moderate',
    funnelType: 'creator',
    lifecycleStage: 'stabilizing',
    primaryGoal: 'audience_growth',
    recommendationStrengthCap: 'soft_action',
    spendTier: 'small',
  },
  currency: 'EUR',
  entityId: 'campaign-traffic',
  entityName: 'Profile Visit Builder',
  id: 'insight-traffic',
  metrics: {
    costPerInstagramProfileVisit: metric(0.38, 0.51, -25.5),
    instagramProfileVisits: metric(420, 310, 35.5),
    spend: metric(160, 158, 1.3),
  },
  priorityGroup: 'watch',
  statusLabel: 'Traffic leader',
  type: 'stable_performance',
  whatHappened: 'Profile visits reached 420.',
  why: 'Audience growth is the primary read for this campaign.',
});

const duplicateCampaignRollup = buildInsight({
  action: 'Keep live while efficiency holds.',
  confidence: 0.76,
  context: trafficLeader.context,
  currency: 'EUR',
  entityId: 'campaign-rollup',
  entityName: 'Campaign Rollup',
  id: 'insight-rollup-campaign',
  metrics: trafficLeader.metrics,
  priorityGroup: 'watch',
  statusLabel: 'Traffic leader',
  type: 'stable_performance',
  whatHappened: 'Profile visits reached 420.',
  why: 'Campaign summary matches the only ad set.',
});

const duplicateAdSetRollup = buildInsight({
  action: 'Keep live while efficiency holds.',
  confidence: 0.76,
  context: trafficLeader.context,
  currency: 'EUR',
  entityId: 'adset-rollup',
  entityLabel: 'ad set',
  entityLevel: 'adset',
  entityName: 'Campaign Rollup - Main Ad Set',
  id: 'insight-rollup-adset',
  metrics: trafficLeader.metrics,
  parentCampaignId: 'campaign-rollup',
  parentCampaignName: 'Campaign Rollup',
  priorityGroup: 'watch',
  statusLabel: 'Traffic leader',
  type: 'stable_performance',
  whatHappened: 'Profile visits reached 420.',
  why: 'Ad set is the delivery driver.',
});

const trafficDecliner = buildInsight({
  action: 'Hold budget and review the audience before adding spend.',
  confidence: 0.82,
  context: {
    attributionQuality: 'weak',
    evidenceQuality: 'moderate',
    funnelType: 'creator',
    lifecycleStage: 'declining',
    primaryGoal: 'audience_growth',
    recommendationStrengthCap: 'soft_action',
    spendTier: 'small',
  },
  currency: 'EUR',
  entityId: 'campaign-traffic-decline',
  entityName: 'Audience LAL 1%',
  id: 'insight-traffic-decline',
  metrics: {
    costPerInstagramProfileVisit: metric(0.76, 0.38, 100),
    instagramProfileVisits: metric(12, 132, -90.9),
    spend: metric(90, 80, 12.5),
  },
  priorityGroup: 'fix_now',
  severity: 'high',
  statusLabel: 'Traffic slipping',
  type: 'engagement_drop',
  whatHappened: 'Profile visits dropped 91%.',
  why: 'Traffic cost rose while audience results collapsed.',
});

const scaleCandidate = buildInsight({
  action: 'Test a small budget increase after the next complete check.',
  confidence: 0.74,
  currency: 'EUR',
  entityId: 'campaign-scale',
  entityName: 'High Intent Search',
  id: 'insight-scale',
  metrics: {
    conversions: metric(24, 14, 71.4),
    revenue: metric(900, 500, 80),
    roas: metric(4.4, 3.1, 41.9),
    spend: metric(205, 160, 28.1),
  },
  operatorAction: 'test_small_budget_increase',
  priorityGroup: 'opportunity',
  statusLabel: 'Scale-ready',
  type: 'scaling_opportunity',
  whatHappened: 'Conversions and ROAS improved together.',
  why: 'It has enough sales volume to justify a cautious test.',
});

const learningItem = buildInsight({
  action: 'Wait for more signal.',
  confidence: 0.34,
  context: {
    activeDaysInWindow: 2,
    attributionQuality: 'weak',
    evidenceQuality: 'weak',
    funnelType: 'creator',
    lifecycleStage: 'learning',
    primaryGoal: 'traffic',
    recommendationStrengthCap: 'wait',
    spendTier: 'small',
  },
  entityId: 'campaign-learning',
  entityName: 'New Creative Test',
  id: 'insight-learning',
  metrics: {
    clicks: metric(8, 0, null),
    spend: metric(28, 0, null),
  },
  priorityGroup: 'learning',
  signalBucket: 'too_new',
  statusLabel: 'Still learning',
  type: 'early_learning',
  whatHappened: 'Only 8 clicks have landed.',
  why: 'The campaign is too new for a firm action.',
});

const reportingIssue = buildInsight({
  action: 'Review tracking before making campaign performance calls.',
  confidence: 0.48,
  entityId: 'account-reporting',
  entityLevel: 'account',
  entityName: 'Sample Profile',
  id: 'insight-reporting-stopped',
  metrics: {
    clicks: metric(0, 80, -100),
    instagramProfileVisits: metric(0, 40, -100),
    spend: metric(0, 120, -100),
  },
  operatorAction: 'investigate_tracking',
  priorityGroup: 'fix_now',
  severity: 'critical',
  statusLabel: 'Reporting stopped',
  type: 'data_tracking_issue',
  whatHappened: 'No clicks reported in the latest complete window.',
  why: 'Prior delivery existed, so this is a tracking or data-quality issue.',
});

const noConversionSpend = buildInsight({
  action: 'Review campaign performance before pausing.',
  confidence: 0.79,
  currency: 'EUR',
  entityId: 'campaign-no-conversions',
  entityName: 'No Conversion Spend',
  id: 'insight-no-conversions',
  metrics: {
    conversions: metric(0, 4, -100),
    revenue: metric(0, 240, -100),
    spend: metric(180, 160, 12.5),
  },
  priorityGroup: 'fix_now',
  severity: 'high',
  statusLabel: 'Spend wasting',
  type: 'wasted_spend',
  whatHappened: 'Spend continued while conversions dropped to zero.',
  why: 'It spent without attributed revenue.',
});

const weakAttributionSpend = buildInsight({
  action: 'Use audience efficiency while revenue attribution is weak.',
  confidence: 0.77,
  context: {
    attributionQuality: 'weak',
    evidenceQuality: 'moderate',
    funnelType: 'creator',
    lifecycleStage: 'stabilizing',
    primaryGoal: 'audience_growth',
    recommendationStrengthCap: 'soft_action',
    spendTier: 'small',
  },
  currency: 'EUR',
  entityId: 'campaign-weak-attribution-spend',
  entityName: 'Creator Awareness Spend',
  id: 'insight-weak-attribution-spend',
  metrics: {
    costPerInstagramProfileVisit: metric(0.8, 0.9, -11.1),
    instagramProfileVisits: metric(175, 120, 45.8),
    revenue: metric(0, 0, null),
    spend: metric(140, 120, 16.7),
  },
  priorityGroup: 'watch',
  sharedCaveats: ['Revenue attribution is weak for this campaign.'],
  statusLabel: 'Audience traffic signal',
  type: 'wasted_spend',
  whatHappened: 'Profile visits are still efficient.',
  why: 'Use traffic efficiency first.',
});

const mixedTrafficLeader = buildInsight({
  action: 'Hold current budget and do not scale.',
  confidence: 0.78,
  context: {
    activeDaysInWindow: 2,
    attributionQuality: 'weak',
    evidenceQuality: 'moderate',
    funnelType: 'creator',
    lifecycleStage: 'declining',
    primaryGoal: 'audience_growth',
    recommendationStrengthCap: 'soft_action',
    spendTier: 'small',
  },
  currency: 'EUR',
  entityId: 'campaign-mixed-volume',
  entityName: 'Demo traffic 3 TOF LAL 1%',
  id: 'insight-mixed-volume',
  metrics: {
    costPerInstagramProfileVisit: metric(0.32, 0.15, 111),
    instagramProfileVisits: metric(94, 520, -82),
    spend: metric(30, 78, -61.5),
  },
  priorityGroup: 'fix_now',
  severity: 'high',
  statusLabel: 'Traffic slipping',
  type: 'engagement_drop',
  whatHappened: 'Profile visits fell while CPV rose.',
  why: 'Largest audience result is weakening.',
});

const creativeFatigue = buildInsight({
  action: 'Review creative before changing budget.',
  confidence: 0.74,
  context: {
    activeDaysInWindow: 2,
    attributionQuality: 'weak',
    evidenceQuality: 'moderate',
    funnelType: 'creator',
    lifecycleStage: 'fatiguing',
    primaryGoal: 'traffic',
    recommendationStrengthCap: 'soft_action',
    spendTier: 'small',
  },
  currency: 'EUR',
  entityId: 'campaign-creative-fatigue',
  entityName: 'Demo traffic TOF Country',
  id: 'insight-creative-fatigue',
  metrics: {
    clicks: metric(44, 64, -31),
    cpc: metric(0.12, 0.07, 71),
    ctr: metric(1.8, 2.5, -28),
    spend: metric(5.28, 4.48, 17.9),
  },
  priorityGroup: 'fix_now',
  severity: 'medium',
  statusLabel: 'Traffic fatigue',
  type: 'cost_increase',
  whatHappened: 'CPC rose while CTR and clicks fell.',
  why: 'Traffic got more expensive and less responsive.',
});

const earlyProfileVisitLeader = buildInsight({
  action: 'Keep live at current budget and recheck after the next complete data window.',
  confidence: 0.62,
  context: {
    activeDaysInWindow: 2,
    attributionQuality: 'weak',
    evidenceQuality: 'weak',
    funnelType: 'creator',
    lifecycleStage: 'learning',
    primaryGoal: 'audience_growth',
    recommendationStrengthCap: 'wait',
    spendTier: 'small',
  },
  currency: 'USD',
  entityId: 'campaign-early-profile-visits',
  entityName: 'Demo traffic 2 TOF LAL 2%',
  id: 'insight-early-cpv',
  metrics: {
    clicks: metric(83, null, null),
    costPerInstagramProfileVisit: metric(0.16, null, null),
    instagramProfileVisits: metric(89, null, null),
    spend: metric(14.24, null, null),
  },
  priorityGroup: 'learning',
  signalBucket: 'too_new',
  signalReason: 'Only 2 active days, and early efficiency is weak',
  statusLabel: 'Still learning',
  trustExplanation: {
    caveats: [],
    confidenceReason: 'Early traffic efficiency is directional only.',
    evidence: ['Profile visits is 89.', 'Only 2 active days, and early efficiency is weak'],
    expectedOutcome: 'The next complete window should show whether the CPV holds.',
    missingEvidence: ['One more complete active day is needed.'],
    whatWouldChangeThis: 'A third active day with stable CPV would strengthen the read.',
    why: 'It has the cheapest profile visits in the current set.',
  },
  type: 'early_learning',
  whatHappened: 'Generated 89 profile visits from 83 clicks.',
  why: 'Only 2 active days, and early efficiency is weak.',
});

describe('InsightsPage command center', () => {
  beforeEach(() => {
    window.localStorage.clear();
    authContextMock.token = 'token-1';
    workspaceContextMock.selectedWorkspace = {
      canWrite: true,
      id: 'workspace-owner',
      name: 'Owner Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
    };
    telemetryMock.captureFrontendException.mockReset();
    telemetryMock.trackEvent.mockReset();
    adPulseApiMock.getInsights.mockResolvedValue(buildInsightsResponse([
      wastedSpend,
      revenueLeader,
      efficiencyLeader,
      scaleCandidate,
      trafficLeader,
      trafficDecliner,
      learningItem,
    ]));
    adPulseApiMock.getIntegrations.mockResolvedValue([
      {
        accountCount: 1,
        accounts: [{ currency: 'EUR', externalAccountId: 'ext-1', id: 'account-1', isSelected: true, name: 'Growth Account', timezone: 'UTC' }],
        platform: 'meta',
        selectedAccountIds: ['account-1'],
        status: 'CONNECTED',
      },
    ]);
    adPulseApiMock.getReportConfig.mockResolvedValue({
      deliveryCadence: 'daily',
      deliveryChannels: ['email'],
      deliveryTime: '08:00',
      deliveryWeekday: 1,
      id: 'config-1',
      includedAccountIds: [],
      includedPlatforms: ['meta'],
      isEnabled: true,
      reportPeriod: 'yesterday',
      timezone: 'UTC',
    });
    adPulseApiMock.getPaymentsReport.mockResolvedValue(buildPaymentsResponse());
    adPulseApiMock.listChangeMarkers.mockResolvedValue([buildChangeMarker()]);
    adPulseApiMock.createChangeMarker.mockResolvedValue(buildChangeMarker());
  });

  it('does not offer other accounts when the saved scope is unavailable', async () => {
    const config = await adPulseApiMock.getReportConfig();
    adPulseApiMock.getReportConfig.mockResolvedValue({ ...config, includedAccountIds: ['removed-account'] });
    renderInsightsPage();

    expect(await screen.findByRole('heading', { name: 'Insights' })).toBeInTheDocument();
    await screen.findByText('Ready to scale');
    expect(screen.queryByText('Growth Account')).not.toBeInTheDocument();
  });

  it('gives a campaign that is ready to scale one verdict on every card', async () => {
    const campaign = {
      ...trafficLeader,
      metrics: { clicks: metric(400, 300, 33), instagramProfileVisits: metric(600, 500, 20), costPerInstagramProfileVisit: metric(0.1, 0.2, -50), spend: metric(60, 55, 9) },
    };
    adPulseApiMock.getInsights.mockImplementation((_token, request) => {
      const range = { start: request.startDate, end: request.endDate };
      return Promise.resolve({
        ...buildInsightsResponse([campaign]),
        range,
        primaryRecommendation: { id: campaign.id, action: 'increase_budget' },
        provenance: {
          workspaceId: 'workspace-owner', accountIds: ['account-1'], accountScopeKeys: ['meta:ext-1'], range,
          currency: 'EUR', timezone: 'UTC', generatedAt: '2026-04-11T08:30:00Z', completeness: 'complete', warnings: [],
        },
      });
    });
    renderInsightsPage();

    expect(await screen.findByText('Ready to scale')).toBeInTheDocument();
    expect(screen.getAllByText('Best CPV').length).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent(/not enough proof/i);
  });

  it.each([
    [0, 'Connect a payment integration to start collecting data.'],
    [1, 'Reconnect a payment integration to resume collecting data.'],
  ])('shows a setup action with %s configured and no connected payment integrations', async (configuredCount, message) => {
    adPulseApiMock.getPaymentsReport.mockResolvedValue(buildPaymentsResponse({
      availability: { configuredCount, connectedCount: 0, data: 'unavailable', state: configuredCount ? 'unavailable' : 'no_source', measuredMovements: 0, excludedMovements: 0, uncoveredProviders: configuredCount ? ['stripe'] : [] },
      summary: { grossReceived: 0, netReceived: 0, paymentCount: 0, refundCount: 0, refunds: 0 },
      insights: [],
    }));
    renderInsightsPage();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open integrations' })).toHaveAttribute('href', '/app/integrations');
    expect(screen.queryByText('Payments connected')).not.toBeInTheDocument();
    expect(screen.queryByText('Gross €0.00')).not.toBeInTheDocument();
  });

  it('keeps a measured zero for a connected integration', async () => {
    adPulseApiMock.getPaymentsReport.mockResolvedValue(buildPaymentsResponse({
      summary: { grossReceived: 0, netReceived: 0, paymentCount: 0, refundCount: 0, refunds: 0 },
      insights: [],
    }));
    renderInsightsPage();
    expect(await screen.findByText('No payments or refunds in this range.')).toBeInTheDocument();
    expect(screen.getByText('Payments connected')).toBeInTheDocument();
    expect(screen.getByText('Gross €0.00')).toBeInTheDocument();
  });

  it('renders status, distinct action cards, queue rows, and payments on the General tab', async () => {
    renderInsightsPage();

    expect(await screen.findByRole('heading', { name: 'Insights' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Business memory' })).not.toHaveAttribute('aria-current');
    expect(screen.getByLabelText('Account insight status')).toHaveTextContent('Owner Workspace');
    expect(screen.getByLabelText('Global insight flags')).toHaveTextContent('Revenue attribution weak - using traffic efficiency first');

    expect(screen.getByText('Ready to scale')).toBeInTheDocument();
    expect(screen.getAllByText('Best CPV').length).toBeGreaterThan(0);
    expect(screen.getByText('Largest volume')).toBeInTheDocument();
    expect(screen.getAllByText('Traffic slipping').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sales leader').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Still learning').length).toBeGreaterThan(0);
    expect(screen.getByText('Payments connected')).toBeInTheDocument();
    expect(screen.getByText('Open payments')).toBeInTheDocument();
    expect(screen.getAllByText('Gross €520').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Refunds €40.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Payments slowed down').length).toBeGreaterThan(0);
    expect(screen.queryByText('Audience expansion')).not.toBeInTheDocument();

    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getByText('Prospecting Waste')).toBeInTheDocument();
    expect(within(queue).getByText('Revenue Winner Campaign With A Very Long Name')).toBeInTheDocument();
    expect(within(queue).getByText('Audience LAL 1%')).toBeInTheDocument();
    expect(within(queue).getByText('New Creative Test')).toBeInTheDocument();
    const queueRows = Array.from(queue.querySelectorAll('tbody tr')).map((row) => row.textContent || '');
    expect(queueRows.findIndex((row) => row.includes('Revenue Winner Campaign With A Very Long Name'))).toBeLessThan(queueRows.findIndex((row) => row.includes('Prospecting Waste')));
    expect(queueRows.findIndex((row) => row.includes('Prospecting Waste'))).toBeLessThan(queueRows.findIndex((row) => row.includes('High Intent Search')));
    expect(queueRows.findIndex((row) => row.includes('Audience LAL 1%'))).toBeLessThan(queueRows.findIndex((row) => row.includes('New Creative Test')));
    expect(within(queue).getAllByText('Best CPV').length).toBeGreaterThan(0);
    expect(within(queue).getAllByText('Profile visits down 91%, CPV up 100%').length).toBeGreaterThan(0);
    const decliningRow = within(queue).getByText('Audience LAL 1%').closest('tr') as HTMLElement;
    expect(within(decliningRow).getByText('132 -> 12')).toBeInTheDocument();
    expect(within(decliningRow).getByText('-91%')).toBeInTheDocument();
    expect(within(decliningRow).getByText('€0.38 -> €0.76')).toBeInTheDocument();
    expect(within(decliningRow).getByText('+100%')).toBeInTheDocument();
    const learningRow = within(queue).getByText('New Creative Test').closest('tr') as HTMLElement;
    expect(within(learningRow).getByText('0 -> 8')).toBeInTheDocument();
    expect(learningRow).not.toHaveTextContent('Infinity');
    expect(within(queue).getByText('Problem')).toBeInTheDocument();
    expect(within(queue).getAllByText('Learning').length).toBeGreaterThan(0);

    await waitFor(() => {
      expect(telemetryMock.trackEvent).toHaveBeenCalledWith('insights_ranked_viewed', expect.objectContaining({
        totalInsights: 7,
        topInsightId: 'insight-waste',
      }));
    });
  });

  it('opens latest Insights links with the current default range and scope instead of stale stored filters', async () => {
    const latestRange = getDefaultLastTwoWeeksDateRange();
    window.localStorage.setItem('ad-pulse-insights-view', JSON.stringify({
      selectedAccountIds: ['account-1'],
      selectedRange: { endDate: '2026-01-02', startDate: '2026-01-01' },
    }));

    renderInsightsPage(['/app/insights?range=latest']);

    await waitFor(() => {
      expect(adPulseApiMock.getInsights).toHaveBeenCalledWith('token-1', expect.objectContaining({
        accountIds: undefined,
        endDate: latestRange.endDate,
        startDate: latestRange.startDate,
      }), 'workspace-owner');
    });
  });

  it('opens full-scope Insights deep links without stale stored account filters', async () => {
    window.localStorage.setItem('ad-pulse-insights-view', JSON.stringify({
      selectedAccountIds: ['account-1'],
      selectedRange: { endDate: '2026-01-02', startDate: '2026-01-01' },
    }));

    renderInsightsPage(['/app/insights?startDate=2026-04-10&endDate=2026-04-23&scope=full']);

    await waitFor(() => {
      expect(adPulseApiMock.getInsights).toHaveBeenCalledWith('token-1', expect.objectContaining({
        accountIds: undefined,
        endDate: '2026-04-23',
        startDate: '2026-04-10',
      }), 'workspace-owner');
    });
  });

  it('does not show stale workspace insights when the selected workspace has no access', async () => {
    const view = renderInsightsPage();

    expect(await screen.findByText('Prospecting Waste')).toBeInTheDocument();

    adPulseApiMock.getInsights.mockRejectedValueOnce(Object.assign(new Error('An active subscription is required for AdPulse'), { code: 'ENTITLEMENT_REQUIRED' }));
    workspaceContextMock.selectedWorkspace = {
      canWrite: true,
      id: 'workspace-unpaid',
      name: 'Unpaid Workspace',
      ownerUserId: 'user-1',
      role: 'OWNER',
    };

    view.rerender(
      <MemoryRouter initialEntries={['/app/insights']}>
        <TopNavProvider>
          <TestTopNav />
          <InsightsPage />
        </TopNavProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(adPulseApiMock.getInsights).toHaveBeenLastCalledWith('token-1', expect.any(Object), 'workspace-unpaid');
    });
    expect(await screen.findByText('Access required')).toBeInTheDocument();
    expect(screen.getByText('This workspace does not have access to this feature.')).toBeInTheDocument();
    expect(screen.queryByText('Prospecting Waste')).not.toBeInTheDocument();
  });

  it('keeps the previous workspace out of the view when a late refresh follows a failed switch', async () => {
    const user = userEvent.setup();
    const view = renderInsightsPage();
    await screen.findByText('Prospecting Waste');

    let finishOldRefresh!: (response: InsightsResponse) => void;
    adPulseApiMock.getInsights.mockImplementationOnce(() => new Promise<InsightsResponse>((resolve) => {
      finishOldRefresh = resolve;
    }));
    await user.click(screen.getByRole('button', { name: 'Refresh view' }));
    adPulseApiMock.getInsights.mockRejectedValueOnce(new Error('Workspace history unavailable'));
    adPulseApiMock.getPaymentsReport.mockResolvedValueOnce(buildPaymentsResponse({
      insights: [],
      summary: { ...buildPaymentsResponse().summary!, grossReceived: 55, netReceived: 15 },
    }));
    workspaceContextMock.selectedWorkspace = { ...workspaceContextMock.selectedWorkspace, id: 'workspace-guest', name: 'Guest Workspace' };
    view.rerender(
      <MemoryRouter initialEntries={['/app/insights']}>
        <TopNavProvider>
          <TestTopNav />
          <InsightsPage />
        </TopNavProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Workspace history unavailable')).toBeInTheDocument();
    await act(async () => finishOldRefresh(buildInsightsResponse([wastedSpend])));
    expect(screen.queryByText('Prospecting Waste')).not.toBeInTheDocument();
    expect(screen.queryByText('Gross €520')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Account insight status')).toHaveTextContent('Guest Workspace');
    expect(screen.getByText('€15.00')).toBeInTheDocument();
  });

  it('shows business memory in its own tab and hides General command center content', async () => {
    const user = userEvent.setup();
    renderInsightsPage();

    expect(await screen.findByText('Every campaign and ad set')).toBeInTheDocument();

    const generalLink = screen.getByRole('link', { name: 'General' });
    const memoryLink = screen.getByRole('link', { name: 'Business memory' });
    generalLink.focus();
    await user.tab();
    expect(memoryLink).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(memoryLink).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByText('Audience expansion')).toBeInTheDocument();
    expect(screen.queryByText('Every campaign and ad set')).not.toBeInTheDocument();
    expect(screen.queryByText('Best CPV')).not.toBeInTheDocument();
  });

  it('suppresses account aggregate reporting issues when child campaigns have data', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([reportingIssue, trafficLeader]));

    renderInsightsPage();

    expect(await screen.findByText('Largest volume')).toBeInTheDocument();
    expect(screen.queryByText('Reporting issue')).not.toBeInTheDocument();

    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText('Sample Profile')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Data issue')).not.toBeInTheDocument();
    expect(within(queue).queryByText('No clicks reported')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Review tracking')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Problem')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(telemetryMock.trackEvent).toHaveBeenCalledWith('insights_ranked_viewed', expect.objectContaining({
        totalInsights: 1,
        topInsightId: 'insight-traffic',
      }));
    });
  });

  it('suppresses account reporting issues when children have non-zero spend data', async () => {
    const spendOnlyChild = buildInsight({
      entityId: 'campaign-spend-only-child',
      entityName: 'Spend Only Child',
      id: 'insight-spend-only-child',
      metrics: {
        clicks: metric(0, 24, -100),
        instagramProfileVisits: metric(0, 12, -100),
        spend: metric(45, 42, 7.1),
      },
      type: 'data_tracking_issue',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([reportingIssue, spendOnlyChild]));

    renderInsightsPage();

    expect(await screen.findByText('Reporting issue')).toBeInTheDocument();
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText('Sample Profile')).not.toBeInTheDocument();
    expect(within(queue).getByText('Spend Only Child')).toBeInTheDocument();
    expect(within(queue).getAllByText('Data issue').length).toBeGreaterThan(0);
  });

  it('keeps account reporting issues when child campaigns also have zero delivery data', async () => {
    const zeroChild = buildInsight({
      entityId: 'campaign-zero-child',
      entityName: 'Zero Delivery Child',
      id: 'insight-zero-child',
      metrics: {
        clicks: metric(0, 24, -100),
        impressions: metric(0, 1200, -100),
        instagramProfileVisits: metric(0, 12, -100),
        spend: metric(0, 42, -100),
      },
      type: 'stable_performance',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([reportingIssue, zeroChild]));

    renderInsightsPage();

    expect(await screen.findByText('Reporting issue')).toBeInTheDocument();
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getByText('Sample Profile')).toBeInTheDocument();
    expect(within(queue).getByText('Zero Delivery Child')).toBeInTheDocument();
  });

  it('suppresses account reporting issues when child campaigns have purchase delivery data', async () => {
    const purchaseChild = buildInsight({
      entityId: 'campaign-purchase-child',
      entityName: 'Purchase Delivery Child',
      id: 'insight-purchase-child',
      metrics: {
        purchases: metric(3, 0, null),
      } as unknown as InsightItem['metrics'],
      type: 'stable_performance',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([reportingIssue, purchaseChild]));

    renderInsightsPage();

    expect(await screen.findByText('Purchase Delivery Child')).toBeInTheDocument();
    expect(screen.queryByText('Reporting issue')).not.toBeInTheDocument();
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText('Sample Profile')).not.toBeInTheDocument();
  });

  it('suppresses business aggregate reporting issues by account label when ids differ', async () => {
    const businessIssue = buildInsight({
      ...reportingIssue,
      accountId: 'business-aggregate-1',
      accountName: null,
      entityId: 'business-aggregate-1',
      entityName: 'Sample Profile',
      externalAccountId: null,
      id: 'insight-business-reporting-stopped',
    });
    const childWithDelivery = buildInsight({
      ...creativeFatigue,
      accountId: 'ad-account-sample',
      accountName: 'Sample Profile',
      externalAccountId: 'act-sample',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([businessIssue, childWithDelivery]));

    renderInsightsPage();

    expect(await screen.findByText('Creative / traffic fatigue')).toBeInTheDocument();
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText('Sample Profile')).not.toBeInTheDocument();
    expect(within(queue).getByText('Demo traffic TOF Country')).toBeInTheDocument();
  });

  it('suppresses runtime business reporting issues and updates analyzed counts when children have delivery', async () => {
    const businessIssue = buildInsight({
      ...reportingIssue,
      accountId: 'business-aggregate-1',
      accountName: null,
      entityId: 'business-aggregate-1',
      entityLabel: 'business',
      entityLevel: 'business' as InsightItem['entityLevel'],
      entityName: 'Sample Profile',
      externalAccountId: null,
      id: 'insight-business-runtime-reporting-stopped',
    });
    const childWithDelivery = buildInsight({
      ...creativeFatigue,
      accountId: 'ad-account-sample',
      accountName: 'Sample Profile',
      externalAccountId: 'act-sample',
      metrics: {
        ...creativeFatigue.metrics,
        clicks: metric(717, 640, 12),
      },
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([businessIssue, childWithDelivery]));

    renderInsightsPage();

    expect(await screen.findByText('Creative / traffic fatigue')).toBeInTheDocument();
    expect(screen.getByLabelText('Account insight status')).toHaveTextContent('1 item');
    expect(screen.queryByText('Reporting issue')).not.toBeInTheDocument();
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText('Sample Profile')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Data issue')).not.toBeInTheDocument();
    expect(within(queue).getByText('Demo traffic TOF Country')).toBeInTheDocument();

    await waitFor(() => {
      expect(telemetryMock.trackEvent).toHaveBeenCalledWith('insights_ranked_viewed', expect.objectContaining({
        totalInsights: 1,
        topInsightId: 'insight-creative-fatigue',
      }));
    });
  });

  it('does not suppress account reporting issues from same-name child accounts on another platform', async () => {
    const accountIssue = buildInsight({
      accountId: null,
      accountName: 'Shared Account Name',
      entityId: 'account-shared-name',
      entityLevel: 'account',
      entityName: 'Shared Account Name',
      externalAccountId: null,
      id: 'insight-shared-name-reporting',
      metrics: reportingIssue.metrics,
      operatorAction: 'investigate_tracking',
      platform: 'meta',
      priorityGroup: 'fix_now',
      severity: 'critical',
      statusLabel: 'Reporting stopped',
      type: 'data_tracking_issue',
    });
    const otherPlatformChild = buildInsight({
      accountId: null,
      accountName: 'Shared Account Name',
      entityId: 'campaign-google-delivery',
      entityName: 'Google Delivery Child',
      externalAccountId: null,
      id: 'insight-google-delivery-child',
      metrics: {
        clicks: metric(32, 20, 60),
        impressions: metric(1200, 900, 33.3),
        spend: metric(65, 50, 30),
      },
      platform: 'google',
      type: 'stable_performance',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([accountIssue, otherPlatformChild]));

    renderInsightsPage();

    expect(await screen.findByText('Reporting issue')).toBeInTheDocument();
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getByText('Shared Account Name')).toBeInTheDocument();
    expect(within(queue).getByText('Data issue')).toBeInTheDocument();
  });

  it('labels identical campaign and ad set rollups instead of treating them as separate decisions', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([duplicateCampaignRollup, duplicateAdSetRollup]));
    adPulseApiMock.getPaymentsReport.mockResolvedValueOnce(buildPaymentsResponse({ insights: [] }));

    renderInsightsPage();

    expect((await screen.findAllByText('Best CPV')).length).toBeGreaterThan(0);

    const cards = (await screen.findByRole('heading', { name: 'Winners, risks, and waits' })).closest('section') as HTMLElement;
    expect(within(cards).getAllByText('Campaign Rollup').length).toBeGreaterThan(0);
    expect(within(cards).queryByText('Campaign Rollup - Main Ad Set')).not.toBeInTheDocument();

    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getAllByText('Campaign Rollup').length).toBeGreaterThan(0);
    expect(within(queue).getByText('Campaign Rollup - Main Ad Set')).toBeInTheDocument();
    expect(within(queue).getByText('Under Campaign Rollup')).toBeInTheDocument();
    expect(within(queue).getByText('Campaign summary')).toBeInTheDocument();
    expect(within(queue).getByText('Ad set driver')).toBeInTheDocument();

    await user.click(within(queue).getByRole('button', { name: /Campaign Rollup - Main Ad Set/i }));

    expect(within(queue).getByText('Ad set driver under campaign summary.')).toBeInTheDocument();
    expect(within(queue).getByText('Nested under Campaign Rollup')).toBeInTheDocument();
    expect(within(queue).getByText('Metrics match the campaign summary')).toBeInTheDocument();
    expect(within(queue).getByText('This ad set mirrors Campaign Rollup, so it is nested instead of counted as another top decision.')).toBeInTheDocument();
  });

  it('does not label same-name ad sets as rollup drivers when parent ids differ', async () => {
    const sameNameWrongParentAdSet = buildInsight({
      ...duplicateAdSetRollup,
      id: 'insight-rollup-adset-wrong-parent',
      parentCampaignId: 'another-campaign-id',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([duplicateCampaignRollup, sameNameWrongParentAdSet]));

    renderInsightsPage();

    await screen.findByText('Campaign Rollup - Main Ad Set');
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText('Campaign summary')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Ad set driver')).not.toBeInTheDocument();
  });

  it('does not nest mirrored ad sets from another account by parent name alone', async () => {
    const sameNameOtherAccountAdSet = buildInsight({
      ...duplicateAdSetRollup,
      accountId: 'account-2',
      accountName: 'Other Account',
      externalAccountId: 'ext-2',
      id: 'insight-rollup-adset-other-account',
      parentCampaignId: null,
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([duplicateCampaignRollup, sameNameOtherAccountAdSet]));

    renderInsightsPage();

    await screen.findByText('Campaign Rollup - Main Ad Set');
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText('Campaign summary')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Ad set driver')).not.toBeInTheDocument();
  });

  it('shows reporting issue when all visible delivery has stopped', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([reportingIssue]));

    renderInsightsPage();

    expect(await screen.findByText('Reporting issue')).toBeInTheDocument();
    expect(screen.getAllByText('Review tracking').length).toBeGreaterThan(0);
  });

  it('does not classify no-conversion spend as a tracking issue', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([noConversionSpend]));

    renderInsightsPage();

    expect((await screen.findAllByText('Spend wasting')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Reporting issue')).not.toBeInTheDocument();

    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getByText('No Conversion Spend')).toBeInTheDocument();
    expect(within(queue).getByText('Problem')).toBeInTheDocument();
    expect(within(queue).getAllByText('Spend with no attributed revenue').length).toBeGreaterThan(0);
    expect(within(queue).queryByText('Data issue')).not.toBeInTheDocument();
    expect(within(queue).queryByText('No clicks reported')).not.toBeInTheDocument();
  });

  it('treats weak-attribution wasted spend as a traffic read instead of a sales problem', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([weakAttributionSpend]));

    renderInsightsPage();

    expect((await screen.findAllByText('Best CPV')).length).toBeGreaterThan(0);
    expect(screen.getByText('Largest volume')).toBeInTheDocument();
    expect(screen.queryByText('Spend wasting')).not.toBeInTheDocument();
    expect(screen.queryByText('Reporting issue')).not.toBeInTheDocument();

    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getByText('Creator Awareness Spend')).toBeInTheDocument();
    expect(within(queue).getByText('Winning')).toBeInTheDocument();
    expect(within(queue).getAllByText('Best CPV').length).toBeGreaterThan(0);
    expect(within(queue).queryByText('Revenue attribution weak')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Problem')).not.toBeInTheDocument();
    expect(within(queue).queryByText('Spend with no attributed revenue')).not.toBeInTheDocument();
  });

  it('combines mixed leader signals without hiding a separate creative fatigue issue', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([mixedTrafficLeader, creativeFatigue]));
    adPulseApiMock.getPaymentsReport.mockResolvedValueOnce(buildPaymentsResponse({ insights: [] }));

    renderInsightsPage();

    const cards = (await screen.findByRole('heading', { name: 'Winners, risks, and waits' })).closest('section') as HTMLElement;
    const mixedCard = (await within(cards).findByText('Best volume and CPV, but weakening')).closest('article') as HTMLElement;
    expect(within(cards).queryByText('Best early CPV')).not.toBeInTheDocument();
    expect(within(mixedCard).getByText('94')).toBeInTheDocument();
    expect(within(mixedCard).getByText('Profile visits')).toBeInTheDocument();
    expect(within(mixedCard).getByText('CPV €0.32')).toBeInTheDocument();
    expect(within(mixedCard).getByText('CPV +111%')).toBeInTheDocument();
    expect(within(mixedCard).getByText('Profile visits -82%')).toBeInTheDocument();
    expect(within(mixedCard).getByText('Strongest current audience result, but efficiency worsened.')).toBeInTheDocument();
    expect(within(mixedCard).getByText('Hold, do not scale')).toBeInTheDocument();
    expect(screen.getAllByText('Creative / traffic fatigue').length).toBeGreaterThan(0);
    expect(screen.getByText('No scale move yet')).toBeInTheDocument();
    expect(screen.getByText('Payments connected')).toBeInTheDocument();
    expect(screen.queryByText('Largest volume')).not.toBeInTheDocument();
    expect(screen.queryByText('Traffic slipping')).not.toBeInTheDocument();
    expect(screen.getAllByText('Hold, do not scale').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Review creative').length).toBeGreaterThan(0);
    expect(within(cards).getByText('2 items monitored')).toBeInTheDocument();

    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getAllByText('Weakening').length).toBeGreaterThan(0);
    expect(within(queue).getAllByText('Best volume and CPV, but weakening').length).toBeGreaterThan(0);
    expect(within(queue).getAllByText('CPC up 71%, CTR down 28%').length).toBeGreaterThan(0);
  });

  it('frames a weakening CPV leader as mixed instead of a pure winner card', async () => {
    const weakeningCpvLeader = buildInsight({
      action: 'Hold current budget and do not scale.',
      confidence: 0.76,
      context: trafficLeader.context,
      currency: 'EUR',
      entityId: 'campaign-weakening-cpv',
      entityName: 'Cheap CPV Losing Steam',
      id: 'insight-weakening-cpv',
      metrics: {
        costPerInstagramProfileVisit: metric(0.2, 0.12, 66.7),
        instagramProfileVisits: metric(120, 150, -20),
        spend: metric(24, 18, 33.3),
      },
      priorityGroup: 'fix_now',
      severity: 'high',
      statusLabel: 'Traffic slipping',
      type: 'stable_performance',
      whatHappened: 'CPV rose while profile visits softened.',
      why: 'Cheapest profile visits are weakening.',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([trafficLeader, weakeningCpvLeader]));

    renderInsightsPage();

    const cards = (await screen.findByRole('heading', { name: 'Winners, risks, and waits' })).closest('section') as HTMLElement;
    const mixedCard = (await within(cards).findByText('Best CPV, but weakening')).closest('article') as HTMLElement;
    expect(within(cards).queryByText('Best CPV')).not.toBeInTheDocument();
    expect(within(cards).getByText('Largest volume')).toBeInTheDocument();
    expect(within(cards).queryByText('Traffic slipping')).not.toBeInTheDocument();
    expect(within(mixedCard).getByText('€0.20')).toBeInTheDocument();
    expect(within(mixedCard).getByText('CPV')).toBeInTheDocument();
    expect(within(mixedCard).getByText('CPV +67%')).toBeInTheDocument();
    expect(within(mixedCard).getByText('Profile visits -20%')).toBeInTheDocument();
    expect(within(mixedCard).getByText('Hold, do not scale')).toBeInTheDocument();
  });

  it('keeps a separate Best CPV card when a different volume leader is weakening', async () => {
    const stableCpvLeader = buildInsight({
      action: 'Keep live while efficiency holds.',
      confidence: 0.76,
      context: trafficLeader.context,
      currency: 'EUR',
      entityId: 'campaign-stable-cpv-leader',
      entityName: 'Stable Cheap CPV',
      id: 'insight-stable-cpv-leader',
      metrics: {
        costPerInstagramProfileVisit: metric(0.18, 0.22, -18.2),
        instagramProfileVisits: metric(40, 34, 17.6),
        spend: metric(7.2, 7.48, -3.7),
      },
      priorityGroup: 'watch',
      statusLabel: 'Traffic leader',
      type: 'stable_performance',
      whatHappened: 'Profile visits remained efficient.',
      why: 'It has the cheapest stable profile visits.',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([mixedTrafficLeader, stableCpvLeader]));
    adPulseApiMock.getPaymentsReport.mockResolvedValueOnce(buildPaymentsResponse({ insights: [] }));

    renderInsightsPage();

    const cards = (await screen.findByRole('heading', { name: 'Winners, risks, and waits' })).closest('section') as HTMLElement;
    const mixedCard = (await within(cards).findByText('Largest volume, but weakening')).closest('article') as HTMLElement;
    const bestCpvCard = within(cards).getByText('Best CPV').closest('article') as HTMLElement;
    expect(within(mixedCard).getByText('Demo traffic 3 TOF LAL 1%')).toBeInTheDocument();
    expect(within(mixedCard).getByText('Hold, do not scale')).toBeInTheDocument();
    expect(within(bestCpvCard).getByText('Stable Cheap CPV')).toBeInTheDocument();
    expect(within(bestCpvCard).getByText('Keep live, recheck')).toBeInTheDocument();
  });

  it('uses active data days only when low active days block scale', async () => {
    const monitoredItems = [2, 5, 4, 3].map((activeDays, index) => buildInsight({
      ...learningItem,
      context: { ...learningItem.context!, activeDaysInWindow: activeDays },
      entityId: `campaign-learning-${index}`,
      entityName: `Learning Campaign ${index + 1}`,
      id: `insight-learning-${index}`,
    }));
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse(monitoredItems));

    renderInsightsPage();

    const noScaleCard = (await screen.findByText('No scale move yet')).closest('article') as HTMLElement;
    expect(within(noScaleCard).getByText('2')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('active data days')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('Not enough active days for a firm budget move.')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('4 items monitored')).toBeInTheDocument();
    expect(within(noScaleCard).queryByText('items')).not.toBeInTheDocument();
  });

  it('explains the real blocker when active days are sufficient but no campaign is safe to scale', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([
      buildInsight({
        ...mixedTrafficLeader,
        context: { ...mixedTrafficLeader.context!, activeDaysInWindow: 14 },
      }),
      buildInsight({
        ...creativeFatigue,
        context: { ...creativeFatigue.context!, activeDaysInWindow: 14 },
      }),
    ]));

    renderInsightsPage();

    const noScaleCard = (await screen.findByText('No scale move yet')).closest('article') as HTMLElement;
    expect(within(noScaleCard).getByText('0')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('scale candidates')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('Best campaign is weakening; revenue attribution is partial.')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('Recheck in 2 days')).toBeInTheDocument();
    expect(within(noScaleCard).queryByText('active data days')).not.toBeInTheDocument();
    expect(within(noScaleCard).queryByText('Active data days are not enough for a firm budget move yet.')).not.toBeInTheDocument();
  });

  it('calls out CPV/CPC worsening when active days are sufficient and cost trend blocks scale', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce({
      ...buildInsightsResponse([
        buildInsight({
          context: {
            activeDaysInWindow: 14,
            attributionQuality: 'strong',
            evidenceQuality: 'moderate',
            funnelType: 'creator',
            lifecycleStage: 'stabilizing',
            primaryGoal: 'traffic',
            recommendationStrengthCap: 'soft_action',
            spendTier: 'small',
          },
          entityId: 'campaign-volume-stable',
          entityName: 'Stable Volume Campaign',
          id: 'insight-volume-stable',
          metrics: {
            clicks: metric(220, 210, 4.8),
            cpc: metric(0.16, 0.15, 6.7),
            spend: metric(35.2, 31.5, 11.7),
          },
        }),
        buildInsight({
          context: {
            activeDaysInWindow: 14,
            attributionQuality: 'strong',
            evidenceQuality: 'moderate',
            funnelType: 'creator',
            lifecycleStage: 'stabilizing',
            primaryGoal: 'traffic',
            recommendationStrengthCap: 'soft_action',
            spendTier: 'small',
          },
          entityId: 'campaign-cost-worsened',
          entityName: 'Cost Worsened Campaign',
          id: 'insight-cost-worsened',
          metrics: {
            clicks: metric(70, 80, -12.5),
            cpc: metric(0.28, 0.14, 100),
            spend: metric(19.6, 11.2, 75),
          },
        }),
      ]),
      sharedCaveats: [],
    });

    renderInsightsPage();

    const noScaleCard = (await screen.findByText('No scale move yet')).closest('article') as HTMLElement;
    expect(within(noScaleCard).getByText('0')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('scale candidates')).toBeInTheDocument();
    expect(within(noScaleCard).getByText('CPV/CPC worsened; no clean scale candidate.')).toBeInTheDocument();
    expect(within(noScaleCard).queryByText('active data days')).not.toBeInTheDocument();
  });

  it('uses non-contradictory drawer copy for best early CPV', async () => {
    const user = userEvent.setup();
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([earlyProfileVisitLeader]));

    renderInsightsPage();

    const rowButton = await screen.findByRole('button', { name: /Demo traffic 2 TOF LAL 2%/i });
    expect(rowButton.closest('tr')).not.toHaveTextContent('->');
    await user.click(rowButton);

    expect(screen.getAllByText('Best early CPV').length).toBeGreaterThan(0);
    expect(screen.getByText('Not enough proof to scale yet.')).toBeInTheDocument();
    expect(screen.getByText('Keep live at current budget and recheck after the next complete data window.')).toBeInTheDocument();
    expect(screen.getByText('Best CPV among current campaigns, but still early.')).toBeInTheDocument();
    expect(screen.getByText('Generated 89 profile visits from 83 clicks.')).toBeInTheDocument();
    expect(screen.getByText('Only 2 active days.')).toBeInTheDocument();
    expect(screen.getByText('A third active day with stable CPV would strengthen the read.')).toBeInTheDocument();
    expect(screen.queryByText(/early efficiency is weak/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Profile visits is 89.')).not.toBeInTheDocument();
    expect(screen.queryByText('The next complete window should show whether the CPV holds.')).not.toBeInTheDocument();
  });

  it('uses metric-specific drawer wording instead of generic conversions copy', async () => {
    const user = userEvent.setup();
    const profileVisitInsight = buildInsight({
      confidence: 0.72,
      context: {
        activeDaysInWindow: 4,
        attributionQuality: 'weak',
        evidenceQuality: 'moderate',
        funnelType: 'creator',
        lifecycleStage: 'stable',
        primaryGoal: 'audience_growth',
        recommendationStrengthCap: 'soft_action',
        spendTier: 'small',
      },
      entityId: 'campaign-profile-visit-copy',
      entityName: 'Profile Visit Campaign',
      id: 'insight-profile-visit-copy',
      metrics: {
        clicks: metric(900, 720, 25),
        costPerInstagramProfileVisit: metric(0.22, 0.25, -12),
        instagramProfileVisits: metric(782, 500, 56.4),
        spend: metric(172.04, 125, 37.6),
      },
      narrative: {
        confidence: 0.72,
        entityId: 'campaign-profile-visit-copy',
        entityName: 'Profile Visit Campaign',
        estimatedImpact: null,
        explanation: 'Profile visits are the useful signal.',
        mainDiagnosis: 'Profile Visit Campaign has a profile-visit signal.',
        primaryAction: 'Keep watching profile visits.',
        supportingSignals: ['Most conversions came from Demo traffic 3 TOF LAL 1% (782 reported results, 80%).'],
        suppressedInsightIds: [],
      },
      priorityGroup: 'watch',
      type: 'stable_performance',
      whatHappened: 'Most conversions came from Demo traffic 3 TOF LAL 1% (782 reported results, 80%).',
      why: 'Profile visits are the actual reported result.',
    });
    const largerProfileVisitLeader = buildInsight({
      ...profileVisitInsight,
      entityId: 'campaign-larger-profile-visit-leader',
      entityName: 'Larger Profile Visit Leader',
      id: 'insight-larger-profile-visit-leader',
      metrics: {
        ...profileVisitInsight.metrics,
        instagramProfileVisits: metric(900, 650, 38.5),
      },
      narrative: undefined,
      whatHappened: 'Largest profile visit signal.',
    });
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([profileVisitInsight, largerProfileVisitLeader]));

    renderInsightsPage();

    const rowButton = await screen.findByRole('button', { name: /Profile Visit Campaign/i });
    await user.click(rowButton);

    expect(screen.getAllByText('Most profile visits came from Demo traffic 3 TOF LAL 1% (782 reported results, 80%).').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Most conversions came from/i)).not.toBeInTheDocument();
  });

  it('does not repeat account-level decision conditions inside row drawers', async () => {
    const user = userEvent.setup();
    const accountCondition = 'Account-level condition should stay out of individual row drawers.';
    adPulseApiMock.getInsights.mockResolvedValueOnce({
      ...buildInsightsResponse([efficiencyLeader]),
      accountDecisionSummary: {
        accountNarrative: 'Account story belongs in the account summary.',
        campaignRoles: [],
        consolidationReadiness: 'watch_candidates',
        currentLeaderCampaignId: null,
        nextDecisionCondition: accountCondition,
        noClearLeaderReason: 'No clear leader yet.',
        primaryAction: 'monitor',
        primaryRecommendation: 'Monitor the account.',
        recheckInDays: 2,
        sharedCaveats: [],
        supportingSignals: [],
      },
    });

    renderInsightsPage();

    const rowButton = await screen.findByRole('button', { name: /Efficiency Winner/i });
    await user.click(rowButton);

    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).queryByText(accountCondition)).not.toBeInTheDocument();
  });

  it('expands row drawers inline and keeps report links wired to Reports', async () => {
    const user = userEvent.setup();
    renderInsightsPage();

    const rowButton = await screen.findByRole('button', { name: /Revenue Winner Campaign With A Very Long Name/i });
    expect(rowButton).toHaveAttribute('aria-expanded', 'false');

    await user.click(rowButton);

    expect(rowButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText('High recommendation confidence').length).toBeGreaterThan(0);
    expect(screen.queryByText('Holding budget should preserve the current sales signal.')).not.toBeInTheDocument();
    expect(screen.queryByText('More post-purchase attribution would improve the read.')).not.toBeInTheDocument();

    const reportLink = screen.getAllByRole('link', { name: /Inspect in reports|Inspect ROAS and CPA/i })[0];
    expect(reportLink).toHaveAttribute('href', expect.stringContaining('/app/reports/business?'));
    expect(reportLink).toHaveAttribute('href', expect.stringContaining('focusEntityId='));
  });

  it('filters the action queue without rendering separate verbose sections', async () => {
    const user = userEvent.setup();
    renderInsightsPage();

    const queue = (await screen.findByRole('heading', { name: 'Every campaign and ad set' })).closest('section') as HTMLElement;
    await user.click(within(queue).getByRole('tab', { name: 'Learning' }));

    expect(within(queue).getByText('New Creative Test')).toBeInTheDocument();
    expect(within(queue).queryByText('Prospecting Waste')).not.toBeInTheDocument();

    expect(screen.queryByRole('heading', { name: 'Account story' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Recommended plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Keep watching' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Still learning' })).not.toBeInTheDocument();
  });

  it('works when revenue attribution is unavailable and all campaigns are learning', async () => {
    adPulseApiMock.getInsights.mockResolvedValueOnce(buildInsightsResponse([learningItem]));
    adPulseApiMock.getPaymentsReport.mockResolvedValueOnce(buildPaymentsResponse({ insights: [] }));

    renderInsightsPage();

    expect(await screen.findByText('No scale move yet')).toBeInTheDocument();
    expect(screen.queryByText('Sales leader')).not.toBeInTheDocument();
    expect(screen.queryByText('Largest volume')).not.toBeInTheDocument();
    expect(screen.getAllByText('Best early CPC').length).toBeGreaterThan(0);
    const cards = screen.getByRole('heading', { name: 'Winners, risks, and waits' }).closest('section') as HTMLElement;
    expect(within(cards).getByText('2')).toBeInTheDocument();
    expect(within(cards).getByText('active data days')).toBeInTheDocument();
    expect(within(cards).getByText('Not enough active days for a firm budget move.')).toBeInTheDocument();
    expect(within(cards).getByText('Recheck in 2 days')).toBeInTheDocument();
    expect(screen.queryByText('Emerging, not scale-ready')).not.toBeInTheDocument();
    expect(screen.getAllByText('New Creative Test').length).toBeGreaterThan(0);
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    expect(within(queue).getAllByText('Clicks').length).toBeGreaterThan(0);
    expect(within(queue).queryByText('Visits')).not.toBeInTheDocument();
    expect(screen.getAllByText('Wait').length).toBeGreaterThan(0);
  });

  it('keeps the command center usable when payments fail to load', async () => {
    adPulseApiMock.getPaymentsReport.mockRejectedValueOnce(new Error('Payments service unavailable'));

    renderInsightsPage();

    expect(await screen.findByText('Payments unavailable')).toBeInTheDocument();
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Payments not connected')).not.toBeInTheDocument();
    expect(screen.getByText('Every campaign and ad set')).toBeInTheDocument();
  });

  it('clears the previous period when the new dates return payments but Insights fail', async () => {
    const user = userEvent.setup();
    renderInsightsPage(['/app/insights?startDate=2026-04-10&endDate=2026-04-12&scope=full']);
    await screen.findByText('Ready to scale');
    adPulseApiMock.getInsights.mockRejectedValueOnce(new Error('Period refresh failed'));
    adPulseApiMock.getPaymentsReport.mockImplementationOnce((_token, request, workspaceId) => Promise.resolve(
      buildPaymentsResponse({
        startDate: request.startDate,
        endDate: request.endDate,
        provenance: {
          workspaceId, scope: 'workspace', paymentProviders: [],
          generatedAt: '2026-12-20T08:30:00Z', completeness: 'complete', warnings: [],
        },
        summary: { ...buildPaymentsResponse().summary!, grossReceived: 74, netReceived: 34 },
      }),
    ));

    await user.click(screen.getByRole('button', { name: /Global date range:/ }));
    await user.click(screen.getByRole('button', { name: 'Last 30 days' }));
    expect(await screen.findByText('Period refresh failed')).toBeInTheDocument();
    expect(screen.queryByText('Ready to scale')).not.toBeInTheDocument();
    expect(screen.queryByText('Gross €520')).not.toBeInTheDocument();
    expect(screen.getByText('€34.00')).toBeInTheDocument();
    expect(screen.getByText('Workspace payments received')).toBeInTheDocument();
  });

  it('clears the previous rows on a failed account refresh on every tab', async () => {
    const user = userEvent.setup();
    renderInsightsPage();
    await screen.findByText('Ready to scale');
    adPulseApiMock.getInsights.mockRejectedValueOnce(new Error('Account refresh failed'));

    await user.click(screen.getByRole('button', { name: /Ad accounts:/ }));
    await user.click(screen.getByLabelText(/Growth Account/));
    expect(screen.queryByText('Ready to scale')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Ad accounts:/ }));
    await user.click(screen.getByRole('button', { name: 'Refresh view' }));

    expect(await screen.findByText('Account refresh failed')).toBeInTheDocument();
    expect(screen.queryByText('Every campaign and ad set')).not.toBeInTheDocument();
    expect(screen.getByText('Workspace payments received')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Business memory' }));
    expect(screen.getByText('Account refresh failed')).toBeInTheDocument();
  });

  it('renders the server recommendation order and labels partial results', async () => {
    adPulseApiMock.getInsights.mockImplementationOnce((_token, request, workspaceId) => {
      const result = buildInsightsResponse([learningItem, scaleCandidate]);
      const range = { start: request.startDate, end: request.endDate };
      return Promise.resolve({
        ...result,
        range,
        primaryRecommendation: null,
        provenance: {
          workspaceId, accountIds: ['account-1'], accountScopeKeys: ['meta:ext-1'], range,
          currency: 'EUR', timezone: 'UTC', generatedAt: '2026-04-11T08:30:00Z',
          completeness: 'partial', warnings: ['Only one ad account returned history.'],
        },
      });
    });
    renderInsightsPage();

    expect(await screen.findByText('Only one ad account returned history.')).toBeInTheDocument();
    expect(screen.getByLabelText('Account insight status')).toHaveTextContent(/Calculated .*UTC/);
    const queue = screen.getByRole('heading', { name: 'Every campaign and ad set' }).closest('section') as HTMLElement;
    const queueRows = within(queue).getAllByRole('row').filter((row) => row.querySelector('td') && !row.querySelector('td[colspan]'));
    expect(queueRows[0]).toHaveTextContent(learningItem.entityName);
    expect(queueRows[1]).toHaveTextContent(scaleCandidate.entityName);
    expect(screen.queryByText('Ready to scale')).not.toBeInTheDocument();
  });

  it('applies account filters through the command center controls', async () => {
    const user = userEvent.setup();
    renderInsightsPage();

    await screen.findByRole('heading', { name: 'Insights' });
    await user.click(screen.getByRole('button', { name: /Ad accounts:/ }));
    await user.click(screen.getByLabelText(/Growth Account/));
    await user.click(screen.getByRole('button', { name: /Ad accounts:/ }));
    await user.click(screen.getByRole('button', { name: 'Refresh view' }));

    await waitFor(() => {
      expect(adPulseApiMock.getInsights).toHaveBeenLastCalledWith('token-1', expect.objectContaining({
        accountIds: ['account-1'],
      }), 'workspace-owner');
    });
  });
});
