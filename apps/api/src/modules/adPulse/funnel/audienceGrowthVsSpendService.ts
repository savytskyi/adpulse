import { audienceMovementSourceKey, buildAudienceMovementDays, summarizeAudienceMovementStatus, toAudienceMovementObservation } from '../audienceMovementPolicy';
import type { PaymentsReportResponse } from '../payments/paymentTypes';
import { isCompletePaymentCoverage } from '../payments/paymentCoverage';
import { MoneyDecimal } from '../money/paymentMoney';
import { BadRequestError } from '../../../middleware/errorHandler';
import { logger } from '../../../lib/logger';
import { ReportDataReader } from '../reportData/reportDataReader';
import { SocialAudienceService } from '../socialAudience/socialAudienceService';
import {
  listDateRangeDays,
  parseSpendCampaignSelectionId,
  type AudienceGrowthVsSpendResponse,
  type AudienceScopeMode,
  mapSpendProviderToPlatform,
  type AudienceGrowthVsSpendSeries,
  type AudienceMetricMode,
  type AudienceProviderSlug,
  type DailyAudienceRow,
  type DailySpendRow,
  type SpendProviderSlug,
  type AudienceSourceMetadata,
  type SpendSourceMetadata,
} from '../socialAudienceTypes';
import { TelegramTrackingService } from '../telegram/telegramTrackingService';
import { PaymentReportingService } from '../payments/paymentReportingService';
import { buildMissingFxRateWarnings, mergeReportDataWarnings } from '../reportContract/reportDataWarnings';
import { accountsMissingAdMetrics, hasMissingAdMetrics } from '../reportContract/reportProvenance';
import { buildAccountScopeKey } from '../adMetrics/scopeKeys';
import type { DailyPaymentRow, PaymentProviderSlug, PaymentSourceMetadata } from '../payments/paymentTypes';
import type { CrossFunnelSummary } from './crossFunnelTypes';
import { buildPaybackSignal, type PaybackAttributionQuality, type PaybackSignalDailyInput } from './paybackSignal';
import { type AdPulseTenantScope, getTenantUserId } from '../workspace/workspaceTenant';

type AudienceGrowthVsSpendInput = {
  dateFrom: string;
  dateTo: string;
  spendProviders?: SpendProviderSlug[];
  adAccountIds?: string[];
  campaignIds?: string[];
  audienceProviders?: AudienceProviderSlug[];
  audienceSourceIds?: string[];
  audienceScopeMode?: AudienceScopeMode;
  paymentProviders?: PaymentProviderSlug[];
  audienceMetric?: AudienceMetricMode;
  groupBy?: 'day';
  aggregateSpend?: boolean;
  aggregateAudience?: boolean;
  createConfigIfMissing?: boolean;
  allowReadMaintenance?: boolean;
};

type AudienceGrowthCrossFunnelReader = {
  getSummary(scope: AdPulseTenantScope, input: {
    range: { start: string; end: string };
    targetCurrency: string;
    timezone?: string;
    selectedAudienceSources?: AudienceSourceMetadata[];
    paymentProviders?: PaymentProviderSlug[];
  }): Promise<CrossFunnelSummary>;
};

function buildSpendSeriesKey(row: Pick<DailySpendRow, 'provider' | 'sourceId'>, aggregate: boolean) {
  return aggregate ? 'spend_total' : `spend:${row.provider}:${row.sourceId}`;
}

function normalizeAudienceSourceUsername(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.replace(/^@+/, '') || null : null;
}

function readAudienceSourceUsername(source: AudienceSourceMetadata) {
  const metadataUsername = normalizeAudienceSourceUsername(source.metadata?.username);
  if (metadataUsername) {
    return metadataUsername;
  }

  const name = source.sourceName.trim();
  if (name.startsWith('@') || /^[ru]\//i.test(name)) {
    return normalizeAudienceSourceUsername(name);
  }

  return null;
}

function buildPaymentSeriesKey(row: Pick<DailyPaymentRow, 'provider' | 'sourceId'>, aggregate: boolean) {
  return aggregate ? 'payments_total' : `payments:${row.provider}:${row.sourceId}`;
}

function spendSourceKey(source: SpendSourceMetadata) {
  return buildAccountScopeKey({ platform: mapSpendProviderToPlatform(source.provider), accountId: source.sourceId });
}

