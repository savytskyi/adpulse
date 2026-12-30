import type { Prisma } from '../../../generated/prisma/client';
import { scopeTenantValue } from '../../../lib/tenantScopedValue';
import { reportingTimestampFilter, zonedDateString } from '../reportContract/reportCalendar';
import { convertPaymentAmount, MoneyDecimal } from '../money/paymentMoney';
import prisma from '../../../lib/database';
import {
  CANONICAL_ATTRIBUTION_MODEL,
  CANONICAL_ATTRIBUTION_MODEL_VERSION,
  type AttributionModel,
} from '../attribution/attributionModels';
import { splitConvertedAmount } from '../attribution/attributionCredits';
import { AD_PLATFORM_ALIASES } from '../attribution/attributionTouchEvidence';
import { normalizePlatformAccountId } from '../adMetrics/accountIds';
import { buildFxRateLookupKey, type FxRateLookup, type FxRateOptions, type FxRateResolution } from '../money/fxRateService';
import { buildAccountScopeKey, buildCampaignScopeKey } from '../adMetrics/scopeKeys';
import { isSyntheticConnection } from '../syntheticData/syntheticData';
import { completeDailySnapshotWhere } from './reportRunKinds';
import { platformDbToSlug } from '../types';
import type {
  AdPlatformSlug,
  AttributedRevenueReconciliation,
  CampaignReportRow,
  DateRange,
  PerformanceMetricRow,
  ReportDataWarning,
  ReportSummary,
  UnassignedRevenueByReason,
} from '../types';
import { buildMissingFxRateWarnings, buildProvisionalFxRateWarnings } from '../reportContract/reportDataWarnings';
import { metricRatio, type CoverageMetric } from '../reportMetricPolicy';
import { getTenantUserId, getTenantWorkspaceId, type AdPulseTenantScope } from '../workspace/workspaceTenant';

type FxRateReader = {
  getRates(lookups: FxRateLookup[], options?: FxRateOptions): Promise<Map<string, number>>;
};

export type AttributionCreditRecord = {
  date: string;
  hour?: number;
  platform: AdPlatformSlug | null;
  /** Set when the touch itself names an ad account of this workspace. */
  accountId: string | null;
  /** Accounts known to own a campaign with this ID, in the whole workspace and not only in the current filter. */
  ownerAccountIds?: string[];
  /** Accounts of the platform whose campaigns are not known yet, so any of them may own this one too. */
  unverifiedOwnerAccountIds?: string[];
  campaignId: string | null;
  adId?: string | null;
  /** Null when the campaign credit is known but the amount could not be converted. */
  revenue: Prisma.Decimal | number | null;
  unassignedReason?: 'notAttributed';
  /** Only with `withSales`: the payment behind the credit, its weight among the credits of that payment, and the credited touch. */
  sale?: { paymentId: string; weight: string; source: string | null; touchedAt: Date | null };
};

type StoredCredit = {
  source: string | null;
  adPlatform?: string | null;
  adAccountId?: string | null;
  campaignId: string | null;
  adId: string | null;
  share: unknown;
  touchTime?: Date | null;
};

type AttributedConversionRow = Omit<StoredCredit, 'share' | 'adAccountId' | 'adPlatform'> & {
  id: string;
  conversionEvent: { purchase: { id: string; provider: string; externalId: string } | null };
  credits: StoredCredit[];
};

type RowTarget = {
  date?: string;
  row: CampaignReportRow;
};

type HourlyRowTarget = {
  date: string;
  hour: number;
  row: CampaignReportRow;
};

export type UnassignedRevenueEntry = {
  date: string;
  reason: keyof UnassignedRevenueByReason;
  revenue: Prisma.Decimal | number;
  /** The campaign has a row in this report, so that row shows less revenue than it may have earned. */
  concernsReportedCampaign?: boolean;
};

export type AttributedRevenueResult = {
  /** False when the workspace has never had a payment source, so zero would be a guess. */
  available: boolean;
  credits: AttributionCreditRecord[];
  /** Accounts that may own a credited campaign without anyone knowing it yet. See resolveUnverifiedOwners. */
  unverifiedAccounts?: UnverifiedAccount[];
  warnings: ReportDataWarning[];
};

function paymentKey(provider: string, externalId: string) {
  return `${provider.trim().toLowerCase()}:${externalId.trim()}`;
}

function normalizePlatform(value: unknown): AdPlatformSlug | null {
  const normalized = typeof value === 'string' && value.trim()
    ? value.trim().toLowerCase().replace(/[\s-]+/g, '_')
    : null;
  return normalized ? AD_PLATFORM_ALIASES[normalized] || null : null;
}

function platformCampaignKey(input: { platform: string; campaignId: string }) {
  return `${input.platform}:${input.campaignId}`;
}

