import prisma from '../../../lib/database';
import { buildAccountScopeKey } from '../adMetrics/scopeKeys';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import { type AdPulseTenantScope, getTenantUserId, resolveTenantWorkspaceScope } from '../workspace/workspaceTenant';
import { normalizePlatformAccountId } from '../adMetrics/accountIds';
import { assertReportRangeWithinLimit } from '../reportContract/reportDateRange';
import { buildMissingFxRateWarnings, buildPartialLiveDataWarnings, mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import { assertKnownReportingCurrencies } from '../money/reportCurrency';
import {
  convertDatedCampaignRowsSafely,
  type DatedCampaignReportRow,
} from '../adMetrics/reportRowCurrency';
import {
  buildSpendCampaignSelectionId,
  getSpendProviderLabel,
  mapSpendProviderToPlatform,
  normalizeSpendProviderFromPlatform,
  parseSpendCampaignSelectionId,
  type DailySpendRow,
  type SpendProviderSlug,
  type SpendSourceMetadata,
} from '../socialAudienceTypes';
import {
  platformDbToSlug,
  type DateRange,
  type ReportDataWarning,
} from '../types';
import { resolveMoneyCurrency } from '../money/reportCurrency';
import { getReportConfigRecord } from './reportConfigService';
import type { ReportReadMaintenanceOptions } from './reportingAccounts';

type DailySpendAccountRecord = {
  id: string;
  userId: string;
  externalAccountId: string;
  name: string;
  currency: string | null;
  timezone: string | null;
  metadata: unknown;
  platformConnection: import('../adAccounts/adPulseConnectionUtils').PlatformCredentialSnapshot;
};

type DailySpendRowsDependencies = {
  getRealReportingAccounts: (userId: string, config: { workspaceId: string }) => Promise<DailySpendAccountRecord[]>;
  /** Selected accounts whose spend is missing until they are reconnected. */
  loadReconnectAccounts?: (userId: string, config: { workspaceId: string }) => Promise<DailySpendAccountRecord[]>;
  loadCampaignTimelineRowsForRange: (
    accounts: DailySpendAccountRecord[],
    range: DateRange,
    reconnectMessage: string,
    filters?: { platforms?: Array<ReturnType<typeof mapSpendProviderToPlatform>> },
    options?: ReportReadMaintenanceOptions,
  ) => Promise<{ rows: DatedCampaignReportRow[]; warnings: ReportDataWarning[] }>;
  getRatesForRows: (rows: DatedCampaignReportRow[], targetCurrency: string, options: { allowMissing: boolean; allowRateOutage: boolean }) => Promise<{ rates: Map<string, number>; warnings: ReportDataWarning[] }>;
};

function buildAudienceSpendCampaignFilter(campaignIds?: string[]) {
  const rawCampaignIds = new Set<string>();
  const scopedCampaignIdsBySelectionId = new Map<string, Set<string>>();

  (campaignIds || []).forEach((campaignId) => {
    const scopedSelection = parseSpendCampaignSelectionId(campaignId);
    if (!scopedSelection) {
      rawCampaignIds.add(campaignId);
      return;
    }

    const selectionCampaignIds = scopedCampaignIdsBySelectionId.get(scopedSelection.selectionId) || new Set<string>();
    selectionCampaignIds.add(scopedSelection.campaignId);
    scopedCampaignIdsBySelectionId.set(scopedSelection.selectionId, selectionCampaignIds);
  });

  return {
    rawCampaignIds,
    scopedCampaignIdsBySelectionId,
  };
}

function matchesAudienceSpendCampaignFilter(
  campaignId: string,
  selectionId: string | null,
  filter: ReturnType<typeof buildAudienceSpendCampaignFilter>,
) {
  if (filter.rawCampaignIds.size === 0 && filter.scopedCampaignIdsBySelectionId.size === 0) {
    return true;
  }

  if (filter.rawCampaignIds.has(campaignId)) {
    return true;
  }

  if (!selectionId) {
    return false;
  }

  return filter.scopedCampaignIdsBySelectionId.get(selectionId)?.has(campaignId) === true;
}

export async function getDailySpendRows(
  scope: AdPulseTenantScope,
  input: {
    startDate: string;
    endDate: string;
    spendProviders?: SpendProviderSlug[];
    adAccountIds?: string[];
    campaignIds?: string[];
    createConfigIfMissing?: boolean;
    allowReadMaintenance?: boolean;
    /** Leaves out spend without an exchange rate. Only for callers that show the returned warnings. */
    allowMissingRates?: boolean;
  },
  dependencies: DailySpendRowsDependencies,
): Promise<{ currency: string; rows: DailySpendRow[]; sources: SpendSourceMetadata[]; warnings: ReportDataWarning[] }> {
  const resolvedScope = await resolveTenantWorkspaceScope(scope);
  const userId = getTenantUserId(resolvedScope);
  await assertActiveWorkspaceSubscription({ id: resolvedScope.workspaceId, ownerUserId: userId });

  const [config, user] = await Promise.all([
    getReportConfigRecord(resolvedScope, { createIfMissing: input.createConfigIfMissing !== false }),
    prisma.user.findUnique({ where: { id: userId } }),
  ]);
  const reportCurrency = resolveMoneyCurrency((user as typeof user & { preferredCurrency?: string | null })?.preferredCurrency);
  const currentRange = { start: input.startDate, end: input.endDate };

  assertReportRangeWithinLimit(currentRange, 'for the audience growth vs spend view');

  const allAccounts = await dependencies.getRealReportingAccounts(userId, config);
  const reconnectAccounts = await dependencies.loadReconnectAccounts?.(userId, config) || [];
  const allowedPlatforms = new Set((input.spendProviders || []).map((provider) => mapSpendProviderToPlatform(provider)));
  const isRequestedPlatform = (account: DailySpendAccountRecord) => (
    allowedPlatforms.size === 0 || allowedPlatforms.has(platformDbToSlug[account.platformConnection.platform])
  );
  const isRequestedAccount = (account: DailySpendAccountRecord) => !input.adAccountIds?.length || input.adAccountIds.includes(account.id);
  const sourceAccounts = allAccounts.filter(isRequestedPlatform);
  const filteredAccounts = sourceAccounts.filter(isRequestedAccount);
  const scopeWarnings = buildPartialLiveDataWarnings(reconnectAccounts.filter(isRequestedPlatform).filter(isRequestedAccount).map((account) => ({
    accountId: account.externalAccountId,
    accountName: account.name,
    platform: platformDbToSlug[account.platformConnection.platform],
    reason: 'reconnect_required' as const,
  })));

  if (sourceAccounts.length === 0) {
    return {
      currency: reportCurrency,
      rows: [],
      sources: [],
      warnings: scopeWarnings,
    };
  }

  const selectionIdByScopeKey = new Map(sourceAccounts.map((account) => {
    const platform = platformDbToSlug[account.platformConnection.platform];
    return [buildAccountScopeKey({ platform, accountId: normalizePlatformAccountId(platform, account.externalAccountId) }), account.id] as const;
  }));
  const selectedCampaignFilter = buildAudienceSpendCampaignFilter(input.campaignIds);

  const datedConvertedRows = filteredAccounts.length > 0
    ? await (async () => {
        assertKnownReportingCurrencies(filteredAccounts.map((account) => account.currency));

        const timelineRowsResult = await dependencies.loadCampaignTimelineRowsForRange(
          filteredAccounts,
          currentRange,
          'Reconnect your ad platform accounts before using audience growth vs spend',
          {
            ...(allowedPlatforms.size > 0 ? { platforms: Array.from(allowedPlatforms) } : {}),
          },
          { allowReadMaintenance: input.allowReadMaintenance, reportingTimezone: config.timezone },
        );
        const { rates, warnings: rateWarnings } = await dependencies.getRatesForRows(timelineRowsResult.rows, reportCurrency, {
          allowMissing: input.allowMissingRates === true,
          allowRateOutage: input.allowMissingRates === true,
        });
        const convertedRowsResult = convertDatedCampaignRowsSafely(timelineRowsResult.rows, rates, reportCurrency);

        return {
          rows: convertedRowsResult.rows.map(({ date, row }) => ({
            date,
            row,
          })),
          warnings: mergeReportDataWarnings(
            timelineRowsResult.warnings,
            rateWarnings,
            buildMissingFxRateWarnings(convertedRowsResult.missingFxRates),
          ),
        };
      })()
    : { rows: [], warnings: [] as ReportDataWarning[] };
  const filteredDatedRows = input.campaignIds && input.campaignIds.length > 0
    ? datedConvertedRows.rows.filter(({ row }) => {
        const selectionId = selectionIdByScopeKey.get(buildAccountScopeKey({
          platform: row.platform,
          accountId: normalizePlatformAccountId(row.platform, row.accountId),
        })) || null;

        return matchesAudienceSpendCampaignFilter(row.campaignId, selectionId, selectedCampaignFilter);
      })
    : datedConvertedRows.rows;

  const sources = sourceAccounts.map((account) => {
    const platform = platformDbToSlug[account.platformConnection.platform];
    const provider = normalizeSpendProviderFromPlatform(platform);
    const normalizedAccountId = normalizePlatformAccountId(platform, account.externalAccountId);
    const selectionId = selectionIdByScopeKey.get(buildAccountScopeKey({ platform, accountId: normalizedAccountId })) || account.id;
    const campaignsById = new Map<string, { campaignSelectionId: string; campaignId: string; campaignName: string }>();

    datedConvertedRows.rows.forEach(({ row }) => {
      if (row.platform !== platform || normalizePlatformAccountId(row.platform, row.accountId) !== normalizedAccountId) {
        return;
      }

      const campaignSelectionId = buildSpendCampaignSelectionId(selectionId, row.campaignId);

      campaignsById.set(campaignSelectionId, {
        campaignSelectionId,
        campaignId: row.campaignId,
        campaignName: row.campaignName,
      });
    });

    return {
      selectionId,
      provider,
      providerLabel: getSpendProviderLabel(provider),
      sourceId: normalizedAccountId,
      sourceName: account.name,
      campaigns: Array.from(campaignsById.values()).sort((left, right) => left.campaignName.localeCompare(right.campaignName)),
    } satisfies SpendSourceMetadata;
  }).sort((left, right) => left.providerLabel.localeCompare(right.providerLabel) || left.sourceName.localeCompare(right.sourceName));

  return {
    currency: reportCurrency,
    rows: filteredDatedRows.map(({ date, row }) => ({
      date,
      provider: normalizeSpendProviderFromPlatform(row.platform),
      sourceId: normalizePlatformAccountId(row.platform, row.accountId),
      sourceName: row.accountName,
      campaignId: row.campaignId,
      campaignName: row.campaignName,
      amount: row.spend,
      currency: reportCurrency,
      profileVisits: row.instagramProfileVisits ?? null,
    } satisfies DailySpendRow)),
    sources,
    warnings: mergeReportDataWarnings(scopeWarnings, datedConvertedRows.warnings),
  };
}