/** `unreadAccountKeys`: accounts whose spend could not be read. Their missing days are unknown, not zero. */
function buildSpendSeriesDefinitions(dates: string[], sources: SpendSourceMetadata[], rows: DailySpendRow[], aggregate: boolean, unreadAccountKeys: Set<string>): AudienceGrowthVsSpendSeries[] {
  if (aggregate) {
    if (sources.length === 0) {
      return [];
    }

    const isUnread = rows.length === 0 && sources.some((source) => unreadAccountKeys.has(spendSourceKey(source)));
    const totalsByDate = new Map(dates.map((date) => [date, 0]));
    rows.forEach((row) => {
      totalsByDate.set(row.date, (totalsByDate.get(row.date) || 0) + row.amount);
    });

    return [{
      key: 'spend_total',
      label: 'Ad spend',
      type: 'spend',
      data: dates.map((date) => ({ date, value: isUnread ? null : totalsByDate.get(date) || 0 })),
    }];
  }

  const totalsBySeries = new Map<string, Map<string, number>>();
  sources.forEach((source) => {
    totalsBySeries.set(`spend:${source.provider}:${source.sourceId}`, new Map(dates.map((date) => [date, 0])));
  });

  rows.forEach((row) => {
    const seriesKey = buildSpendSeriesKey(row, false);
    const totalsByDate = totalsBySeries.get(seriesKey);
    if (!totalsByDate) {
      return;
    }

    totalsByDate.set(row.date, (totalsByDate.get(row.date) || 0) + row.amount);
  });

  return sources.map((source) => {
    const seriesKey = `spend:${source.provider}:${source.sourceId}`;
    const totalsByDate = totalsBySeries.get(seriesKey) || new Map<string, number>();
    const isUnread = unreadAccountKeys.has(spendSourceKey(source)) && !rows.some((row) => buildSpendSeriesKey(row, false) === seriesKey);

    return {
      key: seriesKey,
      label: `${source.providerLabel} · ${source.sourceName}`,
      type: 'spend',
      provider: source.provider,
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      data: dates.map((date) => ({ date, value: isUnread ? null : totalsByDate.get(date) || 0 })),
    } satisfies AudienceGrowthVsSpendSeries;
  });
}

function buildAudienceSeriesDefinitions(
  dates: string[],
  selectedSources: AudienceSourceMetadata[],
  rows: DailyAudienceRow[],
  aggregate: boolean,
  audienceMetric: AudienceMetricMode,
): AudienceGrowthVsSpendSeries[] {
  if (!selectedSources.length) return [];

  const observations = rows.map(toAudienceMovementObservation);
  const groups = aggregate ? [selectedSources] : selectedSources.map((source) => [source]);
  return groups.map((sources) => {
    const source = sources.length === 1 ? sources[0] : null;
    const sourceUsername = source && readAudienceSourceUsername(source);
    const days = buildAudienceMovementDays(observations, dates, new Map(sources.map((item) => [audienceMovementSourceKey(item), item.provider])));
    return {
      key: aggregate ? 'audience_total' : `audience:${audienceMovementSourceKey(sources[0])}`,
      label: !aggregate && source ? `${source.providerLabel} · ${source.sourceName}` : audienceMetric === 'total' ? 'Ending audience' : 'New audience',
      type: 'audience_growth',
      ...(source ? { provider: source.provider, sourceId: source.sourceId, sourceName: source.sourceName } : {}),
      ...(sourceUsername ? { sourceUsername } : {}),
      data: days.map((day) => ({
        date: day.date,
        value: audienceMetric === 'total' ? day.endingAudience : day.newAudience,
        newAudience: day.newAudience,
        audienceLoss: day.audienceLoss,
        audienceGrowth: day.netAudienceChange,
        audienceSize: day.endingAudience,
        movementStatus: day.status,
      })),
    };
  });
}