function applyRevenue<T extends CampaignReportRow | PerformanceMetricRow>(
  row: T, revenue: number, available: boolean, missingCredit: boolean,
): T {
  const attributedRevenue = available && !missingCredit ? revenue : null;
  const partialMetrics: CoverageMetric[] = (row.partialMetrics ?? []).filter((metric) => metric !== 'revenue');
  if (missingCredit) partialMetrics.push('revenue');
  return {
    ...row,
    // Keep provider-reported conversion value separate from attributed revenue.
    ...(row.revenue === null ? {} : { providerConversionValue: row.revenue }),
    revenue: attributedRevenue,
    roas: metricRatio(attributedRevenue, row.spend),
    ...(partialMetrics.length || row.partialMetrics ? { partialMetrics } : {}),
  };
}

/** A campaign can earn revenue on a day it did not deliver. The row carries identity and revenue only. */
function buildRevenueOnlyRow(row: CampaignReportRow): CampaignReportRow {
  return {
    ...row,
    spend: 0,
    impressions: 0,
    clicks: 0,
    ctr: null,
    cpc: null,
    cpm: null,
    conversions: null,
    ...(row.conversionRate === undefined ? {} : { conversionRate: null }),
    cpa: null,
    instagramFollows: null,
    costPerInstagramFollow: null,
    instagramProfileVisits: null,
    costPerInstagramProfileVisit: null,
    revenue: null,
    providerConversionValue: undefined,
    roas: null,
    deltas: {},
  };
}

/** More than one key means nobody can tell which account earned the credit. */
function resolveCampaignScopeKeys(
  credit: Pick<AttributionCreditRecord, 'accountId' | 'ownerAccountIds' | 'unverifiedOwnerAccountIds'>,
  identity: { platform: AdPlatformSlug; campaignId: string },
  reportScopeKeys: Iterable<string> = [],
) {
  if (credit.accountId) return [buildCampaignScopeKey({ ...identity, accountId: credit.accountId })];
  return [...new Set([
    ...reportScopeKeys,
    ...[...(credit.ownerAccountIds || []), ...(credit.unverifiedOwnerAccountIds || [])].map((accountId) => buildCampaignScopeKey({ ...identity, accountId })),
  ])];
}

/**
 * Credits each conversion to its campaign on the conversion day. The campaign is identified across
 * the whole period, so a day without delivery still receives its revenue. Every credit lands on
 * exactly one row or in `unassigned`.
 */
function assignRevenue<T extends { row: CampaignReportRow }>(input: {
  targets: T[];
  credits: AttributionCreditRecord[];
  available: boolean;
  targetSlot: (target: T) => string;
  creditSlot: (credit: AttributionCreditRecord) => string;
  createTarget: (credit: AttributionCreditRecord, row: CampaignReportRow) => T;
}) {
  const templates = new Map<string, CampaignReportRow>();
  const scopeKeysByCampaign = new Map<string, Set<string>>();
  const targets = [...input.targets];
  const targetIndex = new Map<string, number>();
  const revenueByTarget = new Map<number, Prisma.Decimal>();
  const targetsMissingCredit = new Set<number>();
  const unassigned: UnassignedRevenueEntry[] = [];

  targets.forEach((target, index) => {
    const scopeKey = buildCampaignScopeKey(target.row);
    const campaignKey = platformCampaignKey(target.row);
    const slotKey = `${input.targetSlot(target)}|${scopeKey}`;
    templates.set(scopeKey, target.row);
    scopeKeysByCampaign.set(campaignKey, (scopeKeysByCampaign.get(campaignKey) || new Set<string>()).add(scopeKey));
    if (!targetIndex.has(slotKey)) targetIndex.set(slotKey, index);
  });

  const targetForCredit = (credit: AttributionCreditRecord, scopeKey: string) => {
    const template = templates.get(scopeKey);
    if (!template) return undefined;
    const slotKey = `${input.creditSlot(credit)}|${scopeKey}`;
    const existingIndex = targetIndex.get(slotKey);
    if (existingIndex !== undefined) return existingIndex;

    const index = targets.length;
    targets.push(input.createTarget(credit, buildRevenueOnlyRow(template)));
    targetIndex.set(slotKey, index);
    return index;
  };

  input.credits.forEach((credit) => {
    const leaveUnassigned = (reason: UnassignedRevenueEntry['reason'], concernsReportedCampaign = false) => {
      if (credit.revenue === null) return;
      unassigned.push({ date: credit.date, reason, revenue: credit.revenue, ...(concernsReportedCampaign ? { concernsReportedCampaign } : {}) });
    };
    if (credit.unassignedReason) {
      leaveUnassigned(credit.unassignedReason);
      return;
    }
    if (!credit.platform || !credit.campaignId) {
      leaveUnassigned('noCampaign');
      return;
    }

    const identity = { platform: credit.platform, campaignId: credit.campaignId };
    const reportedScopeKeys = scopeKeysByCampaign.get(platformCampaignKey(identity));
    const scopeKeys = resolveCampaignScopeKeys(credit, identity, reportedScopeKeys);
    if (scopeKeys.length > 1) {
      leaveUnassigned('ambiguousCampaign', Boolean(reportedScopeKeys?.size));
      if (credit.revenue === null) {
        for (const scopeKey of scopeKeys) {
          const index = targetForCredit(credit, scopeKey);
          if (index !== undefined) targetsMissingCredit.add(index);
        }
      }
      return;
    }

    const [scopeKey] = scopeKeys;
    const index = scopeKey === undefined ? undefined : targetForCredit(credit, scopeKey);
    if (index === undefined) {
      leaveUnassigned('campaignNotInReport');
      return;
    }
    if (credit.revenue === null) {
      targetsMissingCredit.add(index);
      return;
    }
    revenueByTarget.set(index, new MoneyDecimal(revenueByTarget.get(index) ?? 0).plus(credit.revenue));
  });

  return {
    rows: targets.map((target, index) => ({
      ...target,
      row: applyRevenue(target.row, revenueByTarget.get(index)?.toNumber() ?? 0, input.available, targetsMissingCredit.has(index)),
    })),
    unassigned,
    // Reconcile converted credits separately, including those on rows with an unavailable revenue total.
    assigned: [...revenueByTarget.values()].reduce((sum, revenue) => sum.plus(revenue), new MoneyDecimal(0)).toNumber(),
    assignedIncomplete: targetsMissingCredit.size > 0,
  };
}

