const mockPrisma = {
  reportConfig: {
    create: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
};

const mockAssertActiveWorkspaceSubscription = jest.fn();
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveWorkspaceSubscription: mockAssertActiveWorkspaceSubscription,
}));

import { getDailySpendRows } from '../../../modules/adPulse/reportData/dailySpendRows';
import { buildSpendCampaignSelectionId } from '../../../modules/adPulse/socialAudienceTypes';

function buildAccount(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    userId: 'user-1',
    externalAccountId: 'google-account-1',
    name: 'Google Search',
    currency: 'USD',
    timezone: 'UTC',
    metadata: {},
    platformConnection: {
      id: 'conn-google',
      userId: 'user-1',
      platform: 'GOOGLE',
      encryptedAccessToken: 'encrypted-access-token',
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      status: 'CONNECTED',
      metadata: {},
    },
    ...overrides,
  } as any;
}

function buildCampaignRow(overrides: Record<string, unknown> = {}) {
  return {
    date: '2026-04-01',
    sourceCurrency: 'USD',
    row: {
      platform: 'google',
      accountId: 'google-account-1',
      accountName: 'Google Search',
      campaignId: 'shared-campaign',
      campaignName: 'Shared Campaign',
      status: 'ACTIVE',
      spend: 25,
      impressions: 1000,
      clicks: 50,
      ctr: 5,
      cpc: 0.5,
      cpm: 25,
      conversions: 5,
      cpa: 5,
      instagramFollows: null,
      costPerInstagramFollow: null,
      instagramProfileVisits: null,
      costPerInstagramProfileVisit: null,
      revenue: 100,
      roas: 4,
      deltas: {},
    },
    ...overrides,
  } as any;
}

function buildDependencies() {
  return {
    getRealReportingAccounts: jest.fn(),
    loadCampaignTimelineRowsForRange: jest.fn(),
    getRatesForRows: jest.fn().mockResolvedValue({ rates: new Map(), warnings: [] }),
  };
}

describe('getDailySpendRows', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    mockPrisma.reportConfig.findUnique.mockResolvedValue({ id: 'report-config-1' });
    mockPrisma.reportConfig.create.mockResolvedValue({ id: 'report-config-1' });
    mockPrisma.reportConfig.upsert.mockResolvedValue({ id: 'report-config-1' });
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', preferredCurrency: 'USD' });
  });

  it('returns an empty spend result without provider fetches when requested providers have no accounts', async () => {
    const dependencies = buildDependencies();
    dependencies.getRealReportingAccounts.mockResolvedValue([
      buildAccount(),
    ]);

    const result = await getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      spendProviders: ['meta_ads'],
    }, dependencies);

    expect(mockAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(result).toEqual({
      currency: 'USD',
      rows: [],
      sources: [],
      warnings: [],
    });
    expect(dependencies.loadCampaignTimelineRowsForRange).not.toHaveBeenCalled();
    expect(dependencies.getRatesForRows).not.toHaveBeenCalled();
  });

  it('keeps source metadata available when an account filter leaves no selected spend rows', async () => {
    const dependencies = buildDependencies();
    const googleAccount = buildAccount();
    const metaAccount = buildAccount({
      id: '22222222-2222-4222-8222-222222222222',
      externalAccountId: 'act_123',
      name: 'Meta Growth',
      platformConnection: {
        id: 'conn-meta',
        userId: 'user-1',
        platform: 'META',
        encryptedAccessToken: 'encrypted-access-token',
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'CONNECTED',
        metadata: {},
      },
    });
    dependencies.getRealReportingAccounts.mockResolvedValue([googleAccount, metaAccount]);

    const result = await getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      spendProviders: ['google_ads'],
      adAccountIds: ['missing-account'],
    }, dependencies);

    expect(result.rows).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.sources).toEqual([
      {
        selectionId: googleAccount.id,
        provider: 'google_ads',
        providerLabel: 'Google Ads',
        sourceId: 'google-account-1',
        sourceName: 'Google Search',
        campaigns: [],
      },
    ]);
    expect(dependencies.loadCampaignTimelineRowsForRange).not.toHaveBeenCalled();
    expect(dependencies.getRatesForRows).not.toHaveBeenCalled();
  });

  it('filters duplicate provider campaign ids by scoped account selection while preserving campaign picklists', async () => {
    const dependencies = buildDependencies();
    const googleAccount = buildAccount();
    const metaAccount = buildAccount({
      id: '22222222-2222-4222-8222-222222222222',
      externalAccountId: 'act_123',
      name: 'Meta Growth',
      platformConnection: {
        id: 'conn-meta',
        userId: 'user-1',
        platform: 'META',
        encryptedAccessToken: 'encrypted-access-token',
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'CONNECTED',
        metadata: {},
      },
    });
    dependencies.getRealReportingAccounts.mockResolvedValue([googleAccount, metaAccount]);
    dependencies.loadCampaignTimelineRowsForRange.mockResolvedValue({
      rows: [
        buildCampaignRow(),
        buildCampaignRow({
          row: {
            ...buildCampaignRow().row,
            platform: 'meta',
            accountId: '123',
            accountName: 'Meta Growth',
            campaignId: 'shared-campaign',
            campaignName: 'Shared Campaign',
            spend: 80,
          },
        }),
      ],
      warnings: [],
    });

    const result = await getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      spendProviders: ['google_ads', 'meta_ads'],
      campaignIds: [buildSpendCampaignSelectionId(googleAccount.id, 'shared-campaign')],
    }, dependencies);

    expect(dependencies.loadCampaignTimelineRowsForRange).toHaveBeenCalledWith(
      [googleAccount, metaAccount],
      { start: '2026-04-01', end: '2026-04-07' },
      'Reconnect your ad platform accounts before using audience growth vs spend',
      { platforms: ['google', 'meta'] },
      { allowReadMaintenance: undefined },
    );
    expect(result.rows).toEqual([
      expect.objectContaining({
        provider: 'google_ads',
        sourceId: 'google-account-1',
        campaignId: 'shared-campaign',
        amount: 25,
        currency: 'USD',
      }),
    ]);
    expect(result.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({
        selectionId: googleAccount.id,
        campaigns: [
          {
            campaignSelectionId: buildSpendCampaignSelectionId(googleAccount.id, 'shared-campaign'),
            campaignId: 'shared-campaign',
            campaignName: 'Shared Campaign',
          },
        ],
      }),
      expect.objectContaining({
        selectionId: metaAccount.id,
        campaigns: [
          {
            campaignSelectionId: buildSpendCampaignSelectionId(metaAccount.id, 'shared-campaign'),
            campaignId: 'shared-campaign',
            campaignName: 'Shared Campaign',
          },
        ],
      }),
    ]));
  });

  it('rejects selected accounts without known currencies before fetching provider timelines', async () => {
    const dependencies = buildDependencies();
    dependencies.getRealReportingAccounts.mockResolvedValue([
      buildAccount({ currency: null }),
    ]);

    await expect(getDailySpendRows(testScope, {
      startDate: '2026-04-01',
      endDate: '2026-04-07',
    }, dependencies)).rejects.toThrow('Reporting requires a known currency for each selected account');

    expect(dependencies.loadCampaignTimelineRowsForRange).not.toHaveBeenCalled();
    expect(dependencies.getRatesForRows).not.toHaveBeenCalled();
  });
});