function buildPaymentSeriesDefinitions(
  dates: string[],
  paymentSources: PaymentSourceMetadata[],
  rows: DailyPaymentRow[],
  aggregate: boolean,
  dayAvailability?: PaymentsReportResponse['dayAvailability'],
): AudienceGrowthVsSpendSeries[] {
  const coverage = new Map(dayAvailability?.map(({ date, availability }) => [date, availability]));
  if (aggregate) {
    if (paymentSources.length === 0 && !dayAvailability?.some(({ availability }) => availability.data !== 'unavailable')) {
      return [];
    }

    const totalsByDate = new Map(dates.map((date) => [date, 0]));
    rows.forEach((row) => {
      totalsByDate.set(row.date, new MoneyDecimal(totalsByDate.get(row.date) ?? 0).plus(row.netAmount).toNumber());
    });

    return [{
      key: 'payments_total',
      label: 'Payments received',
      type: 'payments',
      data: dates.map((date) => ({ date, value: coverage.get(date)?.data === 'unavailable' ? null : totalsByDate.get(date) ?? 0 })),
    }];
  }

  const totalsBySeries = new Map<string, Map<string, number>>();
  paymentSources.forEach((source) => {
    totalsBySeries.set(`payments:${source.provider}:${source.sourceId}`, new Map(dates.map((date) => [date, 0])));
  });

  rows.forEach((row) => {
    const seriesKey = buildPaymentSeriesKey(row, false);
    const totalsByDate = totalsBySeries.get(seriesKey);
    if (!totalsByDate) {
      return;
    }

    totalsByDate.set(row.date, new MoneyDecimal(totalsByDate.get(row.date) ?? 0).plus(row.netAmount).toNumber());
  });

  return paymentSources.map((source) => {
    const seriesKey = `payments:${source.provider}:${source.sourceId}`;
    const totalsByDate = totalsBySeries.get(seriesKey) || new Map<string, number>();

    return {
      key: seriesKey,
      label: `${source.providerLabel} · ${source.sourceName}`,
      type: 'payments',
      provider: source.provider,
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      data: dates.map((date) => ({ date, value: totalsByDate.get(date) || 0 })),
    } satisfies AudienceGrowthVsSpendSeries;
  });
}

function resolvePaybackAttributionQuality(crossFunnel: CrossFunnelSummary | null): PaybackAttributionQuality {
  switch (crossFunnel?.confidence) {
    case 'direct':
      return 'strong';
    case 'probable':
      return 'partial';
    case 'directional':
      return 'weak';
    default:
      return 'none';
  }
}

function createPaybackDailyBucket(date: string): PaybackSignalDailyInput {
  return {
    date,
    adSpend: 0,
    profileVisits: 0,
    paymentsCount: null,
    grossRevenue: 0,
    refunds: 0,
    netRevenue: 0,
  };
}

function buildPaybackDailyRows(input: {
  dateFrom: string;
  dateTo: string;
  spendRows: DailySpendRow[];
  movement: ReturnType<typeof buildAudienceMovementDays>;
  dayAvailability?: PaymentsReportResponse['dayAvailability'];
  paymentRows: DailyPaymentRow[];
}) {
  const rowsByDate = new Map(listDateRangeDays({ start: input.dateFrom, end: input.dateTo }).map((date) => [date, createPaybackDailyBucket(date)]));

  input.spendRows.forEach((row) => {
    const bucket = rowsByDate.get(row.date);
    if (!bucket) {
      return;
    }

    bucket.adSpend = (bucket.adSpend || 0) + row.amount;
    bucket.profileVisits = (bucket.profileVisits || 0) + (row.profileVisits || 0);
  });

  const availabilityByDate = new Map(input.dayAvailability?.map(({ date, availability }) => [date, availability]));
  for (const day of input.movement) {
    const bucket = rowsByDate.get(day.date);
    if (!bucket) continue;
    bucket.newAudience = day.newAudience;
    bucket.audienceLoss = day.audienceLoss;
    bucket.netAudienceChange = day.netAudienceChange;
    if (availabilityByDate.get(day.date)?.data === 'available') bucket.paymentsCount = 0;
  }

  input.paymentRows.forEach((row) => {
    const bucket = rowsByDate.get(row.date);
    if (!bucket) {
      return;
    }

    bucket.paymentsCount = (bucket.paymentsCount || 0) + row.paymentCount;
    bucket.grossRevenue = new MoneyDecimal(bucket.grossRevenue ?? 0).plus(row.grossAmount).toNumber();
    bucket.refunds = new MoneyDecimal(bucket.refunds ?? 0).plus(row.refundAmount).toNumber();
    bucket.netRevenue = new MoneyDecimal(bucket.netRevenue ?? 0).plus(row.netAmount).toNumber();
  });

  return Array.from(rowsByDate.values());
}