export function applyAttributedRevenueToDatedCampaignRows<T extends RowTarget & { date: string }>(
  rows: T[],
  credits: AttributionCreditRecord[],
  available = true,
) {
  return assignRevenue<T>({
    targets: rows,
    credits,
    available,
    targetSlot: (target) => target.date,
    creditSlot: (credit) => credit.date,
    createTarget: (credit, row) => ({ ...rows[0], date: credit.date, row }) as T,
  });
}

export function applyAttributedRevenueToHourlyCampaignRows<T extends HourlyRowTarget & { dayOfWeek: number }>(
  rows: T[],
  credits: AttributionCreditRecord[],
  available = true,
) {
  return assignRevenue<T>({
    targets: rows,
    credits,
    available,
    targetSlot: (target) => `${target.date}:${target.hour}`,
    creditSlot: (credit) => `${credit.date}:${credit.hour}`,
    createTarget: (credit, row) => ({
      ...rows[0],
      date: credit.date,
      dayOfWeek: new Date(`${credit.date}T00:00:00.000Z`).getUTCDay(),
      hour: credit.hour,
      row,
    }) as T,
  });
}

function performanceRowKey(row: PerformanceMetricRow) {
  return `${buildCampaignScopeKey(row)}:${row.entityLevel}:${row.entityId}`;
}

export function applyAttributedRevenueToPerformanceRows(rows: PerformanceMetricRow[], credits: AttributionCreditRecord[], available = true) {
  const rowsByScope = new Map<string, PerformanceMetricRow[]>();
  const scopeKeysByCampaign = new Map<string, Set<string>>();
  const revenueByRowKey = new Map<string, Prisma.Decimal>();
  // Rows whose campaign or ad has revenue that no single row can claim. They are unknown, not zero.
  const unknownRowKeys = new Set<string>();
  const rowsMissingCredit = new Set<string>();

  rows.forEach((row) => {
    const scopeKey = buildCampaignScopeKey(row);
    const campaignKey = platformCampaignKey(row);
    rowsByScope.set(scopeKey, [...(rowsByScope.get(scopeKey) || []), row]);
    scopeKeysByCampaign.set(campaignKey, (scopeKeysByCampaign.get(campaignKey) || new Set<string>()).add(scopeKey));
  });

  credits.forEach((credit) => {
    const { platform, campaignId } = credit;
    if (!platform) return;
    if (!campaignId) {
      // Campaign totals leave this credit unassigned, so the ad cannot claim it either.
      if (credit.adId) {
        rows.filter((row) => row.platform === platform && row.entityId === credit.adId)
          .forEach((row) => (credit.revenue === null ? rowsMissingCredit : unknownRowKeys).add(performanceRowKey(row)));
      }
      return;
    }

    const reportScopeKeys = scopeKeysByCampaign.get(platformCampaignKey({ platform, campaignId }));
    const scopeKeys = resolveCampaignScopeKeys(credit, { platform, campaignId }, reportScopeKeys);
    const candidates = scopeKeys.flatMap((scopeKey) => rowsByScope.get(scopeKey) || []);
    const adRows = credit.adId
      ? candidates.filter((row) => row.entityLevel === 'subcampaign' && row.entityId === credit.adId)
      : [];
    const [target] = adRows.length === 1 ? adRows : candidates.length === 1 ? candidates : [];
    if (scopeKeys.length === 1 && target) {
      const key = performanceRowKey(target);
      if (credit.revenue === null) rowsMissingCredit.add(key);
      else revenueByRowKey.set(key, new MoneyDecimal(revenueByRowKey.get(key) ?? 0).plus(credit.revenue));
    } else {
      candidates.forEach((row) => (credit.revenue === null ? rowsMissingCredit : unknownRowKeys).add(performanceRowKey(row)));
    }
  });

  return rows.map((row) => {
    const rowKey = performanceRowKey(row);
    const revenue = revenueByRowKey.get(rowKey);
    return applyRevenue(row, revenue?.toNumber() ?? 0, available && (revenue !== undefined || !unknownRowKeys.has(rowKey)), rowsMissingCredit.has(rowKey));
  });
}

