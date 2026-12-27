import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { normalizeCurrency } from '../money/reportCurrency';
import { parseJsonStringArray } from './adPulseConnectionUtils';
import { filterSupportedPlatformDbValues, supportedAdPlatformDbValues, type SupportedAdPlatformSlug } from '../adMetrics/platformCatalog';
import { platformDbToSlug } from '../types';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope, tenantWhere } from '../workspace/workspaceTenant';

type ReportingServiceSeedDependency = {
  generateReport: (
    scope: AdPulseTenantScope,
    deliver: boolean,
    input: { startDate: string; endDate: string; disableComparison: boolean; purpose: 'daily_snapshot' },
  ) => Promise<unknown>;
};

export type SeedReportingAccount = {
  id: string;
  currency: string | null;
  platformConnectionId: string;
  platformConnection: {
    platform: keyof typeof platformDbToSlug;
    status: string;
  };
};

export function isReportScopeReady(accounts: SeedReportingAccount[]): boolean {
  if (accounts.length === 0) {
    return false;
  }

  if (accounts.some((account) => account.platformConnection.status === 'RECONNECT_REQUIRED')) {
    return false;
  }

  const normalizedCurrencies = Array.from(new Set(
    accounts
      .map((account) => normalizeCurrency(account.currency))
      .filter((currency): currency is string => Boolean(currency)),
  ));
  const hasMissingCurrency = accounts.some((account) => normalizeCurrency(account.currency) === null);

  if (normalizedCurrencies.length > 1) {
    return false;
  }

  if (hasMissingCurrency) {
    return false;
  }

  return true;
}

export function filterAccountsForReportScope(
  accounts: SeedReportingAccount[],
  config: {
    includedPlatforms: unknown;
    includedAccountIds: unknown;
  } | null,
): SeedReportingAccount[] {
  if (!config) {
    return accounts;
  }

  const allowedPlatforms = new Set(filterSupportedPlatformDbValues(parseJsonStringArray(config.includedPlatforms)));
  const allowedAccountIds = new Set(parseJsonStringArray(config.includedAccountIds));

  return accounts.filter((account) => {
    if (allowedPlatforms.size > 0 && !allowedPlatforms.has(account.platformConnection.platform)) {
      return false;
    }

    if (allowedAccountIds.size > 0 && !allowedAccountIds.has(account.id)) {
      return false;
    }

    return true;
  });
}

export function buildRecentSeedDates(days: number, now = new Date()): string[] {
  const reference = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dates: string[] = [];

  for (let offset = days; offset >= 1; offset -= 1) {
    const date = new Date(reference);
    date.setUTCDate(reference.getUTCDate() - offset);
    dates.push(date.toISOString().slice(0, 10));
  }

  return dates;
}

export async function seedConnectedPlatformReports(
  reportingService: ReportingServiceSeedDependency,
  scope: AdPulseTenantScope,
  platform: SupportedAdPlatformSlug,
  connectionId: string,
) {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const userId = getTenantUserId(resolvedScope);
  const [config, selectedAccounts] = await Promise.all([
    prisma.reportConfig.findUnique({
      where: { workspaceId: resolvedScope.workspaceId },
      select: {
        includedPlatforms: true,
        includedAccountIds: true,
      },
    }),
    prisma.adAccount.findMany({
      where: {
        ...tenantWhere(resolvedScope),
        isSelected: true,
        status: 'ACTIVE',
        platformConnection: {
          platform: {
            in: supportedAdPlatformDbValues,
          },
          status: {
            in: ['CONNECTED'],
          },
        },
      },
      include: {
        platformConnection: {
          select: {
            platform: true,
            status: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const connectedAccounts = selectedAccounts.filter((account) => account.platformConnectionId === connectionId);
  if (connectedAccounts.length === 0) {
    return;
  }

  const currentScopeAccounts = filterAccountsForReportScope(selectedAccounts, config);
  const currentScopeIncludesConnectedAccounts = connectedAccounts.some((account) => currentScopeAccounts.some((scopedAccount) => scopedAccount.id === account.id));

  if (config && currentScopeAccounts.length > 0 && !currentScopeIncludesConnectedAccounts) {
    logger.info('platform_connection_report_seed_skipped', {
      userId,
      platform,
      connectionId,
      reason: 'existing_scope_excludes_connected_accounts',
    });
    return;
  }

  if (!isReportScopeReady(currentScopeAccounts)) {
    logger.info('platform_connection_report_seed_skipped', {
      userId,
      platform,
      connectionId,
      reason: 'current_scope_not_ready',
    });
    return;
  }

  const seedDates = buildRecentSeedDates(7);
  logger.info('platform_connection_report_seed_started', {
    userId,
    platform,
    connectionId,
    startDate: seedDates[0] || null,
    endDate: seedDates[seedDates.length - 1] || null,
    scopeMode: 'current_scope',
  });

  for (const date of seedDates) {
    try {
        await reportingService.generateReport(resolvedScope, false, {
        startDate: date,
        endDate: date,
        disableComparison: true,
        purpose: 'daily_snapshot',
      });
    } catch (error) {
      logger.warn('platform_connection_report_seed_failed_for_date', {
        userId,
        platform,
        connectionId,
        date,
        error,
      });
    }
  }

  logger.info('platform_connection_report_seed_completed', {
    userId,
    platform,
    connectionId,
    seededDays: seedDates.length,
  });
}