function hasPaymentData(rows: DailyPaymentRow[]) {
  return rows.some((row) => row.paymentCount > 0 || row.refundCount > 0 || row.grossAmount !== 0 || row.refundAmount !== 0 || row.netAmount !== 0);
}

function readMetadataRecord(metadata: Record<string, unknown> | null | undefined) {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata
    : null;
}

function readMetadataStringList(metadata: Record<string, unknown> | null | undefined, keys: string[]) {
  const record = readMetadataRecord(metadata);
  if (!record) {
    return [];
  }

  return keys.flatMap((key) => {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return [value.trim()];
    }

    if (Array.isArray(value)) {
      return value.flatMap((entry) => (typeof entry === 'string' && entry.trim() ? [entry.trim()] : []));
    }

    return [];
  });
}

function buildSelectedCampaignIdSets(selectedCampaignIds: string[]) {
  const exactCampaignIds = new Set(selectedCampaignIds);
  const rawCampaignIds = new Set(selectedCampaignIds.map((campaignId) => parseSpendCampaignSelectionId(campaignId)?.campaignId || campaignId));

  return { exactCampaignIds, rawCampaignIds };
}

function audienceSourceMatchesSpendScope(input: {
  source: AudienceSourceMetadata;
  selectedSpendSelectionIds: Set<string>;
  selectedSpendSourceIds: Set<string>;
  selectedCampaignIds: Set<string>;
  selectedRawCampaignIds: Set<string>;
}) {
  const metadata = readMetadataRecord(input.source.metadata);
  if (!metadata) {
    return false;
  }

  const spendSelectionIds = readMetadataStringList(metadata, [
    'linkedSpendSelectionId',
    'linkedSpendSelectionIds',
    'spendSelectionId',
    'spendSelectionIds',
    'linkedAccountSelectionId',
    'linkedAccountSelectionIds',
    'accountSelectionId',
    'accountSelectionIds',
  ]);
  if (spendSelectionIds.some((value) => input.selectedSpendSelectionIds.has(value))) {
    return true;
  }

  const spendSourceIds = readMetadataStringList(metadata, [
    'linkedSpendSourceId',
    'linkedSpendSourceIds',
    'spendSourceId',
    'spendSourceIds',
    'linkedAdAccountId',
    'linkedAdAccountIds',
    'adAccountId',
    'adAccountIds',
  ]);
  if (spendSourceIds.some((value) => input.selectedSpendSourceIds.has(value))) {
    return true;
  }

  const campaignIds = readMetadataStringList(metadata, [
    'linkedCampaignId',
    'linkedCampaignIds',
    'campaignId',
    'campaignIds',
    'campaignSelectionId',
    'campaignSelectionIds',
  ]);

  return campaignIds.some((value) => input.selectedCampaignIds.has(value) || input.selectedRawCampaignIds.has(value));
}

function compareAudienceSourcePriority(left: AudienceSourceMetadata, right: AudienceSourceMetadata) {
  const leftIsConnected = left.status === 'CONNECTED' ? 1 : 0;
  const rightIsConnected = right.status === 'CONNECTED' ? 1 : 0;
  if (leftIsConnected !== rightIsConnected) {
    return rightIsConnected - leftIsConnected;
  }

  const leftIsPrimary = left.isSelected ? 1 : 0;
  const rightIsPrimary = right.isSelected ? 1 : 0;
  if (leftIsPrimary !== rightIsPrimary) {
    return rightIsPrimary - leftIsPrimary;
  }

  const leftLastSyncedAt = left.lastSyncedAt ? new Date(left.lastSyncedAt).getTime() : 0;
  const rightLastSyncedAt = right.lastSyncedAt ? new Date(right.lastSyncedAt).getTime() : 0;
  if (leftLastSyncedAt !== rightLastSyncedAt) {
    return rightLastSyncedAt - leftLastSyncedAt;
  }

  return left.sourceName.localeCompare(right.sourceName) || left.sourceId.localeCompare(right.sourceId);
}