/** `narrowed` marks an account, platform, campaign or status selection that other campaigns fall outside. */
export function reconcileAttributedRevenue(input: {
  assigned: number;
  assignedIncomplete?: boolean;
  unassigned: UnassignedRevenueEntry[];
  available: boolean;
  narrowed: boolean;
  attributionModel?: AttributionModel;
}): AttributedRevenueReconciliation {
  const base = {
    status: input.available ? 'available' as const : 'unavailable' as const,
    dateBasis: 'conversion_day' as const,
    attributionModel: input.attributionModel || CANONICAL_ATTRIBUTION_MODEL,
    attributionModelVersion: CANONICAL_ATTRIBUTION_MODEL_VERSION,
    ...(input.assignedIncomplete ? { assignedIncomplete: true } : {}),
  };
  if (!input.available) {
    return { ...base, assigned: null, unassigned: null, total: null, unassignedByReason: null };
  }

  const { assigned } = input;
  if (input.narrowed) {
    return { ...base, assigned, unassigned: null, total: null, unassignedByReason: null };
  }

  const byReason: Required<UnassignedRevenueByReason> = { noCampaign: 0, campaignNotInReport: 0, ambiguousCampaign: 0, notAttributed: 0 };
  input.unassigned.forEach(({ reason, revenue }) => {
    byReason[reason] = new MoneyDecimal(byReason[reason]).plus(revenue).toNumber();
  });
  const unassigned = sumUnassignedRevenue(input.unassigned);
  return { ...base, assigned, unassigned, total: new MoneyDecimal(assigned).plus(unassigned).toNumber(), unassignedByReason: byReason };
}

/**
 * A filtered report has no unassigned total, so a sale that several accounts may have earned would disappear without a
 * word and the campaign would look like it earned nothing.
 */
export function buildAmbiguousRevenueWarnings(unassigned: UnassignedRevenueEntry[], narrowed: boolean): ReportDataWarning[] {
  if (!narrowed || !unassigned.some(({ reason, concernsReportedCampaign }) => reason === 'ambiguousCampaign' && concernsReportedCampaign)) return [];
  return [{
    code: 'attribution_incomplete',
    message: 'Some attributed revenue is left out of these campaigns, because more than one ad account may own the campaign that earned it.',
    affectedAccounts: [],
    affects: 'revenue',
  }];
}

/** A period without campaign rows still has a known attributed revenue of zero when attribution is available. */
export function withKnownRevenue(summary: ReportSummary, attribution: Pick<AttributedRevenueReconciliation, 'status'>): ReportSummary {
  return attribution.status === 'available' && summary.revenue === null && !summary.partialMetrics?.includes('revenue') ? { ...summary, revenue: 0 } : summary;
}

export function sumUnassignedRevenue(entries: UnassignedRevenueEntry[]) {
  return entries.reduce((sum, entry) => sum.plus(entry.revenue), new MoneyDecimal(0)).toNumber();
}

async function hasPaymentSource(userId: string, workspaceId: string) {
  const [integration, payment] = await Promise.all([
    prisma.paymentIntegration.findFirst({
      where: { userId, workspaceId, status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] } },
      select: { id: true },
    }),
    prisma.paymentRecord.findFirst({ where: { userId, workspaceId }, select: { id: true } }),
  ]);
  return Boolean(integration || payment);
}

/** Finds every account of the workspace that has ever reported these campaign IDs. */
async function loadCampaignOwners(workspaceId: string, campaignIds: string[]) {
  const owners = new Map<string, Set<string>>();
  for (let offset = 0; offset < campaignIds.length; offset += 1_000) {
    const ids = campaignIds.slice(offset, offset + 1_000);
    const [dailyRows, savedRows] = await Promise.all([
      prisma.adPulseDailyAdMetric.groupBy({
        by: ['platform', 'externalAccountId', 'entityId'],
        where: { workspaceId, entityType: 'CAMPAIGN', entityId: { in: ids } },
      }),
      prisma.reportCampaignRow.groupBy({
        by: ['platform', 'accountId', 'campaignId'],
        where: { workspaceId, campaignId: { in: ids } },
      }),
    ]);
    for (const row of dailyRows) addOwner(platformDbToSlug[row.platform], row.entityId, row.externalAccountId);
    for (const row of savedRows) addOwner(platformDbToSlug[row.platform], row.campaignId, row.accountId);
  }
  function addOwner(platform: AdPlatformSlug, campaignId: string, accountId: string) {
    const key = platformCampaignKey({ platform, campaignId });
    const accounts = owners.get(key) ?? new Set<string>();
    accounts.add(normalizePlatformAccountId(platform, accountId));
    owners.set(key, accounts);
  }
  return owners;
}

