const mockPrisma = {
  reportConfig: {
    findUnique: jest.fn(),
  },
  adAccount: {
    findMany: jest.fn(),
  },
};

const mockLogger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: mockPrisma,
}));

jest.mock('../../../lib/logger', () => ({
  logger: mockLogger,
}));

import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import {
  buildRecentSeedDates,
  filterAccountsForReportScope,
  isReportScopeReady,
  seedConnectedPlatformReports,
  type SeedReportingAccount,
} from '../../../modules/adPulse/adAccounts/adPulseReportSeeding';

const mockedPrisma = prisma as unknown as {
  reportConfig: { findUnique: jest.Mock };
  adAccount: { findMany: jest.Mock };
};
const mockedLogger = logger as jest.Mocked<typeof logger>;
const scope = { userId: 'user-1', workspaceId: 'workspace-1' };

function seedAccount(overrides: Partial<SeedReportingAccount> = {}): SeedReportingAccount {
  return {
    id: 'account-1',
    currency: 'USD',
    platformConnectionId: 'conn-1',
    platformConnection: {
      platform: 'META',
      status: 'CONNECTED',
    },
    ...overrides,
  };
}

describe('adPulseReportSeeding helpers', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('rejects report scopes that are empty, reconnecting, or unsafe to combine by currency', () => {
    expect(isReportScopeReady([])).toBe(false);
    expect(isReportScopeReady([
      seedAccount({ platformConnection: { platform: 'META', status: 'RECONNECT_REQUIRED' } }),
    ])).toBe(false);
    expect(isReportScopeReady([
      seedAccount({ id: 'usd-account', currency: 'USD' }),
      seedAccount({ id: 'eur-account', currency: 'EUR' }),
    ])).toBe(false);
    expect(isReportScopeReady([
      seedAccount({ id: 'known-currency', currency: 'USD' }),
      seedAccount({ id: 'missing-currency', currency: null }),
    ])).toBe(false);

    expect(isReportScopeReady([
      seedAccount({ id: 'first', currency: 'usd' }),
      seedAccount({ id: 'second', currency: ' USD ' }),
    ])).toBe(true);
    expect(isReportScopeReady([seedAccount({ currency: null })])).toBe(false);
  });

  it('filters seeded report scope by configured platforms and account ids', () => {
    const accounts = [
      seedAccount({ id: 'meta-1', platformConnection: { platform: 'META', status: 'CONNECTED' } }),
      seedAccount({ id: 'google-1', platformConnection: { platform: 'GOOGLE', status: 'CONNECTED' } }),
      seedAccount({ id: 'reddit-1', platformConnection: { platform: 'REDDIT', status: 'CONNECTED' } }),
    ];

    expect(filterAccountsForReportScope(accounts, null)).toBe(accounts);
    expect(filterAccountsForReportScope(accounts, {
      includedPlatforms: ['META', 'UNSUPPORTED'],
      includedAccountIds: ['meta-1', 'google-1'],
    }).map((account) => account.id)).toEqual(['meta-1']);
    expect(filterAccountsForReportScope(accounts, {
      includedPlatforms: [],
      includedAccountIds: ['reddit-1'],
    }).map((account) => account.id)).toEqual(['reddit-1']);
  });

  it('builds recent seed dates from UTC calendar days', () => {
    expect(buildRecentSeedDates(3, new Date('2026-04-27T23:30:00.000Z'))).toEqual([
      '2026-04-24',
      '2026-04-25',
      '2026-04-26',
    ]);
  });
});

describe('seedConnectedPlatformReports', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    mockedPrisma.reportConfig.findUnique.mockResolvedValue(null);
    mockedPrisma.adAccount.findMany.mockResolvedValue([]);
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('skips seeding when the current report scope excludes the newly connected accounts', async () => {
    const reportingService = { generateReport: jest.fn() };
    mockedPrisma.reportConfig.findUnique.mockResolvedValue({
      includedPlatforms: [],
      includedAccountIds: ['existing-account'],
    });
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      seedAccount({ id: 'existing-account', platformConnectionId: 'existing-conn' }),
      seedAccount({ id: 'new-account', platformConnectionId: 'new-conn' }),
    ]);

    await seedConnectedPlatformReports(reportingService, scope, 'meta', 'new-conn');

    expect(reportingService.generateReport).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith('platform_connection_report_seed_skipped', expect.objectContaining({
      userId: 'user-1',
      platform: 'meta',
      connectionId: 'new-conn',
      reason: 'existing_scope_excludes_connected_accounts',
    }));
  });

  it('skips seeding when the resulting scope is not ready for report generation', async () => {
    const reportingService = { generateReport: jest.fn() };
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      seedAccount({ id: 'account-usd', platformConnectionId: 'conn-1', currency: 'USD' }),
      seedAccount({ id: 'account-eur', platformConnectionId: 'conn-1', currency: 'EUR' }),
    ]);

    await seedConnectedPlatformReports(reportingService, scope, 'meta', 'conn-1');

    expect(reportingService.generateReport).not.toHaveBeenCalled();
    expect(mockedLogger.info).toHaveBeenCalledWith('platform_connection_report_seed_skipped', expect.objectContaining({
      reason: 'current_scope_not_ready',
    }));
  });

  it('seeds the last seven daily reports and continues after one date fails', async () => {
    jest.useFakeTimers({ now: new Date('2026-04-15T12:00:00.000Z') });
    const reportingService = {
      generateReport: jest.fn(async (_userId: string, _deliver: boolean, input: { startDate: string }) => {
        if (input.startDate === '2026-04-10') {
          throw new Error('provider temporary failure');
        }
      }),
    };
    mockedPrisma.adAccount.findMany.mockResolvedValue([
      seedAccount({ id: 'account-1', platformConnectionId: 'conn-1', currency: 'USD' }),
      seedAccount({ id: 'account-2', platformConnectionId: 'other-conn', currency: 'USD' }),
    ]);

    await seedConnectedPlatformReports(reportingService, scope, 'meta', 'conn-1');

    expect(reportingService.generateReport).toHaveBeenCalledTimes(7);
    expect(reportingService.generateReport).toHaveBeenNthCalledWith(1, scope, false, {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      disableComparison: true,
      purpose: 'daily_snapshot',
    });
    expect(reportingService.generateReport).toHaveBeenNthCalledWith(7, scope, false, {
      startDate: '2026-04-14',
      endDate: '2026-04-14',
      disableComparison: true,
      purpose: 'daily_snapshot',
    });
    expect(mockedLogger.warn).toHaveBeenCalledWith('platform_connection_report_seed_failed_for_date', expect.objectContaining({
      date: '2026-04-10',
      error: expect.anything(),
    }));
    expect(mockedLogger.info).toHaveBeenCalledWith('platform_connection_report_seed_started', expect.objectContaining({
      startDate: '2026-04-08',
      endDate: '2026-04-14',
      scopeMode: 'current_scope',
    }));
    expect(mockedLogger.info).toHaveBeenCalledWith('platform_connection_report_seed_completed', expect.objectContaining({
      seededDays: 7,
    }));
  });
});
