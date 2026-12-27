const mockPrisma = {
  $executeRaw: jest.fn(),
  $queryRaw: jest.fn(),
  $transaction: jest.fn((operations: Array<Promise<unknown>>) => Promise.all(operations)),
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

import {
  organicSocialReadOnlyScopes,
  type OrganicSocialMetricRow,
} from '../../../modules/adPulse/organicSocial/organicSocialTypes';
import {
  buildOrganicSocialMetricTotals,
  normalizeOrganicSocialMetricInput,
  OrganicSocialMetricsService,
} from '../../../modules/adPulse/organicSocial/metricsService';

const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function getPrismaSqlText(query: unknown) {
  const sqlQuery = query as { strings?: string[]; sql?: string; text?: string };
  if (Array.isArray(sqlQuery.strings)) {
    return sqlQuery.strings.join(' ');
  }

  return [sqlQuery.sql, sqlQuery.text].filter(Boolean).join(' ');
}

describe('organic social read-only scopes', () => {
  it('declares only read-only scopes for organic providers', () => {
    expect(organicSocialReadOnlyScopes).toEqual({
      x: ['tweet.read', 'users.read', 'offline.access'],
      threads: ['threads_basic', 'threads_manage_insights', 'threads_read_replies'],
      facebook_page: ['pages_show_list', 'pages_read_engagement', 'read_insights', 'pages_read_user_content'],
      instagram: ['instagram_basic', 'instagram_manage_insights'],
      reddit: ['identity', 'history'],
    });

    const allScopes = Object.values(organicSocialReadOnlyScopes).flat();
    expect(allScopes).not.toEqual(expect.arrayContaining([
      'ads_management',
      'pages_manage_posts',
      'pages_manage_engagement',
      'instagram_content_publish',
      'instagram_manage_comments',
      'threads_content_publish',
      'threads_manage_replies',
      'tweet.write',
      'submit',
    ]));
  });
});

describe('OrganicSocialMetricsService helpers', () => {
  it('normalizes metric inputs without allowing negative counters', () => {
    expect(normalizeOrganicSocialMetricInput({
      date: '2026-04-01',
      provider: 'instagram',
      externalAccountId: ' ig-1 ',
      sourceName: ' Main IG ',
      timezone: ' Europe/Kyiv ',
      postsPublished: '-2',
      repliesSent: '4.4',
      repliesReceived: 'not-a-number',
      followerCount: '100.7',
      followerDelta: '-3.2',
      impressions: null,
      views: 12.6,
      rawMetrics: { metric: 'value' },
      rawPayload: ['ignored'] as unknown as Record<string, unknown>,
    })).toEqual({
      date: '2026-04-01',
      provider: 'instagram',
      providerLabel: 'Instagram',
      externalAccountId: 'ig-1',
      sourceName: 'Main IG',
      sourceUsername: null,
      timezone: 'Europe/Kyiv',
      postsPublished: 0,
      repliesSent: 4,
      repliesReceived: null,
      followerCount: 101,
      followerDelta: -3,
      impressions: null,
      views: 13,
      profileViews: null,
      reach: null,
      engagements: null,
      rawMetrics: { metric: 'value' },
      rawPayload: null,
    });
  });

  it('rejects invalid providers, dates, and source ids', () => {
    expect(() => normalizeOrganicSocialMetricInput({
      date: '2026-04-01',
      provider: 'snapchat' as any,
      externalAccountId: 'account-1',
    })).toThrow('Unsupported organic social provider');

    expect(() => normalizeOrganicSocialMetricInput({
      date: '2026-02-31',
      provider: 'x',
      externalAccountId: 'account-1',
    })).toThrow('Organic social metric date must be a valid YYYY-MM-DD date');

    expect(() => normalizeOrganicSocialMetricInput({
      date: '2026-04-01',
      provider: 'reddit',
      externalAccountId: ' ',
    })).toThrow('Organic social metric externalAccountId is required');
  });

  it('sums activity and uses latest follower counts per source', () => {
    const rows: OrganicSocialMetricRow[] = [
      {
        date: '2026-04-01',
        provider: 'threads',
        providerLabel: 'Threads',
        externalAccountId: 'threads-1',
        sourceName: 'Threads',
        sourceUsername: null,
        timezone: null,
        postsPublished: 2,
        repliesSent: 1,
        repliesReceived: 3,
        followerCount: 50,
        followerDelta: 4,
        impressions: 100,
        views: null,
        profileViews: null,
        reach: null,
        engagements: 7,
        rawMetrics: null,
        rawPayload: null,
      },
      {
        date: '2026-04-02',
        provider: 'threads',
        providerLabel: 'Threads',
        externalAccountId: 'threads-1',
        sourceName: 'Threads',
        sourceUsername: null,
        timezone: null,
        postsPublished: null,
        repliesSent: 2,
        repliesReceived: null,
        followerCount: 55,
        followerDelta: 5,
        impressions: 200,
        views: 80,
        profileViews: 8,
        reach: 70,
        engagements: 9,
        rawMetrics: null,
        rawPayload: null,
      },
      {
        date: '2026-04-02',
        provider: 'reddit',
        providerLabel: 'Reddit',
        externalAccountId: 'reddit-1',
        sourceName: 'Subreddit',
        sourceUsername: null,
        timezone: null,
        postsPublished: 1,
        repliesSent: null,
        repliesReceived: 2,
        followerCount: 10,
        followerDelta: -1,
        impressions: null,
        views: null,
        profileViews: null,
        reach: null,
        engagements: null,
        rawMetrics: null,
        rawPayload: null,
      },
    ];

    expect(buildOrganicSocialMetricTotals(rows)).toEqual({
      postsPublished: 3,
      repliesSent: 3,
      repliesReceived: 5,
      followerDelta: 8,
      followerCountEndOfPeriod: 65,
      impressions: 300,
      views: 80,
      profileViews: 8,
      reach: 70,
      engagements: 16,
    });
  });
});

describe('OrganicSocialMetricsService persistence', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.$executeRaw.mockResolvedValue(1);
    mockPrisma.$queryRaw.mockResolvedValue([]);
  });

  it('skips rows with no numeric metrics and upserts valid rows', async () => {
    const result = await new OrganicSocialMetricsService().upsertDailyMetrics({ userId: 'user-1', workspaceId: 'workspace-1' }, [
      {
        date: '2026-04-01',
        provider: 'x',
        externalAccountId: 'x-1',
        rawPayload: { only: 'raw' },
      },
      {
        date: '2026-04-01',
        provider: 'x',
        externalAccountId: 'x-1',
        postsPublished: 1,
        views: 100,
      },
    ]);

    expect(result).toEqual({ upserted: 1 });
    expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(mockPrisma.$transaction).toHaveBeenCalledWith([expect.any(Promise)]);
    const upsertSql = Array.from(mockPrisma.$executeRaw.mock.calls[0][0]).join(' ');
    expect(upsertSql).toContain('"impressions" = COALESCE(EXCLUDED."impressions", "OrganicSocialDailyMetric"."impressions")');
    expect(upsertSql).toContain('"followerCount" = COALESCE(EXCLUDED."followerCount", "OrganicSocialDailyMetric"."followerCount")');
  });

  it('does not open a transaction when every row is empty', async () => {
    await expect(new OrganicSocialMetricsService().upsertDailyMetrics({ userId: 'user-1', workspaceId: 'workspace-1' }, [{
      date: '2026-04-01',
      provider: 'reddit',
      externalAccountId: 'reddit-1',
    }])).resolves.toEqual({ upserted: 0 });

    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('derives follower deltas from the latest prior stored follower snapshot', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{
      date: new Date('2026-04-01T00:00:00.000Z'),
      followerCount: 95,
    }]);

    await expect(new OrganicSocialMetricsService().upsertDailyMetrics({ userId: 'user-1', workspaceId: 'workspace-1' }, [{
      date: '2026-04-02',
      provider: 'threads',
      externalAccountId: 'threads-1',
      followerCount: 101,
    }])).resolves.toEqual({ upserted: 1 });

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockPrisma.$executeRaw.mock.calls[0]).toEqual(expect.arrayContaining([6]));
  });

  it('returns normalized report rows and totals from stored metrics', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        date: new Date('2026-04-01T00:00:00.000Z'),
        provider: 'instagram',
        externalAccountId: 'ig-1',
        sourceName: 'Main IG',
        sourceUsername: '@main_ig',
        timezone: 'UTC',
        postsPublished: 1,
        repliesSent: 2,
        repliesReceived: 3,
        followerCount: 100,
        followerDelta: 5,
        impressions: 1000,
        views: 500,
        profileViews: 20,
        reach: 400,
        engagements: 30,
        rawMetrics: { source: 'insights' },
        rawPayload: { id: 'payload-1' },
      },
      {
        date: new Date('2026-04-01T00:00:00.000Z'),
        provider: 'unknown',
        externalAccountId: 'bad-1',
        sourceName: null,
        sourceUsername: null,
        timezone: null,
        postsPublished: 99,
        repliesSent: null,
        repliesReceived: null,
        followerCount: null,
        followerDelta: null,
        impressions: null,
        views: null,
        profileViews: null,
        reach: null,
        engagements: null,
        rawMetrics: null,
        rawPayload: null,
      },
    ]).mockResolvedValueOnce([]);

    await expect(new OrganicSocialMetricsService().getReport(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      providers: ['instagram'],
      sourceIds: ['ig-1'],
    })).resolves.toEqual({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      providers: ['instagram'],
      rows: [{
        date: '2026-04-01',
        provider: 'instagram',
        providerLabel: 'Instagram',
        externalAccountId: 'ig-1',
        sourceName: 'Main IG',
        sourceUsername: 'main_ig',
        timezone: 'UTC',
        postsPublished: 1,
        repliesSent: 2,
        repliesReceived: 3,
        followerCount: 100,
        followerDelta: 5,
        impressions: 1000,
        views: 500,
        profileViews: 20,
        reach: 400,
        engagements: 30,
        rawMetrics: { source: 'insights' },
        rawPayload: { id: 'payload-1' },
      }],
      totals: {
        postsPublished: 1,
        repliesSent: 2,
        repliesReceived: 3,
        followerDelta: 5,
        followerCountEndOfPeriod: 100,
        impressions: 1000,
        views: 500,
        profileViews: 20,
        reach: 400,
        engagements: 30,
      },
    });

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('derives report follower change from stored follower snapshots when row deltas are missing', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        date: new Date('2026-04-02T00:00:00.000Z'),
        provider: 'x',
        externalAccountId: 'x-1',
        sourceName: '@brandx',
        sourceUsername: null,
        timezone: null,
        postsPublished: 2,
        repliesSent: 1,
        repliesReceived: 0,
        followerCount: 120,
        followerDelta: null,
        impressions: 1000,
        views: 1000,
        profileViews: null,
        reach: null,
        engagements: 10,
        rawMetrics: null,
        rawPayload: null,
      },
    ]).mockResolvedValueOnce([
      {
        provider: 'x',
        externalAccountId: 'x-1',
        sourceName: '@brandx',
        sourceUsername: null,
        followerCountDate: new Date('2026-04-02T00:00:00.000Z'),
        followerCount: 120,
        baselineFollowerCountDate: new Date('2026-04-01T00:00:00.000Z'),
        baselineFollowerCount: 124,
      },
    ]);

    await expect(new OrganicSocialMetricsService().getReport(testScope, {
      dateFrom: '2026-04-02',
      dateTo: '2026-04-02',
      providers: ['x'],
    })).resolves.toEqual(expect.objectContaining({
      rows: [expect.objectContaining({
        provider: 'x',
        externalAccountId: 'x-1',
        followerCount: 120,
        followerDelta: -4,
      })],
      totals: expect.objectContaining({
        followerCountEndOfPeriod: 120,
        followerDelta: -4,
      }),
    }));
  });

  it('adds a follower-only row when a selected source only has a follower snapshot in the range', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        provider: 'threads',
        externalAccountId: 'threads-1',
        sourceName: '@threads',
        sourceUsername: '@threads_brand',
        followerCountDate: new Date('2026-04-02T00:00:00.000Z'),
        followerCount: 4,
        baselineFollowerCountDate: new Date('2026-04-01T00:00:00.000Z'),
        baselineFollowerCount: 5,
      },
    ]);

    await expect(new OrganicSocialMetricsService().getReport(testScope, {
      dateFrom: '2026-04-02',
      dateTo: '2026-04-02',
      providers: ['threads'],
    })).resolves.toEqual(expect.objectContaining({
      rows: [expect.objectContaining({
        date: '2026-04-02',
        provider: 'threads',
        externalAccountId: 'threads-1',
        sourceName: '@threads',
        sourceUsername: 'threads_brand',
        followerCount: 4,
        followerDelta: -1,
        postsPublished: null,
      })],
      totals: expect.objectContaining({
        followerCountEndOfPeriod: 4,
        followerDelta: -1,
      }),
    }));
  });

  it('limits report rows to active direct and selected Meta-managed sources', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([]);

    await expect(new OrganicSocialMetricsService().getReport(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      providers: ['instagram'],
      sourceIds: ['ig-1'],
    })).resolves.toEqual(expect.objectContaining({
      rows: [],
    }));

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
    const reportSql = getPrismaSqlText(mockPrisma.$queryRaw.mock.calls[0][0]);
    const followerSnapshotSql = getPrismaSqlText(mockPrisma.$queryRaw.mock.calls[1][0]);
    [reportSql, followerSnapshotSql].forEach((sql) => {
      expect(sql).toContain('WITH source_candidates AS');
      expect(sql).toContain('active_sources AS');
      expect(sql).toContain('SELECT DISTINCT ON ("provider", "externalAccountId")');
      expect(sql).toContain('ORDER BY "provider" ASC, "externalAccountId" ASC, ("sourceUsername" IS NULL) ASC, "sourcePriority" ASC');
      expect(sql).toContain('NULLIF(BTRIM(c."metadata"->>\'username\'), \'\') AS "sourceUsername"');
    });
    expect(reportSql).toContain('FROM "OrganicSocialConnection" c');
    expect(reportSql).toContain('JOIN "OrganicSocialAuthConnection" a ON a."id" = c."authConnectionId"');
    expect(reportSql).toContain('a."externalUserId" = c."externalAccountId"');
    expect(reportSql).toContain('FROM "SocialAudienceConnection" c');
    expect(reportSql).toContain('JOIN "SocialAudienceAuthConnection" a');
    expect(reportSql).toContain('c."isSelected" = TRUE');
    expect(reportSql).toContain('c."status" <>');
    expect(reportSql).toContain('a."status" <>');
    expect(reportSql).toContain('JOIN active_sources s');
    expect(reportSql).toContain('s."provider" = m."provider"');
    expect(reportSql).toContain('s."externalAccountId" = m."externalAccountId"');
    expect(reportSql).toContain('m."provider" IN');
    expect(reportSql).toContain('m."externalAccountId" IN');
  });

  it('uses provider/source pair filters when source keys are supplied', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([]);

    await expect(new OrganicSocialMetricsService().getReport(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      providers: ['instagram', 'x'],
      sourceIds: ['legacy-source-id'],
      sourceKeys: ['instagram:shared-source-id', 'x:x-user%3A1'],
    })).resolves.toEqual({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      providers: ['instagram', 'x'],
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

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
    const reportSql = getPrismaSqlText(mockPrisma.$queryRaw.mock.calls[0][0]);
    expect(reportSql).toContain('(m."provider", m."externalAccountId") IN');
    expect(reportSql).not.toContain('m."externalAccountId" IN');
  });

  it('does not widen report source filters when supplied source keys are invalid', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([]);

    await expect(new OrganicSocialMetricsService().getReport(testScope, {
      dateFrom: '2026-04-01',
      dateTo: '2026-04-01',
      sourceKeys: ['x:%E0%A4%A'],
    })).resolves.toEqual(expect.objectContaining({
      rows: [],
    }));

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
    const reportSql = getPrismaSqlText(mockPrisma.$queryRaw.mock.calls[0][0]);
    expect(reportSql).toContain('AND 1 = 0');
  });

  it('rejects invalid report ranges before querying', async () => {
    await expect(new OrganicSocialMetricsService().getReport(testScope, {
      dateFrom: '2026-04-02',
      dateTo: '2026-04-01',
    })).rejects.toThrow('dateTo must be on or after dateFrom');

    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });
});