type UnverifiedAccount = { platform: AdPlatformSlug; accountId: string; accountName: string };

/**
 * Selected accounts whose campaign list is still unknown: neither the first history sync nor a complete daily snapshot
 * has covered them. A campaign ID cannot be tied to another account while one of them may own it as well.
 */
async function loadUnverifiedAccounts(workspaceId: string, platforms: Set<AdPlatformSlug>): Promise<UnverifiedAccount[]> {
  if (platforms.size === 0) return [];
  const accounts = (await prisma.adAccount.findMany({
    where: { workspaceId, isSelected: true, status: 'ACTIVE', platformConnection: { status: { not: 'DISCONNECTED' } } },
    select: {
      id: true, externalAccountId: true, name: true, createdAt: true,
      platformConnection: { select: { platform: true, metadata: true } },
    },
  })).filter(({ platformConnection }) => (
    platforms.has(platformDbToSlug[platformConnection.platform]) && !isSyntheticConnection(platformConnection)
  ));
  // With a single account on the platform there is nobody else to confuse it with.
  const countByPlatform = new Map<string, number>();
  accounts.forEach(({ platformConnection: { platform } }) => countByPlatform.set(platform, (countByPlatform.get(platform) || 0) + 1));
  const candidates = accounts.filter(({ platformConnection: { platform } }) => (countByPlatform.get(platform) || 0) > 1);
  if (candidates.length === 0) return [];

  const keyOf = (account: (typeof candidates)[number]) => buildAccountScopeKey({
    platform: platformDbToSlug[account.platformConnection.platform], accountId: account.externalAccountId,
  });
  const [syncStates, snapshots] = await Promise.all([
    prisma.adPulseDailySyncState.findMany({
      where: { workspaceId, sourceType: 'ADS', accountId: { in: candidates.map(({ id }) => id) } },
      select: { accountId: true, lastSyncedDate: true },
    }),
    prisma.reportRun.findMany({
      where: { workspaceId, ...completeDailySnapshotWhere, accountScopeKeys: { hasSome: candidates.map(keyOf) } },
      distinct: ['accountScopeKeys'],
      select: { accountScopeKeys: true },
    }),
  ]);
  const covered = new Set(snapshots.flatMap(({ accountScopeKeys }) => accountScopeKeys));
  const syncedThrough = new Map(syncStates.map(({ accountId, lastSyncedDate }) => [accountId, lastSyncedDate]));
  return candidates.filter((account) => {
    // The first sync works forward from the oldest day. It is complete once it reaches the days before the connection.
    const through = syncedThrough.get(account.id);
    const isSynced = through && through.getTime() >= account.createdAt.getTime() - 2 * 86_400_000;
    return !isSynced && !covered.has(keyOf(account));
  }).map((account) => {
    const platform = platformDbToSlug[account.platformConnection.platform];
    return { platform, accountId: normalizePlatformAccountId(platform, account.externalAccountId), accountName: account.name };
  });
}

/**
 * An account that this report has just read shows its campaigns, so it is no longer unknown. For the others the credit
 * stays unassigned, and the warning names the account that has to finish its first sync.
 */
export function resolveUnverifiedOwners(
  attributed: Pick<AttributedRevenueResult, 'credits' | 'unverifiedAccounts'>,
  reportAccounts: Array<{ externalAccountId: string; platformConnection: { platform: keyof typeof platformDbToSlug } }>,
  reportWarnings: ReportDataWarning[],
): { credits: AttributionCreditRecord[]; warnings: ReportDataWarning[] } {
  if (!attributed.unverifiedAccounts?.length) return { credits: attributed.credits, warnings: [] };
  const keyOf = (platform: AdPlatformSlug, accountId: string) => `${platform}:${normalizePlatformAccountId(platform, accountId)}`;
  const failed = new Set(reportWarnings
    .filter(({ code }) => code === 'partial_live_data' || code === 'scope_unavailable')
    .flatMap(({ affectedAccounts }) => affectedAccounts.map(({ platform, accountId }) => keyOf(platform, accountId))));
  const read = new Set(reportAccounts
    .map((account) => keyOf(platformDbToSlug[account.platformConnection.platform], account.externalAccountId))
    .filter((key) => !failed.has(key)));
  const unread = attributed.unverifiedAccounts.filter(({ platform, accountId }) => !read.has(keyOf(platform, accountId)));
  const unreadIdsByPlatform = new Map<AdPlatformSlug, string[]>();
  for (const { platform, accountId } of unread) {
    const ids = unreadIdsByPlatform.get(platform) ?? [];
    ids.push(accountId);
    unreadIdsByPlatform.set(platform, ids);
  }
  let affectedCredits = 0;
  const affectedPlatforms = new Set<AdPlatformSlug>();
  const credits = attributed.credits.map((credit) => {
    if (credit.accountId || !credit.platform || !credit.campaignId) return credit;
    const accountIds = unreadIdsByPlatform.get(credit.platform) ?? [];
    if (accountIds.length === 0) return credit;
    affectedCredits += 1;
    affectedPlatforms.add(credit.platform);
    return { ...credit, unverifiedOwnerAccountIds: accountIds };
  });
  if (affectedCredits === 0) return { credits, warnings: [] };
  const affected = unread.filter(({ platform }) => affectedPlatforms.has(platform));
  return {
    credits,
    warnings: [{
      code: 'attribution_incomplete',
      message: `Some attributed revenue has no campaign yet, because the campaigns of ${affected.map(({ accountName }) => accountName).sort().join(', ')} are not known. It is assigned after the first sync of ${affected.length === 1 ? 'that account' : 'those accounts'}.`,
      affectedAccounts: affected.map((account) => ({ ...account, reason: 'incomplete_retrieval' as const })),
      affects: 'revenue',
    }],
  };
}