function selectAutoMatchedAudienceSources(input: {
  availableAudienceSources: AudienceSourceMetadata[];
  spendSources: SpendSourceMetadata[];
  selectedCampaignIds: string[];
}) {
  const instagramSources = input.availableAudienceSources
    .filter((source) => source.status === 'CONNECTED')
    .filter((source) => source.provider === 'instagram')
    .sort(compareAudienceSourcePriority);
  if (instagramSources.length === 0) {
    return input.availableAudienceSources
      .filter((source) => source.status === 'CONNECTED')
      .sort(compareAudienceSourcePriority)
      .slice(0, 1);
  }

  const selectedSpendSelectionIds = new Set(input.spendSources.map((source) => source.selectionId));
  const selectedSpendSourceIds = new Set(input.spendSources.map((source) => source.sourceId));
  const { exactCampaignIds, rawCampaignIds } = buildSelectedCampaignIdSets(input.selectedCampaignIds);
  const mappedInstagramSources = instagramSources.filter((source) => audienceSourceMatchesSpendScope({
    source,
    selectedSpendSelectionIds,
    selectedSpendSourceIds,
    selectedCampaignIds: exactCampaignIds,
    selectedRawCampaignIds: rawCampaignIds,
  }));

  if (mappedInstagramSources.length > 0) {
    return mappedInstagramSources;
  }

  return instagramSources[0] ? [instagramSources[0]] : [];
}

function resolveSelectedAudienceSources(input: {
  audienceScopeMode: AudienceScopeMode;
  availableAudienceSources: AudienceSourceMetadata[];
  spendSources: SpendSourceMetadata[];
  selectedCampaignIds: string[];
  explicitAudienceSourceIds: string[];
}) {
  const connectedAudienceSources = input.availableAudienceSources.filter((source) => source.status === 'CONNECTED');

  if (input.audienceScopeMode === 'all') {
    return connectedAudienceSources;
  }

  if (input.audienceScopeMode === 'custom') {
    const explicitSourceIds = new Set(input.explicitAudienceSourceIds);
    return connectedAudienceSources.filter((source) => explicitSourceIds.has(source.selectionId));
  }

  return selectAutoMatchedAudienceSources({
    availableAudienceSources: input.availableAudienceSources,
    spendSources: input.spendSources,
    selectedCampaignIds: input.selectedCampaignIds,
  });
}

export function buildAudienceGrowthVsSpendSeries(input: {
  dateFrom: string;
  dateTo: string;
  audienceMetric: AudienceMetricMode;
  spendRows: DailySpendRow[];
  audienceRows: DailyAudienceRow[];
  spendSources: SpendSourceMetadata[];
  selectedAudienceSources: AudienceSourceMetadata[];
  paymentRows: DailyPaymentRow[];
  paymentSources: PaymentSourceMetadata[];
  aggregateSpend: boolean;
  aggregateAudience: boolean;
  unreadAccountKeys?: Set<string>;
  paymentDayAvailability?: PaymentsReportResponse['dayAvailability'];
}): AudienceGrowthVsSpendSeries[] {
  const dates = listDateRangeDays({ start: input.dateFrom, end: input.dateTo });

  return [
    ...buildSpendSeriesDefinitions(dates, input.spendSources, input.spendRows, input.aggregateSpend, input.unreadAccountKeys ?? new Set()),
    ...buildAudienceSeriesDefinitions(dates, input.selectedAudienceSources, input.audienceRows, input.aggregateAudience, input.audienceMetric),
    ...buildPaymentSeriesDefinitions(dates, input.paymentSources, input.paymentRows, true, input.paymentDayAvailability),
  ];
}

function summarizeAudienceRowsForLog(rows: DailyAudienceRow[]) {
  return {
    rowCount: rows.length,
    totals: rows.reduce((totals, row) => ({
      newAudience: totals.newAudience + (row.newAudience || 0),
      audienceLoss: totals.audienceLoss + (row.audienceLoss || 0),
      netNewAudience: totals.netNewAudience + (row.netNewAudience || 0),
      rowsWithExactMovement: totals.rowsWithExactMovement + (row.newAudience !== null && row.newAudience !== undefined || row.audienceLoss !== null && row.audienceLoss !== undefined ? 1 : 0),
      rowsWithNetOnly: totals.rowsWithNetOnly + (row.netNewAudience !== null && row.netNewAudience !== undefined && row.newAudience === undefined && row.audienceLoss === undefined ? 1 : 0),
    }), {
      newAudience: 0,
      audienceLoss: 0,
      netNewAudience: 0,
      rowsWithExactMovement: 0,
      rowsWithNetOnly: 0,
    }),
    rows: rows.map((row) => ({
      date: row.date,
      provider: row.provider,
      sourceId: row.sourceId,
      sourceName: row.sourceName,
      audienceCountEndOfDay: row.audienceCountEndOfDay,
      netNewAudience: row.netNewAudience,
      newAudience: row.newAudience ?? null,
      audienceLoss: row.audienceLoss ?? null,
    })),
  };
}

