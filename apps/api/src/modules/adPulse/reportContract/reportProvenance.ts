import { CANONICAL_ATTRIBUTION_MODEL, CANONICAL_ATTRIBUTION_MODEL_VERSION } from '../attribution/attributionModels';
import { buildAccountScopeKey } from '../adMetrics/scopeKeys';
import { isSyntheticConnection } from '../syntheticData/syntheticData';
import { platformDbToSlug, type DateRange, type ReportDataWarning, type ReportingCompleteness, type ReportingProvenance } from '../types';
import type { ReportingAccountRecord } from '../reportData/reportingAccounts';
import { resolveFinality } from './snapshotRefreshPolicy';

export const FINANCIAL_DEFINITIONS_VERSION = 'v2';

const partialDataCodes = new Set<ReportDataWarning['code']>([
  'partial_live_data', 'scope_unavailable', 'incomplete_provider_data', 'missing_fx_rate', 'attribution_incomplete',
]);

export function hasPartialDataWarning(warnings: ReportDataWarning[]) {
  return warnings.some(({ code }) => partialDataCodes.has(code));
}

/** Warnings that mean ad spend, clicks or impressions are missing. A gap in attribution or status labels does not. */
export function hasMissingAdMetrics(warnings: ReportDataWarning[]) {
  return warnings.some(({ code, affectedAccounts, affects }) => (
    code === 'partial_live_data' || code === 'scope_unavailable' || (code === 'missing_fx_rate' && affects !== 'revenue')
    || (code === 'incomplete_provider_data' && affectedAccounts.some(({ reason }) => reason === 'missing_currency' || reason === 'provider_unavailable'))
  ));
}

function unavailableKeys(warnings: ReportDataWarning[]) {
  return [...new Set(warnings
    .filter(({ code }) => code === 'partial_live_data' || code === 'scope_unavailable')
    .flatMap(({ affectedAccounts }) => affectedAccounts.map((account) => buildAccountScopeKey(account))))].sort();
}

/** Accounts whose stored rows leave out spend, so a missing campaign is unknown and not a stopped one. */
export function accountsMissingAdMetrics(warnings: ReportDataWarning[]) {
  return new Set(warnings.flatMap((warning) => warning.affectedAccounts
    .filter((account) => hasMissingAdMetrics([{ ...warning, affectedAccounts: [account] }]))
    .map((account) => buildAccountScopeKey(account))));
}

export function hasNoReadableAccount(accounts: ReportingAccountRecord[], warnings: ReportDataWarning[]) {
  const unavailable = new Set(unavailableKeys(warnings));
  return accounts.every((account) => unavailable.has(buildAccountScopeKey({
    platform: platformDbToSlug[account.platformConnection.platform],
    accountId: account.externalAccountId,
  })));
}

/** Ad totals of two periods can be compared only if both cover the same accounts and money. */
export function arePeriodsComparable(current: ReportDataWarning[], previous: ReportDataWarning[]) {
  const signature = (warnings: ReportDataWarning[]) => unavailableKeys(warnings).join('|');
  const lacksRows = (warnings: ReportDataWarning[]) => hasMissingAdMetrics(warnings.filter(({ code }) => code !== 'partial_live_data' && code !== 'scope_unavailable'));
  return signature(current) === signature(previous) && !lacksRows(current) && !lacksRows(previous);
}

/** Reports also compare attributed revenue, so a sale left out of either period hides the comparison. */
export function areReportPeriodsComparable(current: ReportDataWarning[], previous: ReportDataWarning[]) {
  const lacksRevenue = (warnings: ReportDataWarning[]) => warnings.some(({ affects }) => affects === 'revenue');
  return arePeriodsComparable(current, previous) && !lacksRevenue(current) && !lacksRevenue(previous);
}

export const incomparablePeriodsWarning: ReportDataWarning = {
  code: 'comparison_unavailable',
  message: 'The comparison is hidden because the two periods do not cover the same data.',
  affectedAccounts: [],
};

export function buildReportProvenance(
  workspaceId: string,
  accounts: ReportingAccountRecord[],
  range: DateRange,
  currency: string,
  timezone: string,
  warnings: ReportDataWarning[],
  options: {
    completeness?: ReportingCompleteness;
    kind?: ReportingProvenance['kind'];
    statusFilter?: string;
    attributionModel?: string;
  } = {},
): ReportingProvenance {
  const accountScopeKeys = [...new Set(accounts.map((account) => buildAccountScopeKey({
    platform: platformDbToSlug[account.platformConnection.platform],
    accountId: account.externalAccountId,
  })))].sort();
  const unavailableAccountScopeKeys = unavailableKeys(warnings);
  const completeness = hasNoReadableAccount(accounts, warnings) ? 'unavailable'
    : options.completeness ?? (hasPartialDataWarning(warnings) ? 'partial' : 'complete');
  const generatedAt = new Date();

  return {
    workspaceId,
    accountScopeKeys,
    accountIds: accounts.map((account) => account.id).sort(),
    statusFilter: options.statusFilter || 'all',
    attributionModel: options.attributionModel || CANONICAL_ATTRIBUTION_MODEL,
    attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION,
    financialDefinitions: FINANCIAL_DEFINITIONS_VERSION,
    kind: options.kind || 'live',
    source: accounts.some((account) => isSyntheticConnection(account.platformConnection)) ? 'synthetic' : 'live_provider',
    ...(unavailableAccountScopeKeys.length > 0 ? { unavailableAccountScopeKeys } : {}),
    range,
    currency,
    timezone,
    generatedAt: generatedAt.toISOString(),
    completeness,
    finality: resolveFinality(range, generatedAt, timezone, completeness, warnings),
    warnings: warnings.map((warning) => warning.message),
  };
}