/** Touches name an account by its external or internal ID. Free text that matches no account of the workspace is ignored. */
async function loadAccountResolver(workspaceId: string) {
  const accounts = await prisma.adAccount.findMany({
    where: { workspaceId },
    select: { id: true, externalAccountId: true, platformConnection: { select: { platform: true } } },
  });
  const byInternalId = new Map<string, { accountId: string; order: number }>();
  const byExternalId = new Map<string, { accountId: string; order: number }>();
  const key = (platform: AdPlatformSlug, id: string) => JSON.stringify([platform, id]);
  accounts.forEach((account, order) => {
    const platform = platformDbToSlug[account.platformConnection.platform];
    const accountId = normalizePlatformAccountId(platform, account.externalAccountId);
    byInternalId.set(key(platform, account.id), { accountId, order });
    const externalKey = key(platform, accountId);
    if (!byExternalId.has(externalKey)) byExternalId.set(externalKey, { accountId, order });
  });
  return (platform: AdPlatformSlug | null, value: string | null | undefined) => {
    if (!platform || !value) return null;
    const internal = byInternalId.get(key(platform, value));
    const external = byExternalId.get(key(platform, normalizePlatformAccountId(platform, value)));
    if (internal && (!external || internal.order < external.order)) return internal.accountId;
    return external?.accountId ?? null;
  };
}

function buildIncompleteAttributionWarnings(count: number): ReportDataWarning[] {
  return count === 0 ? [] : [{
    code: 'attribution_incomplete',
    message: `${count} ${count === 1 ? 'sale has' : 'sales have'} not been processed with attribution ${CANONICAL_ATTRIBUTION_MODEL_VERSION} yet. Their revenue is shown as unassigned.`,
    affectedAccounts: [],
  }];
}

/**
 * Every payment in the period becomes one or more credits that add up to it. A payment without a result from the
 * requested version is an explicit unassigned credit, never a missing amount or a value from another version.
 */