function summarizeSourcesForLog(sources: AudienceSourceMetadata[]) {
  return sources.map((source) => ({
    selectionId: source.selectionId,
    provider: source.provider,
    providerLabel: source.providerLabel,
    sourceId: source.sourceId,
    sourceName: source.sourceName,
    isSelected: source.isSelected,
    status: source.status,
  }));
}

function summarizeAudienceSeriesForLog(series: AudienceGrowthVsSpendSeries[]) {
  return series
    .filter((entry) => entry.type === 'audience_growth')
    .map((entry) => ({
      key: entry.key,
      label: entry.label,
      provider: entry.provider ?? null,
      sourceId: entry.sourceId ?? null,
      sourceName: entry.sourceName ?? null,
      pointCount: entry.data.length,
      totals: entry.data.reduce((totals, point) => ({
        value: totals.value + (point.value || 0),
        newAudience: totals.newAudience + (point.newAudience || 0),
        audienceLoss: totals.audienceLoss + (point.audienceLoss || 0),
        audienceGrowth: totals.audienceGrowth + (point.audienceGrowth || 0),
        pointsWithExactMovement: totals.pointsWithExactMovement + (point.newAudience !== null && point.newAudience !== undefined || point.audienceLoss !== null && point.audienceLoss !== undefined ? 1 : 0),
      }), {
        value: 0,
        newAudience: 0,
        audienceLoss: 0,
        audienceGrowth: 0,
        pointsWithExactMovement: 0,
      }),
      points: entry.data.map((point) => ({
        date: point.date,
        value: point.value,
        newAudience: point.newAudience ?? null,
        audienceLoss: point.audienceLoss ?? null,
        audienceGrowth: point.audienceGrowth ?? null,
        audienceSize: point.audienceSize ?? null,
      })),
    }));
}

function summarizeAudienceGrowthVsSpendResponseForLog(response: AudienceGrowthVsSpendResponse) {
  return {
    dateFrom: response.dateFrom,
    dateTo: response.dateTo,
    audienceMetric: response.audienceMetric,
    currency: response.currency,
    seriesCount: response.series.length,
    audienceSeries: summarizeAudienceSeriesForLog(response.series),
    sources: {
      audience: summarizeSourcesForLog(response.sources.audience),
      selectedAudience: summarizeSourcesForLog(response.sources.selectedAudience),
      spendCount: response.sources.spend.length,
      paymentsCount: response.sources.payments.length,
    },
    warnings: response.warnings || [],
  };
}

export class AudienceGrowthVsSpendService {
  constructor(
    private readonly spendReader: Pick<ReportDataReader, 'getDailySpendRows'> = new ReportDataReader(),
    private readonly socialAudienceService = new SocialAudienceService(),
    private readonly telegramTrackingService = new TelegramTrackingService(),
    private readonly paymentReportingService = new PaymentReportingService(),
    /** Null leaves the cross-funnel summary out of the answer. */
    private readonly crossFunnelReader: AudienceGrowthCrossFunnelReader | null = null,
  ) {}

