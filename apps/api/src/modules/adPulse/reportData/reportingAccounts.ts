import { BadRequestError } from '../../../middleware/errorHandler';
import type { refreshIfNeeded } from '../adAccounts/platformCredentialRefresh';
import { normalizePlatformAccountId } from '../adMetrics/accountIds';
import { assertKnownReportingCurrencies, normalizeCurrency } from '../money/reportCurrency';
import {
  buildIncompleteProviderDataWarnings,
  buildPartialLiveDataWarnings,
  buildReportingCalendarWarnings,
  mergeReportDataWarnings,
} from '../reportContract/reportDataWarnings';
import { platformDbToSlug, type AdPlatformSlug, type DateRange, type ProviderAdAccount } from '../types';

export type ReportingAccountRecord = {
  id: string;
  userId: string;
  externalAccountId: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  metadata: unknown;
  platformConnection: Parameters<typeof refreshIfNeeded>[0] & { workspaceId: string };
};

export type ReportReadMaintenanceOptions = {
  onAdFxResolution?: import('../money/fxRateService').FxRateOptions['onResolution'];
  allowReadMaintenance?: boolean;
  reportingTimezone?: string;
  /** The accounts passed in are fewer than the workspace reports on, for example a saved report scope. */
  narrowedAccounts?: boolean;
  /** Live views leave out money whose rate source is down. Saved and sent reports fail and are tried again. */
  allowRateOutage?: boolean;
};

function readMetadata(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

export function buildReportingAccountLogContext(account: ReportingAccountRecord) {
  return {
    platform: platformDbToSlug[account.platformConnection.platform],
    accountId: account.externalAccountId,
    accountName: account.name,
    connectionId: account.platformConnection.id,
    currency: account.currency,
    timezone: account.timezone,
  };
}

export function assertReportableAccountCurrencies(accounts: ReportingAccountRecord[]) {
  return assertKnownReportingCurrencies(accounts.map((account) => account.currency));
}

function readDataQualityFlags(value: unknown): string[] {
  const metadata = readMetadata(value);
  return Array.isArray(metadata?.dataQualityFlags)
    ? metadata.dataQualityFlags.filter((flag): flag is string => typeof flag === 'string')
    : [];
}

export function buildAccountDataQualityWarnings(accounts: ReportingAccountRecord[], range: DateRange, timezone = 'UTC') {
  const warnings = buildIncompleteProviderDataWarnings(accounts.map((account) => ({
    ...buildReportingAccountLogContext(account),
    dataQualityFlags: readDataQualityFlags(account.metadata),
  })));
  return mergeReportDataWarnings(warnings, buildReportingCalendarWarnings(
    accounts.map(buildReportingAccountLogContext), range, timezone,
  ));
}

export function buildReconnectAccountWarnings(accounts: ReportingAccountRecord[]) {
  return buildPartialLiveDataWarnings(accounts.map((account) => ({
    accountId: account.externalAccountId,
    accountName: account.name,
    platform: platformDbToSlug[account.platformConnection.platform],
    reason: 'reconnect_required' as const,
  })));
}

export function buildRowDataQualityWarnings(rows: Array<{ row: { accountId: string; accountName: string; platform: AdPlatformSlug; dataQualityFlags?: string[] } }>) {
  return buildIncompleteProviderDataWarnings(rows.map(({ row }) => ({
    accountId: row.accountId,
    accountName: row.accountName,
    platform: row.platform,
    dataQualityFlags: row.dataQualityFlags,
  })));
}

export function requireKnownAccountCurrency(account: ReportingAccountRecord) {
  const currency = normalizeCurrency(account.currency);
  if (!currency) {
    throw new BadRequestError('Reporting requires a known currency for each selected account. Resync account metadata before continuing.');
  }

  return currency;
}

export function buildProviderAccount(account: ReportingAccountRecord): ProviderAdAccount {
  return {
    accountId: normalizePlatformAccountId(account.platformConnection.platform, account.externalAccountId),
    accountName: account.name,
    currency: account.currency,
    timezone: account.timezone,
    metadata: account.metadata && typeof account.metadata === 'object' ? (account.metadata as Record<string, unknown>) : null,
  };
}