export async function loadAttributedRevenueCredits(input: {
  scope: AdPulseTenantScope;
  range: DateRange;
  /** Reads these payments instead of those in `range`, for example the older sales behind the refunds of a period. */
  paymentIds?: string[];
  /** Names the payment behind each credit, for amounts that follow the split of their sale. Not with `aggregation`. */
  withSales?: boolean;
  timezone?: string;
  targetCurrency: string;
  fxRateService: FxRateReader;
  allowRateOutage?: boolean;
  attributionModel?: AttributionModel;
  aggregation?: 'day' | 'hour' | 'entity';
  /** Only for repairing a saved run, which keeps the version it was made with. */
  attributionModelVersion?: string;
}): Promise<AttributedRevenueResult> {
  const userId = getTenantUserId(input.scope);
  const workspaceId = getTenantWorkspaceId(input.scope);
  const timezone = input.timezone || 'UTC';
  const localHour = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' });
  const interval = reportingTimestampFilter(input.range, timezone);
  const aggregated = new Map<string, AttributionCreditRecord>();
  const individual: AttributionCreditRecord[] = [];
  const campaignIds = new Set<string>();
  const unverifiedPlatforms = new Set<AdPlatformSlug>();
  const incompletePurchases = new Set<string>();
  const missingFxRates = new Map<string, Parameters<typeof buildMissingFxRateWarnings>[0][number]>();
  const provisional: FxRateResolution[] = [];
  const rates = new Map<string, number>();
  let resolveAccount: Awaited<ReturnType<typeof loadAccountResolver>> | undefined;
  let last: { id: string; occurredAt: Date } | undefined;
  const batchSize = 1_000;

  function addCredit(credit: AttributionCreditRecord) {
    if (credit.platform && credit.campaignId) campaignIds.add(credit.campaignId);
    if (!input.aggregation) {
      individual.push(credit);
      return;
    }
    const key = JSON.stringify([
      credit.date, credit.hour, credit.platform, credit.accountId, credit.campaignId, credit.adId,
      credit.unassignedReason, credit.revenue === null,
    ]);
    const previous = aggregated.get(key);
    if (previous && credit.revenue !== null) {
      previous.revenue = new MoneyDecimal(previous.revenue ?? 0).plus(credit.revenue);
    } else if (!previous) {
      aggregated.set(key, credit);
    }
  }

  for (;;) {
    const payments = await prisma.paymentRecord.findMany({
      where: {
        userId, workspaceId,
        ...(input.paymentIds ? { id: { in: input.paymentIds } } : {}),
        occurredAt: input.paymentIds ? (last && { gte: last.occurredAt }) : last ? { ...interval, gte: last.occurredAt } : interval,
        ...(last ? { OR: [{ occurredAt: { gt: last.occurredAt } }, { id: { gt: last.id } }] } : {}),
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: batchSize,
      select: {
        id: true, provider: true, shopifyPurchaseId: true, shopifyRedactedAt: true,
        externalPaymentId: true, amount: true, currency: true, occurredAt: true,
      },
    });
    if (payments.length === 0) {
      if (!last) return { available: await hasPaymentSource(userId, workspaceId), credits: [], warnings: [] };
      break;
    }
    const purchaseIds = payments.flatMap(({ shopifyPurchaseId, shopifyRedactedAt }) => shopifyPurchaseId && !shopifyRedactedAt ? [shopifyPurchaseId] : []);
    const scopedIds = new Map<string, string>();
    const externalIds = new Set<string>();
    for (const { shopifyPurchaseId, externalPaymentId } of payments) {
      if (shopifyPurchaseId) continue;
      const scopedId = scopedIds.get(externalPaymentId) ?? scopeTenantValue(userId, externalPaymentId);
      scopedIds.set(externalPaymentId, scopedId);
      externalIds.add(externalPaymentId);
      externalIds.add(scopedId);
    }
    const purchaseFilter = purchaseIds.length
      ? { OR: [{ id: { in: purchaseIds } }, { externalId: { in: [...externalIds] } }] }
      : { externalId: { in: [...externalIds] } };
    const conversions = await prisma.attributedConversion.findMany({
      where: {
        projectId: userId,
        workspaceId,
        attributionModel: input.attributionModel || CANONICAL_ATTRIBUTION_MODEL,
        attributionModelVersion: input.attributionModelVersion || CANONICAL_ATTRIBUTION_MODEL_VERSION,
        conversionEvent: { purchase: purchaseFilter },
      },
      select: {
        id: true,
        source: true,
        campaignId: true,
        adId: true,
        conversionEvent: { select: { purchase: { select: { id: true, provider: true, externalId: true } } } },
        credits: {
          select: { source: true, adPlatform: true, adAccountId: true, campaignId: true, adId: true, share: true, touchTime: true },
          orderBy: { position: 'asc' },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    // The first result wins if one payment was ever recorded as two purchases, so it is never counted twice.
    const conversionByPayment = new Map<string, AttributedConversionRow>();
    const conversionByPurchase = new Map<string, AttributedConversionRow>();
    conversions.forEach((conversion) => {
      const purchase = conversion.conversionEvent.purchase;
      if (!purchase) return;
      conversionByPurchase.set(purchase.id, conversion);
      const key = paymentKey(purchase.provider, purchase.externalId);
      if (!conversionByPayment.has(key)) conversionByPayment.set(key, conversion);
    });
    const pendingPurchaseIds = new Set<string>();
    const pendingPaymentKeys = new Set<string>();
    const pendingExternalIds = new Set<string>();
    const lookups = new Map<string, FxRateLookup>();
    const sales = payments.map((payment) => {
      const { provider, externalPaymentId, shopifyPurchaseId, shopifyRedactedAt } = payment;
      const scopedId = scopedIds.get(externalPaymentId) ?? externalPaymentId;
      const conversion = shopifyRedactedAt ? undefined : shopifyPurchaseId
        ? conversionByPurchase.get(shopifyPurchaseId)
        : conversionByPayment.get(paymentKey(provider, externalPaymentId))
          || conversionByPayment.get(paymentKey(provider, scopedId));
      if (!conversion && !shopifyRedactedAt) {
        if (shopifyPurchaseId) pendingPurchaseIds.add(shopifyPurchaseId);
        else {
          for (const id of [externalPaymentId, scopedId]) {
            pendingExternalIds.add(id);
            pendingPaymentKeys.add(paymentKey(provider, id));
          }
        }
      }
      const currency = payment.currency.trim().toUpperCase();
      const lookup = { date: payment.occurredAt.toISOString().slice(0, 10), baseCurrency: currency, quoteCurrency: input.targetCurrency };
      const rateKey = buildFxRateLookupKey(lookup);
      if (!rates.has(rateKey)) lookups.set(rateKey, lookup);
      const credits: StoredCredit[] | null = conversion ? (conversion.credits.length > 0 ? conversion.credits : [{
        source: conversion.source, campaignId: conversion.campaignId, adId: conversion.adId, share: 1,
      }]) : null;
      return {
        payment,
        rateKey,
        lookup,
        // Results from v1 and seed data have no credit rows. Their header is the single credit.
        credits,
      };
    });

    const [unprocessedPurchases, batchRates] = await Promise.all([
      pendingPurchaseIds.size === 0 && pendingExternalIds.size === 0 ? [] : prisma.adPulsePurchase.findMany({
        where: {
          workspaceId,
          OR: [{ tenantId: userId }, { userId }],
          AND: [{ OR: [
            { id: { in: [...pendingPurchaseIds] } },
            { externalId: { in: [...pendingExternalIds] } },
          ] }],
        },
        select: { id: true, provider: true, externalId: true },
      }),
      lookups.size === 0 ? new Map<string, number>() : input.fxRateService.getRates([...lookups.values()], {
        allowMissing: true, allowOutage: input.allowRateOutage, onProvisional: (resolution) => provisional.push(resolution),
      }),
    ]);
    for (const key of lookups.keys()) rates.set(key, batchRates.get(key) ?? NaN);
    for (const { id, provider, externalId } of unprocessedPurchases) {
      const key = paymentKey(provider, externalId);
      if (pendingPurchaseIds.has(id) || pendingPaymentKeys.has(key)) incompletePurchases.add(key);
    }

    if (!resolveAccount && sales.some(({ credits }) => credits?.some(({ adAccountId }) => adAccountId))) {
      resolveAccount = await loadAccountResolver(workspaceId);
    }
    for (const { payment, credits, lookup, rateKey } of sales) {
      const rate = lookup.baseCurrency === input.targetCurrency ? 1 : rates.get(rateKey) ?? NaN;
      const hasRate = Number.isFinite(rate) && rate > 0;
      if (!hasRate) {
        missingFxRates.set(rateKey, { date: lookup.date, sourceCurrency: lookup.baseCurrency, targetCurrency: input.targetCurrency });
      }

      const total = hasRate ? convertPaymentAmount(payment.amount, rate) : null;
      const slot = {
        date: input.aggregation === 'entity' ? '' : zonedDateString(payment.occurredAt, timezone),
        ...(!input.aggregation || input.aggregation === 'hour' ? { hour: Number(localHour.format(payment.occurredAt)) } : {}),
      };
      const sale = (weight: string, credit?: StoredCredit) => (input.withSales
        ? { sale: { paymentId: payment.id, weight, source: credit?.source ?? null, touchedAt: credit?.touchTime ?? null } } : {});
      if (!credits) {
        addCredit({ ...slot, platform: null, accountId: null, campaignId: null, adId: null, revenue: total, unassignedReason: 'notAttributed', ...sale('1') });
        continue;
      }

      // Convert once, then allocate precise credits before campaign aggregation.
      const weights = credits.map(({ share }) => input.attributionModel === 'linear' ? '1' : String(share));
      const amounts = total === null ? [] : splitConvertedAmount(total, weights);
      credits.forEach((credit, index) => {
        const platform = normalizePlatform(credit.adPlatform || credit.source);
        const campaignId = credit.campaignId?.trim() || null;
        if (platform && campaignId && !credit.adAccountId) unverifiedPlatforms.add(platform);
        addCredit({
          ...slot, platform, campaignId,
          accountId: resolveAccount?.(platform, credit.adAccountId) ?? null,
          adId: !input.aggregation || input.aggregation === 'entity' ? credit.adId?.trim() || null : null,
          revenue: amounts[index] ?? null,
          ...sale(weights[index] ?? '0', credit),
        });
      });
    }
    if (payments.length < batchSize) break;
    last = payments.at(-1);
  }

  const [owners, unverifiedAccounts] = await Promise.all([
    loadCampaignOwners(workspaceId, [...campaignIds]),
    loadUnverifiedAccounts(workspaceId, unverifiedPlatforms),
  ]);
  const credits = input.aggregation ? [...aggregated.values()] : individual;
  for (const credit of credits) {
    if (!credit.platform || !credit.campaignId) continue;
    const matchingOwners = owners.get(platformCampaignKey({ platform: credit.platform, campaignId: credit.campaignId }));
    if (matchingOwners?.size) credit.ownerAccountIds = [...matchingOwners];
  }
  return {
    available: true,
    unverifiedAccounts,
    credits,
    warnings: [
      ...buildIncompleteAttributionWarnings(incompletePurchases.size),
      ...buildMissingFxRateWarnings([...missingFxRates.values()], 'attributed revenue was'),
      ...buildProvisionalFxRateWarnings(provisional),
    ],
  };
}