  async getComparison(scope: AdPulseTenantScope, input: AudienceGrowthVsSpendInput): Promise<AudienceGrowthVsSpendResponse> {
    const userId = getTenantUserId(scope);
    if (input.groupBy && input.groupBy !== 'day') {
      throw new BadRequestError('Only groupBy=day is supported right now');
    }

    const aggregateSpend = input.aggregateSpend ?? true;
    const aggregateAudience = input.aggregateAudience ?? true;
    const audienceMetric = input.audienceMetric ?? 'growth';
    const audienceScopeMode = input.audienceScopeMode ?? 'auto';
    const requestedAudienceProviders = input.audienceProviders || [];
    const socialAudienceProviders = requestedAudienceProviders.filter((provider): provider is Extract<AudienceProviderSlug, 'instagram' | 'facebook_page' | 'discord' | 'slack' | 'youtube'> => (
      provider === 'instagram' || provider === 'facebook_page' || provider === 'discord' || provider === 'slack' || provider === 'youtube'
    ));
    const includeSocialAudience = requestedAudienceProviders.length === 0 || socialAudienceProviders.length > 0;
    const includeTelegramAudience = requestedAudienceProviders.length === 0 || requestedAudienceProviders.includes('telegram');

    const [spendResult, socialAudienceSources, telegramAudienceSources, paymentResult] = await Promise.all([
      this.spendReader.getDailySpendRows(scope, {
        startDate: input.dateFrom,
        endDate: input.dateTo,
        spendProviders: input.spendProviders,
        adAccountIds: input.adAccountIds,
        campaignIds: input.campaignIds,
        createConfigIfMissing: input.createConfigIfMissing,
        allowReadMaintenance: input.allowReadMaintenance,
        allowMissingRates: true,
      }),
      includeSocialAudience
        ? this.socialAudienceService.getSelectedSourceMetadata(scope, {
            providers: socialAudienceProviders.length > 0 ? socialAudienceProviders : undefined,
            includeUnselected: true,
          })
        : Promise.resolve([]),
      includeTelegramAudience
        ? this.telegramTrackingService.getAudienceSourceMetadata(scope)
        : Promise.resolve([]),
      this.paymentReportingService.getDailyPaymentRows(scope, {
        startDate: input.dateFrom,
        endDate: input.dateTo,
        paymentProviders: input.paymentProviders,
      }),
    ]);

    const audienceSources = [...socialAudienceSources, ...telegramAudienceSources]
      .sort((left, right) => left.providerLabel.localeCompare(right.providerLabel) || left.sourceName.localeCompare(right.sourceName));
    const selectedAudienceSources = resolveSelectedAudienceSources({
      audienceScopeMode,
      availableAudienceSources: audienceSources,
      spendSources: spendResult.sources,
      selectedCampaignIds: input.campaignIds || [],
      explicitAudienceSourceIds: input.audienceSourceIds || [],
    })
      .sort((left, right) => left.providerLabel.localeCompare(right.providerLabel) || left.sourceName.localeCompare(right.sourceName));
    const selectedSocialAudienceSourceIds = selectedAudienceSources
      .filter((source) => source.provider !== 'telegram')
      .map((source) => source.selectionId);
    const selectedTelegramAudienceSourceIds = selectedAudienceSources
      .filter((source) => source.provider === 'telegram')
      .map((source) => source.selectionId);
    logger.info('audience_growth_vs_spend_sources_resolved', {
      userId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      audienceScopeMode,
      requestedAudienceProviders,
      requestedAudienceSourceIds: input.audienceSourceIds || [],
      includeSocialAudience,
      includeTelegramAudience,
      aggregateAudience,
      audienceMetric,
      availableAudienceSources: summarizeSourcesForLog(audienceSources),
      selectedAudienceSources: summarizeSourcesForLog(selectedAudienceSources),
      selectedSocialAudienceSourceIds,
      selectedTelegramAudienceSourceIds,
    });
    const previousDay = new Date(`${input.dateFrom}T00:00:00Z`);
    previousDay.setUTCDate(previousDay.getUTCDate() - 1);
    const lookbackDate = previousDay.toISOString().slice(0, 10);
    const [socialAudienceRows, telegramAudienceRows] = await Promise.all([
      includeSocialAudience && selectedSocialAudienceSourceIds.length > 0
        ? this.socialAudienceService.getDailyAudienceRows(scope, {
            dateFrom: lookbackDate,
            dateTo: input.dateTo,
            providers: socialAudienceProviders.length > 0 ? socialAudienceProviders : undefined,
            sourceConnectionIds: selectedSocialAudienceSourceIds,
            ...(input.allowReadMaintenance === false ? { allowReadMaintenance: false } : {}),
          })
        : Promise.resolve([]),
      includeTelegramAudience && selectedTelegramAudienceSourceIds.length > 0
        ? this.telegramTrackingService.getDailyAudienceRows(scope, {
            dateFrom: lookbackDate,
            dateTo: input.dateTo,
            chatConnectionIds: selectedTelegramAudienceSourceIds,
          })
        : Promise.resolve([]),
    ]);
    const audienceRows = [...socialAudienceRows, ...telegramAudienceRows];
    const isSpendIncomplete = hasMissingAdMetrics(spendResult.warnings || []);
    const hasSpendSource = spendResult.sources.length > 0 || spendResult.rows.length > 0;
    const spendStatus = hasSpendSource && !isSpendIncomplete ? 'complete' as const
      : spendResult.rows.length > 0 ? 'partial' as const : 'unavailable' as const;
    const crossFunnel = this.crossFunnelReader
      ? await this.crossFunnelReader.getSummary(scope, {
          timezone: paymentResult.timezone,
          range: { start: input.dateFrom, end: input.dateTo },
          targetCurrency: paymentResult.currency || spendResult.currency || 'EUR',
          selectedAudienceSources,
          paymentProviders: input.paymentProviders,
        })
      : null;
    const warnings = mergeReportDataWarnings(
      spendResult.warnings || [],
      paymentResult.warnings || [],
      buildMissingFxRateWarnings(crossFunnel?.salesWithoutRate || [], 'tracked sales were'),
    );
    const movement = buildAudienceMovementDays(audienceRows.map(toAudienceMovementObservation),
      listDateRangeDays({ start: input.dateFrom, end: input.dateTo }),
      new Map(selectedAudienceSources.map((source) => [audienceMovementSourceKey(source), source.provider])));
    const audienceMovementStatus = summarizeAudienceMovementStatus(movement.map((day) => day.status));
    const spendFiltered = Boolean(input.spendProviders?.length || input.adAccountIds?.length || input.campaignIds?.length);
    const audienceFiltered = Boolean(input.audienceProviders?.length || input.audienceSourceIds?.length
      || selectedAudienceSources.length !== audienceSources.filter((source) => source.isSelected).length);
    const cashFiltered = Boolean(input.paymentProviders?.length);
    const paybackSignal = buildPaybackSignal({
      dateRange: { start: input.dateFrom, end: input.dateTo },
      currency: paymentResult.currency || spendResult.currency || 'EUR',
      attributionQuality: resolvePaybackAttributionQuality(crossFunnel),
      daily: buildPaybackDailyRows({
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        spendRows: spendResult.rows,
        movement,
        dayAvailability: paymentResult.dayAvailability,
        paymentRows: paymentResult.rows,
      }),
      hasSpendData: spendStatus === 'complete',
      isSpendIncomplete: spendStatus !== 'complete',
      audienceMovementStatus,
      openingAudience: movement[0]?.openingAudience,
      spendMatchesAudience: !spendFiltered && !audienceFiltered,
      spendMatchesCash: !spendFiltered && !cashFiltered,
      cashMatchesAudience: !cashFiltered && !audienceFiltered,
      hasPaymentData: paymentResult.availability ? isCompletePaymentCoverage(paymentResult.availability) : hasPaymentData(paymentResult.rows),
      hasMeasuredPayments: paymentResult.availability ? paymentResult.availability.data !== 'unavailable' : hasPaymentData(paymentResult.rows),
    });
    const series = buildAudienceGrowthVsSpendSeries({
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      audienceMetric,
      spendRows: spendResult.rows,
      audienceRows,
      spendSources: spendResult.sources,
      selectedAudienceSources,
      paymentRows: paymentResult.rows,
      paymentSources: paymentResult.sources,
      paymentDayAvailability: paymentResult.dayAvailability,
      aggregateSpend,
      aggregateAudience,
      unreadAccountKeys: accountsMissingAdMetrics(spendResult.warnings || []),
    });
    const response: AudienceGrowthVsSpendResponse = {
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      audienceMetric,
      currency: spendResult.currency,
      series,
      spendStatus,
      ...(paymentResult.availability ? { cashAvailability: paymentResult.availability } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(crossFunnel ? { crossFunnel } : {}),
      paybackSignal,
      sources: {
        spend: spendResult.sources,
        audience: audienceSources,
        selectedAudience: selectedAudienceSources,
        payments: paymentResult.sources,
      },
    };

    logger.info('audience_growth_vs_spend_response_built', {
      userId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      spendRowCount: spendResult.rows.length,
      socialAudienceRowSummary: summarizeAudienceRowsForLog(socialAudienceRows),
      telegramAudienceRowSummary: summarizeAudienceRowsForLog(telegramAudienceRows),
      combinedAudienceRowSummary: summarizeAudienceRowsForLog(audienceRows),
      paymentRowCount: paymentResult.rows.length,
      response: summarizeAudienceGrowthVsSpendResponseForLog(response),
    });

    return response;
  }
}

export const audienceGrowthVsSpendService = new AudienceGrowthVsSpendService();
