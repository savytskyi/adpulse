import { canonicalReportingTimezone, reportingTimestampFilter } from './reportCalendar';
import { listDateRangeDays } from './reportRanges';
import { getPlatformDisplayName } from '../adMetrics/platformCatalog';
import type { AdPlatformSlug, DateRange, ReportDataWarning, ReportDataWarningAccount } from '../types';
import type { FxRateResolution } from '../money/fxRateService';
import type { OperationalAnomaly, OperationalAnomalyType } from '../insights/anomalyDetection';

export type MissingFxRateWarningInput = {
  date: string;
  sourceCurrency: string;
  targetCurrency: string;
};

export type ReportWarningAccountInput = {
  accountId: string;
  accountName: string;
  platform: AdPlatformSlug;
  reason?: ReportDataWarningAccount['reason'];
};

export type IncompleteProviderDataWarningInput = ReportWarningAccountInput & {
  dataQualityFlags?: string[] | null;
};

export function buildReportingCalendarWarnings(
  accounts: Array<ReportWarningAccountInput & { timezone: string | null }>,
  range: DateRange,
  timezone: string,
): ReportDataWarning[] {
  const workspaceZone = canonicalReportingTimezone(timezone);
  const alignment = new Map<string, boolean>();
  const affected = accounts.filter((account) => {
    const providerZone = canonicalReportingTimezone(account.timezone);
    if (!providerZone) return true;
    if (providerZone === workspaceZone) return false;
    const cached = alignment.get(providerZone);
    if (cached !== undefined) return !cached;
    const aligned = listDateRangeDays(range).every((date) => {
      const day = { start: date, end: date };
      const provider = reportingTimestampFilter(day, providerZone);
      const workspace = reportingTimestampFilter(day, timezone);
      return +provider.gte === +workspace.gte && +provider.lt === +workspace.lt;
    });
    alignment.set(providerZone, aligned);
    return !aligned;
  });
  if (!affected.length) return [];

  return [{
    code: 'provider_calendar',
    message: `Ad metrics keep provider calendar dates for ${affected.map((account) => `${account.accountName} (${account.timezone || 'unknown timezone'})`).join(', ')}. These dates may cover different hours than the workspace calendar (${timezone}).`,
    affectedAccounts: affected.map(({ accountId, accountName, platform, timezone: providerZone }) => ({
      accountId, accountName, platform,
      reason: canonicalReportingTimezone(providerZone) ? 'different_calendar' : 'missing_timezone',
    })),
  }];
}

function buildAccountKey(account: ReportWarningAccountInput) {
  return `${account.platform}:${account.accountId}`;
}

function sortAccounts(left: ReportWarningAccountInput, right: ReportWarningAccountInput) {
  return left.accountName.localeCompare(right.accountName)
    || left.platform.localeCompare(right.platform)
    || left.accountId.localeCompare(right.accountId);
}

function buildAccountLabels(accounts: ReportWarningAccountInput[]) {
  return accounts
    .map((account) => `${account.accountName} (${getPlatformDisplayName(account.platform)})`)
    .join(', ');
}

function buildReconnectPartialLiveDataMessage(accounts: ReportWarningAccountInput[]) {
  const accountLabels = accounts
    .map((account) => `${account.accountName} (${getPlatformDisplayName(account.platform)})`)
    .join(', ');

  if (accounts.length === 1) {
    return `Live analytics excluded ${accountLabels} because it needs to be reconnected.`;
  }

  return `Live analytics excluded ${accounts.length} accounts that need reconnection: ${accountLabels}.`;
}

function buildProviderUnavailablePartialLiveDataMessage(accounts: ReportWarningAccountInput[]) {
  const accountLabels = buildAccountLabels(accounts);

  if (accounts.length === 1) {
    return `Live analytics excluded ${accountLabels} because provider reporting could not be fetched.`;
  }

  return `Live analytics excluded ${accounts.length} accounts because provider reporting could not be fetched: ${accountLabels}.`;
}

function buildPartialLiveDataMessage(accounts: ReportWarningAccountInput[]) {
  const reconnectAccounts = accounts.filter((account) => (account.reason || 'reconnect_required') === 'reconnect_required');
  const providerUnavailableAccounts = accounts.filter((account) => account.reason === 'provider_unavailable');

  if (providerUnavailableAccounts.length === 0) {
    return buildReconnectPartialLiveDataMessage(reconnectAccounts);
  }

  if (reconnectAccounts.length === 0) {
    return buildProviderUnavailablePartialLiveDataMessage(providerUnavailableAccounts);
  }

  return `Live analytics excluded some accounts: ${buildAccountLabels(reconnectAccounts)} need reconnection; ${buildAccountLabels(providerUnavailableAccounts)} could not be fetched from the provider.`;
}

export function buildPartialLiveDataWarnings(accounts: ReportWarningAccountInput[]): ReportDataWarning[] {
  if (accounts.length === 0) {
    return [];
  }

  const dedupedAccounts = Array.from(
    new Map(
      accounts.map((account) => [buildAccountKey(account), account] as const),
    ).values(),
  ).sort(sortAccounts);

  return [{
    code: 'partial_live_data',
    message: buildPartialLiveDataMessage(dedupedAccounts),
    affectedAccounts: dedupedAccounts.map((account) => ({
      accountId: account.accountId,
      accountName: account.accountName,
      platform: account.platform,
      reason: account.reason || 'reconnect_required' as const,
    })),
  }];
}

