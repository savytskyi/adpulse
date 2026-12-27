jest.mock('../../../lib/database', () => ({
  adAccount: {
    findMany: jest.fn(),
  },
  changeMarker: {
    findMany: jest.fn(),
  },
  platformConnection: {
    findMany: jest.fn(),
  },
  reportConfig: {
    findUnique: jest.fn(),
  },
  reportRun: {
    findMany: jest.fn(),
  },
}));

import prisma from '../../../lib/database';
import { ChangeMarkerEvaluationService } from '../../../modules/adPulse/insights/changeMarkers/changeMarkerEvaluation';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function buildDailyRun(date: string, conversions: number, revenue = conversions * 20, spend = 50, clicks = 100) {
  return {
    id: `run-${date}`,
    userId: 'user-1',
    workspaceId: 'workspace-1',
    status: 'SUCCESS',
    periodStart: new Date(`${date}T00:00:00.000Z`),
    periodEnd: new Date(`${date}T00:00:00.000Z`),
    isMock: false,
    createdAt: new Date(`${date}T08:00:00.000Z`),
    campaignRows: [
      {
        platform: 'GOOGLE',
        accountId: '1234567890',
        accountName: 'Search',
        campaignId: 'campaign-1',
        campaignName: 'Search Campaign',
        status: 'ACTIVE',
        spend,
        impressions: 1000,
        clicks,
        conversions,
        revenue,
      },
    ],
    metricRows: [],
  } as any;
}

function buildAudienceDailyRun(date: string, instagramFollows: number, spend = 30, clicks = 60) {
  return {
    id: `run-${date}`,
    userId: 'user-1',
    workspaceId: 'workspace-1',
    status: 'SUCCESS',
    periodStart: new Date(`${date}T00:00:00.000Z`),
    periodEnd: new Date(`${date}T00:00:00.000Z`),
    isMock: false,
    createdAt: new Date(`${date}T08:00:00.000Z`),
    campaignRows: [
      {
        platform: 'GOOGLE',
        accountId: '1234567890',
        accountName: 'Search',
        campaignId: 'campaign-1',
        campaignName: 'Search Campaign',
        status: 'ACTIVE',
        spend,
        impressions: 1000,
        clicks,
        conversions: null,
        instagramFollows,
        instagramProfileVisits: null,
        revenue: null,
      },
    ],
    metricRows: [],
  } as any;
}

function buildAudienceSubcampaignDailyRun(date: string, subcampaignId = 'adset-1', spend = 30, clicks = 60) {
  return {
    ...buildAudienceDailyRun(date, 0, spend, clicks),
    campaignRows: [],
    metricRows: [{
      platform: 'GOOGLE',
      accountId: '1234567890',
      accountName: 'Search',
      entityLevel: 'SUBCAMPAIGN',
      entityId: subcampaignId,
      entityName: 'Ad set 1',
      entityType: 'AD_SET',
      campaignId: 'campaign-1',
      campaignName: 'Search Campaign',
      status: 'ACTIVE',
      spend,
      impressions: 1000,
      clicks,
      conversions: null,
      instagramFollows: 0,
      instagramProfileVisits: null,
      revenue: null,
    }],
  } as any;
}

function buildAudienceComparisonService(series: any[] = []) {
  return {
    getComparison: jest.fn().mockResolvedValue({
      dateFrom: '2026-03-29',
      dateTo: '2026-04-12',
      audienceMetric: 'growth',
      currency: 'EUR',
      series,
      sources: {
        spend: [],
        audience: [],
        selectedAudience: [],
        payments: [],
      },
    }),
  };
}

describe('ChangeMarkerEvaluationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.changeMarker.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      {
        id: 'ad-account-google-1',
        externalAccountId: '1234567890',
        platformConnection: {
          platform: 'GOOGLE',
          status: 'CONNECTED',
        },
      },
    ] as any);
    mockedPrisma.platformConnection.findMany.mockResolvedValue([
      {
        platform: 'GOOGLE',
        status: 'CONNECTED',
      },
    ] as any);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns a cautious improved evaluation when after-window performance is clearly better', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5),
      buildDailyRun('2026-04-03', 5),
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
      buildDailyRun('2026-04-07', 7),
      buildDailyRun('2026-04-08', 7),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-1',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'other',
    }]);

    expect(mockedPrisma.reportRun.findMany).toHaveBeenCalled();
    expect(evaluations.get('marker-1')).toEqual(expect.objectContaining({
      markerId: 'marker-1',
      status: 'improved',
      action: 'Keep this running and confirm it again on the next full reporting day before scaling harder.',
      baselineSummary: null,
      readinessSummary: null,
      windowDays: 3,
      beforeDays: 3,
      afterDays: 3,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: expect.any(Number),
      beforeMetrics: expect.objectContaining({ conversions: 5, revenue: 100, roas: 2 }),
      afterMetrics: expect.objectContaining({ conversions: 7, revenue: 140, roas: 2.8 }),
    }));
    expect(evaluations.get('marker-1')?.summary).toBe('This change likely helped: spend/day held at 50 while conversions/day rose from 5 to 7 (+40%).');
  });

  it('returns too_early when fewer than three full days have passed since the marker', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-1',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
    }], { asOfDate: new Date('2026-04-06T00:00:00.000Z') });

    expect(evaluations.get('marker-1')).toEqual(expect.objectContaining({
      markerId: 'marker-1',
      status: 'too_early',
      action: 'Wait for more post-change reporting days before calling this one.',
      baselineSummary: null,
      readinessSummary: 'Too early to judge. Needs ~2 more full reporting days.',
      beforeMetrics: null,
      afterMetrics: null,
      windowDays: null,
      beforeDays: null,
      afterDays: null,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: 0.24,
    }));
    expect(evaluations.get('marker-1')?.summary).toBe('Too early to judge. Needs ~2 more full reporting days.');
  });

  it('keeps two-day-old creative changes too early because evaluation windows still need three reporting days', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5),
      buildDailyRun('2026-04-03', 5),
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
      buildDailyRun('2026-04-07', 7),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-creative-two-days',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'updated_creative',
    }], { asOfDate: new Date('2026-04-07T00:00:00.000Z') });

    expect(evaluations.get('marker-creative-two-days')).toEqual(expect.objectContaining({
      markerId: 'marker-creative-two-days',
      status: 'too_early',
      readinessSummary: 'Too early to judge. Needs ~1 more full reporting day.',
      readiness: expect.objectContaining({
        explanation: 'Needs 1 more full reporting day before this change can be judged.',
      }),
      beforeMetrics: null,
      afterMetrics: null,
      confidence: 0.24,
    }));
  });

  it('does not count the current calendar day as a complete reporting day by default', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-08T12:00:00.000Z'));
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5),
      buildDailyRun('2026-04-03', 5),
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
      buildDailyRun('2026-04-07', 7),
      buildDailyRun('2026-04-08', 7),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-current-day',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'other',
    }]);

    expect(evaluations.get('marker-current-day')).toEqual(expect.objectContaining({
      markerId: 'marker-current-day',
      status: 'too_early',
      readinessSummary: 'Too early to judge. Needs ~1 more full reporting day.',
      beforeMetrics: null,
      afterMetrics: null,
    }));
  });

  it('returns insufficient_data when enough time has passed but the before/after windows are incomplete', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
      buildDailyRun('2026-04-07', 7),
      buildDailyRun('2026-04-08', 7),
      buildDailyRun('2026-04-09', 7),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-1',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
    }]);

    expect(evaluations.get('marker-1')).toEqual(expect.objectContaining({
      markerId: 'marker-1',
      status: 'insufficient_data',
      action: 'Wait for cleaner reporting coverage on both sides of the change before calling it.',
      baselineSummary: null,
      readinessSummary: 'Consistent reporting only covers 1/3 days before and 3/3 after the change; this read needs at least 3 reporting days on each side.',
      beforeMetrics: null,
      afterMetrics: null,
      windowDays: null,
      beforeDays: null,
      afterDays: null,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: 0.28,
    }));
  });

  it('evaluates global markers against all available rows', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...buildDailyRun('2026-04-02', 5),
        campaignRows: [
          ...buildDailyRun('2026-04-02', 5).campaignRows,
          {
            platform: 'META',
            accountId: 'meta-1',
            accountName: 'Growth',
            campaignId: 'campaign-2',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 40,
            impressions: 800,
            clicks: 80,
            conversions: 4,
            revenue: 80,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-03', 5),
        campaignRows: [
          ...buildDailyRun('2026-04-03', 5).campaignRows,
          {
            platform: 'META',
            accountId: 'meta-1',
            accountName: 'Growth',
            campaignId: 'campaign-2',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 40,
            impressions: 800,
            clicks: 80,
            conversions: 4,
            revenue: 80,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-04', 5),
        campaignRows: [
          ...buildDailyRun('2026-04-04', 5).campaignRows,
          {
            platform: 'META',
            accountId: 'meta-1',
            accountName: 'Growth',
            campaignId: 'campaign-2',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 40,
            impressions: 800,
            clicks: 80,
            conversions: 4,
            revenue: 80,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-06', 7),
        campaignRows: [
          ...buildDailyRun('2026-04-06', 7).campaignRows,
          {
            platform: 'META',
            accountId: 'meta-1',
            accountName: 'Growth',
            campaignId: 'campaign-2',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 50,
            impressions: 900,
            clicks: 90,
            conversions: 5,
            revenue: 100,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-07', 7),
        campaignRows: [
          ...buildDailyRun('2026-04-07', 7).campaignRows,
          {
            platform: 'META',
            accountId: 'meta-1',
            accountName: 'Growth',
            campaignId: 'campaign-2',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 50,
            impressions: 900,
            clicks: 90,
            conversions: 5,
            revenue: 100,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-08', 7),
        campaignRows: [
          ...buildDailyRun('2026-04-08', 7).campaignRows,
          {
            platform: 'META',
            accountId: 'meta-1',
            accountName: 'Growth',
            campaignId: 'campaign-2',
            campaignName: 'Retargeting',
            status: 'ACTIVE',
            spend: 50,
            impressions: 900,
            clicks: 90,
            conversions: 5,
            revenue: 100,
          },
        ],
      },
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-global',
      accountId: '__global__',
      platform: null,
      campaignId: null,
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'other',
    }]);

    expect(evaluations.get('marker-global')).toEqual(expect.objectContaining({
      markerId: 'marker-global',
      status: 'improved',
      windowDays: 3,
      beforeDays: 3,
      afterDays: 3,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: expect.any(Number),
      beforeMetrics: expect.objectContaining({ conversions: 9, revenue: 180 }),
      afterMetrics: expect.objectContaining({ conversions: 12, revenue: 240 }),
    }));
  });

  it('includes connected-platform coverage so no-activity providers are visible in change details', async () => {
    mockedPrisma.platformConnection.findMany.mockResolvedValue([
      {
        platform: 'GOOGLE',
        status: 'CONNECTED',
      },
      {
        platform: 'META',
        status: 'CONNECTED',
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5),
      buildDailyRun('2026-04-03', 5),
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
      buildDailyRun('2026-04-07', 7),
      buildDailyRun('2026-04-08', 7),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-1',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
    }]);

    expect(evaluations.get('marker-1')?.platformCoverage).toEqual([
      {
        platform: 'google',
        activityDaysAfterChange: 3,
        isMarkerScope: true,
        latestActivityDate: '2026-04-08',
      },
      {
        platform: 'meta',
        activityDaysAfterChange: 0,
        isMarkerScope: false,
        latestActivityDate: null,
      },
    ]);
  });

  it('keeps sparse-reporting checks scoped to the marker account instead of unrelated fresher accounts', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5),
      buildDailyRun('2026-04-03', 5),
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
      {
        ...buildDailyRun('2026-04-09', 9),
        campaignRows: [
          {
            platform: 'GOOGLE',
            accountId: 'other-account',
            accountName: 'Other Account',
            campaignId: 'campaign-2',
            campaignName: 'Other Campaign',
            status: 'ACTIVE',
            spend: 50,
            impressions: 1000,
            clicks: 100,
            conversions: 9,
            revenue: 180,
          },
        ],
      },
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-1',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
    }]);

    expect(evaluations.get('marker-1')).toEqual(expect.objectContaining({
      markerId: 'marker-1',
      status: 'insufficient_data',
      readinessSummary: 'Consistent reporting only covers 3/3 days before and 1/3 after the change; this read needs at least 3 reporting days on each side.',
      beforeMetrics: null,
      afterMetrics: null,
      windowDays: null,
      beforeDays: null,
      afterDays: null,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: 0.28,
    }));
  });

  it('prioritizes creative-relevant metrics when evaluating creative changes', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5, 100, 50, 100),
      buildDailyRun('2026-04-03', 5, 100, 50, 100),
      buildDailyRun('2026-04-04', 5, 100, 50, 100),
      buildDailyRun('2026-04-06', 4, 100, 45, 150),
      buildDailyRun('2026-04-07', 4, 100, 45, 150),
      buildDailyRun('2026-04-08', 4, 100, 45, 150),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-creative',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'updated_creative',
    }]);

    expect(evaluations.get('marker-creative')).toEqual(expect.objectContaining({
      markerId: 'marker-creative',
      status: 'improved',
      windowDays: 3,
      beforeDays: 3,
      afterDays: 3,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: expect.any(Number),
      beforeMetrics: expect.objectContaining({ ctr: 10, cpc: 0.5, conversions: 5 }),
      afterMetrics: expect.objectContaining({ ctr: 15, cpc: 0.3, conversions: 4 }),
    }));
    expect(evaluations.get('marker-creative')?.summary).toBe('This creative change likely helped: CTR rose from 10% to 15% (+50%) and CPC fell from 0.5 to 0.3 (-40%).');
  });

  it('uses audience-growth metrics first when the account is configured for audience building', async () => {
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildAudienceDailyRun('2026-04-02', 2),
      buildAudienceDailyRun('2026-04-03', 2),
      buildAudienceDailyRun('2026-04-04', 2),
      buildAudienceDailyRun('2026-04-06', 5),
      buildAudienceDailyRun('2026-04-07', 5),
      buildAudienceDailyRun('2026-04-08', 5),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any, buildAudienceComparisonService() as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-audience',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'updated_creative',
    }]);

    expect(evaluations.get('marker-audience')).toEqual(expect.objectContaining({
      markerId: 'marker-audience',
      status: 'improved',
      beforeMetrics: expect.objectContaining({ instagramFollows: 2, costPerInstagramFollow: 15, revenue: null }),
      afterMetrics: expect.objectContaining({ instagramFollows: 5, costPerInstagramFollow: 6, revenue: null }),
    }));
    expect(evaluations.get('marker-audience')?.summary).toBe('Audience growth improved after this creative change, but revenue impact is still unclear.');
  });

  it('uses observed losses and leakage but suppresses workspace payback for a campaign marker', async () => {
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildAudienceDailyRun('2026-04-02', 0),
      buildAudienceDailyRun('2026-04-03', 0),
      buildAudienceDailyRun('2026-04-04', 0),
      buildAudienceDailyRun('2026-04-06', 0),
      buildAudienceDailyRun('2026-04-07', 0),
      buildAudienceDailyRun('2026-04-08', 0),
    ] as any);
    const audienceComparisonService = buildAudienceComparisonService([
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        data: [
          { date: '2026-04-02', value: 2, newAudience: 2, audienceLoss: 3, audienceGrowth: -1, audienceSize: 100, movementStatus: 'exact' },
          { date: '2026-04-03', value: 2, newAudience: 2, audienceLoss: 3, audienceGrowth: -1, audienceSize: 99, movementStatus: 'exact' },
          { date: '2026-04-04', value: 2, newAudience: 2, audienceLoss: 3, audienceGrowth: -1, audienceSize: 98, movementStatus: 'exact' },
          { date: '2026-04-06', value: 6, newAudience: 6, audienceLoss: 1, audienceGrowth: 5, audienceSize: 103, movementStatus: 'exact' },
          { date: '2026-04-07', value: 6, newAudience: 6, audienceLoss: 1, audienceGrowth: 5, audienceSize: 108, movementStatus: 'exact' },
          { date: '2026-04-08', value: 6, newAudience: 6, audienceLoss: 1, audienceGrowth: 5, audienceSize: 113, movementStatus: 'exact' },
        ],
      },
      {
        key: 'payments_total',
        label: 'Payments received',
        type: 'payments',
        data: [
          { date: '2026-04-02', value: 20 },
          { date: '2026-04-03', value: 20 },
          { date: '2026-04-04', value: 20 },
          { date: '2026-04-06', value: 60 },
          { date: '2026-04-07', value: 60 },
          { date: '2026-04-08', value: 60 },
        ],
      },
    ]);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any, audienceComparisonService as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-real-audience',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'updated_creative',
    }]);

    expect(audienceComparisonService.getComparison).toHaveBeenCalledWith(testScope, expect.objectContaining({
      dateFrom: '2026-03-29',
      dateTo: '2026-04-12',
      spendProviders: ['google_ads'],
      adAccountIds: ['ad-account-google-1'],
      campaignIds: ['campaign-1'],
      audienceScopeMode: 'auto',
      audienceMetric: 'growth',
      groupBy: 'day',
      aggregateSpend: true,
      aggregateAudience: true,
    }));
    expect(evaluations.get('marker-real-audience')).toEqual(expect.objectContaining({
      markerId: 'marker-real-audience',
      status: 'improved',
      beforeMetrics: expect.objectContaining({
        newAudience: 2,
        costPerNewAudience: null,
        audienceLoss: 3,
        audienceLeakRate: 150,
        audiencePaybackRatio: null,
      }),
      afterMetrics: expect.objectContaining({
        newAudience: 6,
        costPerNewAudience: null,
        audienceLoss: 1,
        audienceLeakRate: expect.closeTo(100 / 6),
        audiencePaybackRatio: null,
      }),
    }));
    expect(evaluations.get('marker-real-audience')?.summary).toBe('Audience growth improved after this creative change, but revenue impact is still unclear.');
  });

  it('skips scoped audience enrichment when the marker account cannot be resolved to a selected spend source', async () => {
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    } as any);
    mockedPrisma.adAccount.findMany.mockResolvedValue([] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildAudienceDailyRun('2026-04-02', 0),
      buildAudienceDailyRun('2026-04-03', 0),
      buildAudienceDailyRun('2026-04-04', 0),
      buildAudienceDailyRun('2026-04-06', 0),
      buildAudienceDailyRun('2026-04-07', 0),
      buildAudienceDailyRun('2026-04-08', 0),
    ] as any);
    const audienceComparisonService = buildAudienceComparisonService([
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        data: [
          { date: '2026-04-02', value: 2, newAudience: 2, audienceLoss: 3 },
          { date: '2026-04-03', value: 2, newAudience: 2, audienceLoss: 3 },
          { date: '2026-04-04', value: 2, newAudience: 2, audienceLoss: 3 },
          { date: '2026-04-06', value: 6, newAudience: 6, audienceLoss: 1 },
          { date: '2026-04-07', value: 6, newAudience: 6, audienceLoss: 1 },
          { date: '2026-04-08', value: 6, newAudience: 6, audienceLoss: 1 },
        ],
      },
    ]);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any, audienceComparisonService as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-unresolved-account',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'updated_creative',
    }]);

    expect(audienceComparisonService.getComparison).not.toHaveBeenCalled();
    expect(evaluations.get('marker-unresolved-account')).toEqual(expect.objectContaining({
      beforeMetrics: expect.objectContaining({ newAudience: null, audienceLoss: null, audiencePaybackRatio: null }),
      afterMetrics: expect.objectContaining({ newAudience: null, audienceLoss: null, audiencePaybackRatio: null }),
    }));
  });

  it('skips audience enrichment for subcampaign markers because audience sources are not ad-set scoped', async () => {
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({
      funnelType: 'audienceGrowth',
      primaryKpi: 'costPerFollower',
    } as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildAudienceSubcampaignDailyRun('2026-04-02'),
      buildAudienceSubcampaignDailyRun('2026-04-03'),
      buildAudienceSubcampaignDailyRun('2026-04-04'),
      buildAudienceSubcampaignDailyRun('2026-04-06'),
      buildAudienceSubcampaignDailyRun('2026-04-07'),
      buildAudienceSubcampaignDailyRun('2026-04-08'),
    ] as any);
    const audienceComparisonService = buildAudienceComparisonService([
      {
        key: 'audience_total',
        label: 'New audience',
        type: 'audience_growth',
        data: [
          { date: '2026-04-02', value: 2, newAudience: 2, audienceLoss: 3 },
          { date: '2026-04-03', value: 2, newAudience: 2, audienceLoss: 3 },
          { date: '2026-04-04', value: 2, newAudience: 2, audienceLoss: 3 },
          { date: '2026-04-06', value: 6, newAudience: 6, audienceLoss: 1 },
          { date: '2026-04-07', value: 6, newAudience: 6, audienceLoss: 1 },
          { date: '2026-04-08', value: 6, newAudience: 6, audienceLoss: 1 },
        ],
      },
    ]);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any, audienceComparisonService as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-subcampaign',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: 'adset-1',
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'updated_creative',
    }]);

    expect(audienceComparisonService.getComparison).not.toHaveBeenCalled();
    expect(evaluations.get('marker-subcampaign')).toEqual(expect.objectContaining({
      beforeMetrics: expect.objectContaining({ newAudience: null, audienceLoss: null, audiencePaybackRatio: null }),
      afterMetrics: expect.objectContaining({ newAudience: null, audienceLoss: null, audiencePaybackRatio: null }),
    }));
  });

  it('considers spend movement for increased budget changes when other metrics stay flat', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5, 100, 50, 100),
      buildDailyRun('2026-04-03', 5, 100, 50, 100),
      buildDailyRun('2026-04-04', 5, 100, 50, 100),
      buildDailyRun('2026-04-06', 5.49, 120, 60, 120),
      buildDailyRun('2026-04-07', 5.49, 120, 60, 120),
      buildDailyRun('2026-04-08', 5.49, 120, 60, 120),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-budget',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'increased_budget',
    }]);

    expect(evaluations.get('marker-budget')).toEqual(expect.objectContaining({
      markerId: 'marker-budget',
      status: 'improved',
      windowDays: 3,
      beforeDays: 3,
      afterDays: 3,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      beforeMetrics: expect.objectContaining({ spend: 50 }),
      afterMetrics: expect.objectContaining({ spend: 60 }),
      summary: 'This budget change likely helped: spend/day rose from 50 to 60 (+20%) while conversions/day stayed near 5.49 (5 before).',
      confidence: expect.any(Number),
    }));
  });

  it('marks mixed impact when meaningful metrics move in opposite directions', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5, 100, 50, 100),
      buildDailyRun('2026-04-03', 5, 100, 50, 100),
      buildDailyRun('2026-04-04', 5, 100, 50, 100),
      buildDailyRun('2026-04-06', 6, 90, 60, 100),
      buildDailyRun('2026-04-07', 6, 90, 60, 100),
      buildDailyRun('2026-04-08', 6, 90, 60, 100),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-mixed',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'changed_offer',
    }]);

    expect(evaluations.get('marker-mixed')).toEqual(expect.objectContaining({
      markerId: 'marker-mixed',
      status: 'inconclusive',
      beforeDays: 3,
      afterDays: 3,
      usesPartialData: false,
      confidence: expect.any(Number),
    }));
    expect(evaluations.get('marker-mixed')?.summary).toBe('Conversion rate rose from 5% to 6% (+20%), but ROAS fell from 2 to 1.5 (-25%), so this offer change is inconclusive.');
  });

  it('reduces confidence and adds a note when another scoped change overlaps the read', async () => {
    mockedPrisma.changeMarker.findMany.mockResolvedValue([
      {
        id: 'marker-1',
        accountId: '1234567890',
        platform: 'GOOGLE',
        campaignId: 'campaign-1',
        subcampaignId: null,
        date: new Date('2026-04-05T00:00:00.000Z'),
      },
      {
        id: 'marker-2',
        accountId: '1234567890',
        platform: 'GOOGLE',
        campaignId: 'campaign-1',
        subcampaignId: null,
        date: new Date('2026-04-07T00:00:00.000Z'),
      },
    ] as any);
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 5),
      buildDailyRun('2026-04-03', 5),
      buildDailyRun('2026-04-04', 5),
      buildDailyRun('2026-04-06', 7),
      buildDailyRun('2026-04-07', 7),
      buildDailyRun('2026-04-08', 7),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-1',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'changed_landing_page',
    }]);

    expect(evaluations.get('marker-1')).toEqual(expect.objectContaining({
      markerId: 'marker-1',
      status: 'improved',
      confidence: expect.any(Number),
    }));
    expect(evaluations.get('marker-1')?.confidence).toBeLessThan(0.8);
    expect(evaluations.get('marker-1')?.summary).toContain('Another logged change overlaps this read');
  });

  it('uses a partial seven-day window when one reporting day is missing but enough history exists', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-01', 4),
      buildDailyRun('2026-04-02', 4),
      buildDailyRun('2026-04-03', 4),
      buildDailyRun('2026-04-04', 4),
      buildDailyRun('2026-04-05', 4),
      buildDailyRun('2026-04-07', 4),
      buildDailyRun('2026-04-08', 4),
      buildDailyRun('2026-04-10', 6),
      buildDailyRun('2026-04-11', 6),
      buildDailyRun('2026-04-12', 6),
      buildDailyRun('2026-04-13', 6),
      buildDailyRun('2026-04-14', 6),
      buildDailyRun('2026-04-16', 6),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-partial-window',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-09T00:00:00.000Z'),
      type: 'other',
    }]);

    expect(evaluations.get('marker-partial-window')).toEqual(expect.objectContaining({
      markerId: 'marker-partial-window',
      status: 'improved',
      windowDays: 7,
      beforeDays: 6,
      afterDays: 6,
      usesPartialData: true,
      confidence: expect.any(Number),
      beforeMetrics: expect.objectContaining({ conversions: 4 }),
      afterMetrics: expect.objectContaining({ conversions: 6 }),
    }));
  });

  it('flags low-volume windows with a concrete readiness explanation and wait action', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 0, 0, 4, 4),
      buildDailyRun('2026-04-03', 0, 0, 4, 4),
      buildDailyRun('2026-04-04', 0, 0, 4, 4),
      buildDailyRun('2026-04-06', 0, 0, 4, 4),
      buildDailyRun('2026-04-07', 0, 0, 4, 4),
      buildDailyRun('2026-04-08', 0, 0, 4, 4),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-low-volume',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'other',
    }]);

    expect(evaluations.get('marker-low-volume')).toEqual(expect.objectContaining({
      markerId: 'marker-low-volume',
      status: 'insufficient_data',
      action: 'Wait for more clicks, spend, or conversions before judging this change.',
      readinessSummary: 'Only 24 clicks, 0 conversions, and 24 spend landed across the comparison window, so the result is still too thin to trust.',
      beforeMetrics: expect.objectContaining({ spend: 4, clicks: 4, conversions: 0 }),
      afterMetrics: expect.objectContaining({ spend: 4, clicks: 4, conversions: 0 }),
      windowDays: 3,
    }));
  });

  it('keeps averaged CPC and CTR based on raw partial-window averages', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      buildDailyRun('2026-04-02', 0, 0, 4, 1),
      buildDailyRun('2026-04-03', 0, 0, 4, 1),
      buildDailyRun('2026-04-04', 0, 0, 4, 2),
      buildDailyRun('2026-04-06', 0, 0, 4, 2),
      buildDailyRun('2026-04-07', 0, 0, 4, 2),
      buildDailyRun('2026-04-08', 0, 0, 4, 3),
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-averaged-rates',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'other',
    }]);

    expect(evaluations.get('marker-averaged-rates')).toEqual(expect.objectContaining({
      beforeMetrics: expect.objectContaining({
        clicks: expect.closeTo(4 / 3),
        ctr: expect.closeTo(0.4 / 3),
        cpc: 3,
      }),
      afterMetrics: expect.objectContaining({
        clicks: expect.closeTo(7 / 3),
        ctr: expect.closeTo(0.7 / 3),
        cpc: expect.closeTo(12 / 7),
      }),
    }));
  });

  it('adds baseline context when the rest of the account moved the same way', async () => {
    mockedPrisma.reportRun.findMany.mockResolvedValue([
      {
        ...buildDailyRun('2026-04-02', 5),
        campaignRows: [
          ...buildDailyRun('2026-04-02', 5).campaignRows,
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            accountName: 'Search',
            campaignId: 'campaign-2',
            campaignName: 'Brand',
            status: 'ACTIVE',
            spend: 40,
            impressions: 1200,
            clicks: 120,
            conversions: 10,
            revenue: 200,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-03', 5),
        campaignRows: [
          ...buildDailyRun('2026-04-03', 5).campaignRows,
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            accountName: 'Search',
            campaignId: 'campaign-2',
            campaignName: 'Brand',
            status: 'ACTIVE',
            spend: 40,
            impressions: 1200,
            clicks: 120,
            conversions: 10,
            revenue: 200,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-04', 5),
        campaignRows: [
          ...buildDailyRun('2026-04-04', 5).campaignRows,
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            accountName: 'Search',
            campaignId: 'campaign-2',
            campaignName: 'Brand',
            status: 'ACTIVE',
            spend: 40,
            impressions: 1200,
            clicks: 120,
            conversions: 10,
            revenue: 200,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-06', 8, 160),
        campaignRows: [
          ...buildDailyRun('2026-04-06', 8, 160).campaignRows,
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            accountName: 'Search',
            campaignId: 'campaign-2',
            campaignName: 'Brand',
            status: 'ACTIVE',
            spend: 40,
            impressions: 1200,
            clicks: 120,
            conversions: 14,
            revenue: 280,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-07', 8, 160),
        campaignRows: [
          ...buildDailyRun('2026-04-07', 8, 160).campaignRows,
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            accountName: 'Search',
            campaignId: 'campaign-2',
            campaignName: 'Brand',
            status: 'ACTIVE',
            spend: 40,
            impressions: 1200,
            clicks: 120,
            conversions: 14,
            revenue: 280,
          },
        ],
      },
      {
        ...buildDailyRun('2026-04-08', 8, 160),
        campaignRows: [
          ...buildDailyRun('2026-04-08', 8, 160).campaignRows,
          {
            platform: 'GOOGLE',
            accountId: '1234567890',
            accountName: 'Search',
            campaignId: 'campaign-2',
            campaignName: 'Brand',
            status: 'ACTIVE',
            spend: 40,
            impressions: 1200,
            clicks: 120,
            conversions: 14,
            revenue: 280,
          },
        ],
      },
    ] as any);

    const service = new ChangeMarkerEvaluationService(mockedPrisma as any);
    const evaluations = await service.evaluateMarkers(testScope, [{
      id: 'marker-baseline',
      accountId: '1234567890',
      platform: 'google',
      campaignId: 'campaign-1',
      subcampaignId: null,
      date: new Date('2026-04-05T00:00:00.000Z'),
      type: 'other',
    }]);

    expect(evaluations.get('marker-baseline')).toEqual(expect.objectContaining({
      markerId: 'marker-baseline',
      status: 'improved',
      baselineSummary: 'The rest of this account also saw conversions/day rise 40%, so some of this may be broader scope movement.',
    }));
  });
});