export function buildMissingFxRateWarnings(entries: MissingFxRateWarningInput[], excluded = 'rows were'): ReportDataWarning[] {
  if (entries.length === 0) {
    return [];
  }

  const uniqueEntries = Array.from(new Set(entries.map((entry) => `${entry.date}:${entry.sourceCurrency}:${entry.targetCurrency}`)))
    .map((key) => {
      const [date, sourceCurrency, targetCurrency] = key.split(':');
      return {
        date: date || '',
        sourceCurrency: sourceCurrency || '',
        targetCurrency: targetCurrency || '',
      } satisfies MissingFxRateWarningInput;
    })
    .sort((left, right) => {
      return left.date.localeCompare(right.date)
        || left.sourceCurrency.localeCompare(right.sourceCurrency)
        || left.targetCurrency.localeCompare(right.targetCurrency);
    });

  const sample = uniqueEntries.slice(0, 3)
    .map((entry) => `${entry.sourceCurrency}/${entry.targetCurrency} on ${entry.date}`)
    .join(', ');
  const suffix = uniqueEntries.length > 3 ? `, plus ${uniqueEntries.length - 3} more.` : '.';

  return [{
    code: 'missing_fx_rate',
    message: `Some ${excluded} excluded because exchange rates were unavailable for ${sample}${suffix}`,
    affectedAccounts: [],
    ...(/revenue|payments|sales/.test(excluded) ? { affects: 'revenue' as const } : {}),
  }];
}

export function buildProvisionalFxRateWarnings(resolutions: FxRateResolution[]): ReportDataWarning[] {
  const labels = Array.from(new Set(resolutions.map((rate) =>
    `${rate.baseCurrency}/${rate.quoteCurrency} on ${rate.date} (using ${rate.effectiveDate})`))).sort();
  if (labels.length === 0) return [];

  const suffix = labels.length > 3 ? `, plus ${labels.length - 3} more.` : '.';
  return [{
    code: 'provisional_fx_rate',
    message: `Provisional exchange rates were used for ${labels.slice(0, 3).join(', ')}${suffix} Converted amounts can change when final rates are published.`,
    affectedAccounts: [],
  }];
}

const incompleteProviderDataMessages: Record<'missing_currency' | 'missing_timezone' | 'unknown_provider_status' | 'incomplete_retrieval', string> = {
  missing_currency: 'Some rows were excluded or marked incomplete because provider currency metadata is missing. Resync the provider account before trusting cost or ROAS.',
  missing_timezone: 'Some provider accounts are missing timezone metadata. Date boundaries may be incomplete until account metadata is resynced.',
  incomplete_retrieval: 'Some provider rows are available at a coarser level than requested. Detailed performance is incomplete.',
  unknown_provider_status: 'Some provider rows have unknown campaign/ad set status. Recommendations avoid treating those entities as active until status is known.',
};

export function buildIncompleteProviderDataWarnings(entries: IncompleteProviderDataWarningInput[]): ReportDataWarning[] {
  const affectedByReason = new Map<keyof typeof incompleteProviderDataMessages, ReportWarningAccountInput[]>();

  entries.forEach((entry) => {
    const flags = Array.isArray(entry.dataQualityFlags) ? entry.dataQualityFlags : [];
    flags.forEach((flag) => {
      if (!(flag in incompleteProviderDataMessages)) {
        return;
      }

      const reason = flag as keyof typeof incompleteProviderDataMessages;
      affectedByReason.set(reason, [...(affectedByReason.get(reason) || []), entry]);
    });
  });

  return Array.from(affectedByReason.entries()).map(([reason, accounts]) => {
    const dedupedAccounts = Array.from(
      new Map(accounts.map((account) => [buildAccountKey(account), account] as const)).values(),
    ).sort(sortAccounts);

    return {
      code: 'incomplete_provider_data' as const,
      message: incompleteProviderDataMessages[reason],
      affectedAccounts: dedupedAccounts.map((account) => ({
        accountId: account.accountId,
        accountName: account.accountName,
        platform: account.platform,
        reason,
      })),
    };
  });
}

const reportDiagnosticAnomalyTypes = new Set<OperationalAnomalyType>([
  'tracking_broken',
  'budget_reset',
  'entity_paused',
  'entity_resumed',
  'learning_reset',
  'revenue_payment_anomaly',
  'audience_churn_spike',
  'possible_learning_instability',
]);

export function buildOperationalAnomalyWarnings(anomalies: OperationalAnomaly[], limit = 5): ReportDataWarning[] {
  return anomalies
    .filter((anomaly) => anomaly.severity === 'critical' || anomaly.severity === 'high' || reportDiagnosticAnomalyTypes.has(anomaly.type))
    .slice(0, limit)
    .map((anomaly) => ({
      code: 'operational_anomaly' as const,
      message: `Operational diagnostic: ${anomaly.explanation} ${anomaly.suggestedAction}`.trim(),
      affectedAccounts: [],
    }));
}

export function mergeReportDataWarnings(...warningGroups: ReportDataWarning[][]): ReportDataWarning[] {
  const accounts = warningGroups.flatMap((warnings) =>
    warnings.flatMap((warning) =>
      warning.code === 'partial_live_data'
        ? warning.affectedAccounts.map((account) => ({
            accountId: account.accountId,
            accountName: account.accountName,
            platform: account.platform,
            reason: account.reason,
          }))
        : [],
    ),
  );

  const passthroughWarnings = Array.from(new Map(
    warningGroups.flatMap((warnings) => warnings)
      .filter((warning) => warning.code !== 'partial_live_data')
      .map((warning) => [`${warning.code}:${warning.message}`, warning] as const),
  ).values());

  return [...buildPartialLiveDataWarnings(accounts), ...passthroughWarnings];
}
