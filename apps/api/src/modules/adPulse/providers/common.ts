import { isSyntheticConnection, isSyntheticReportingEnabled, SEEDED_CONNECTION_SOURCE } from '../syntheticData/syntheticData';
import { buildSyntheticCampaignRow, isSyntheticCampaignActive, splitSyntheticCampaignDay, sumSyntheticCampaignDays, type SyntheticChangeEffect } from '../syntheticData/syntheticAdData';
import { IncompleteProviderResponseError, nextProviderUrl } from '../../../lib/providerPagination';
import axios from 'axios';
import { mapProviderReads, withProviderRetry as withRetry } from '../../../lib/providerRequests';
import { ProviderThrottledError } from '../../../lib/providerThrottle';
import { logger } from '../../../lib/logger';
import {
  AdsProvider,
  AdPlatformSlug,
  CampaignReportHourlyPoint,
  CampaignReportRow,
  CampaignReportTimelinePoint,
  ConversionBreakdownRow,
  DateRange,
  PerformanceMetricRow,
  PerformanceMetricTimelinePoint,
  ProviderAdAccount,
  ProviderConnectInput,
  ProviderConnectResult,
  ProviderConnectionContext,
  ProviderConversionBreakdownResult,
  ProviderRefreshResult,
} from '../types';
import { normalizePlatformAccountId } from '../adMetrics/accountIds';
import { legacyCampaignRowsToPerformanceRows } from '../adMetrics/metricRows';
import { getPlatformDisplayName } from '../adMetrics/platformCatalog';
import { mergeComparisonRows } from '../adMetrics/reportRowCurrency';

function round(value: number, precision = 2): number {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function safeNumber(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeNullable(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsed = safeNumber(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function safeRate(numerator: number | null, denominator: number | null): number | null {
  if (numerator === null || denominator === null || denominator <= 0) {
    return null;
  }

  return round(numerator / denominator);
}

function parseDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

const weekdayEnumToIndex: Record<string, number> = {
  SUNDAY: 0,
  MONDAY: 1,
  TUESDAY: 2,
  WEDNESDAY: 3,
  THURSDAY: 4,
  FRIDAY: 5,
  SATURDAY: 6,
};

function getDayOfWeekIndex(value: string): number {
  return weekdayEnumToIndex[value.toUpperCase()] ?? parseDate(value).getUTCDay();
}

function parseMetaHourlyBucket(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }

  const match = value.match(/^(\d{2}):/);
  if (!match) {
    return null;
  }

  const hour = Number(match[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
}

function parseDateHourBucket(value: unknown): { date: string; dayOfWeek: number; hour: number } | null {
  if (typeof value !== 'string') {
    return null;
  }

  const match = value.match(/(\d{4}-\d{2}-\d{2})[ T](\d{2})/);
  if (!match) {
    return null;
  }

  const hour = Number(match[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return null;
  }

  return {
    date: match[1],
    dayOfWeek: parseDate(match[1]).getUTCDay(),
    hour,
  };
}

function parseDateOnlyBucket(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const match = value.match(/(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || null;
}

function listDateRangeDays(range: DateRange): string[] {
  const dates: string[] = [];
  const cursor = parseDate(range.start);
  const end = parseDate(range.end);

  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
}

function parseStructuredDate(value: string) {
  const [year, month, day] = value.split('-').map((part) => Number(part));
  return { year, month, day };
}

function buildLinkedInDateRange(range: DateRange): string {
  const start = parseStructuredDate(range.start);
  const end = parseStructuredDate(range.end);
  return `(start:(year:${start.year},month:${start.month},day:${start.day}),end:(year:${end.year},month:${end.month},day:${end.day}))`;
}

function parseLinkedInDateValue(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const typedValue = value as Record<string, unknown>;
  const year = Math.round(safeNumber(typedValue.year));
  const month = Math.round(safeNumber(typedValue.month));
  const day = Math.round(safeNumber(typedValue.day));

  if (!Number.isInteger(year) || year <= 0 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > 31) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseLinkedInUrnId(value: string): string {
  return value.split(':').pop() || value;
}

function chunkValues<T>(values: T[], chunkSize: number): T[][] {
  if (chunkSize <= 0 || values.length === 0) {
    return values.length === 0 ? [] : [values];
  }

  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += chunkSize) {
    chunks.push(values.slice(index, index + chunkSize));
  }

  return chunks;
}

function buildLinkedInHeaders(accessToken: string, apiVersion: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Linkedin-Version': apiVersion,
    'X-Restli-Protocol-Version': '2.0.0',
  };
}

function buildTikTokHeaders(accessToken: string): Record<string, string> {
  return {
    'Access-Token': accessToken,
  };
}

function buildRedditHeaders(accessToken: string, userAgent: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'User-Agent': userAgent,
  };
}

function parseTikTokData(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && 'data' in payload && payload.data && typeof payload.data === 'object'
    ? (payload.data as Record<string, unknown>)
    : {};
}

// https://business-api.tiktok.com/portal/docs/return-codes-appendix/v1.3 (read 2026-12-30). TikTok sends these with HTTP 200.
const tikTokThrottleCodes = new Set([40016, 40100, 40133]);
const tikTokReconnectCodes = new Set([40102, 40103, 40104, 40105, 40107, 40110]);
const tikTokOutageCodes = new Set([50000, 50002, 60001]);
/** The wait that TikTok asks for after the limit per minute. */
const tikTokThrottleWaitMs = 5 * 60_000;

/** Shaped like a failed HTTP response, because the return code takes precedence over TikTok's HTTP status. */
export class TikTokApiError extends Error {
  readonly isAxiosError = true;
  readonly response: { status: number; headers: Record<string, string>; data: unknown };

  constructor(message: string, readonly tikTokCode: number, data: unknown) {
    super(message);
    this.name = 'TikTokApiError';
    this.response = { status: tikTokOutageCodes.has(tikTokCode) ? 503 : tikTokCode === 40001 ? 403 : 400, headers: {}, data };
  }
}

function assertTikTokSuccess(payload: unknown) {
  const response = payload as { code?: unknown; message?: unknown } | null;
  const code = response?.code;
  if (code === 0 || code === '0') {
    return;
  }

  const message = typeof response?.message === 'string' ? response.message : 'TikTok API request failed';
  if (tikTokThrottleCodes.has(Number(code))) {
    throw new ProviderThrottledError('tiktok', tikTokThrottleWaitMs);
  }
  if (tikTokReconnectCodes.has(Number(code)) || /access token|refresh_token|auth_code/i.test(message)) {
    throw new ProviderReconnectRequiredError(message);
  }

  throw new TikTokApiError(message, Number(code), payload);
}

function toRedditNextUrl(value: unknown): string | null {
  return nextProviderUrl(value, 'https://ads-api.reddit.com');
}

function throwIfReconnectRequired(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return;
  }

  const status = error.response?.status;
  const providerErrorCode = readProviderErrorCode(error);
  const providerErrorSubcode = readProviderErrorSubcode(error);
  const providerMessage =
    typeof error.response?.data === 'object' && error.response?.data !== null
      ? JSON.stringify(error.response.data)
      : error.message;
  const normalizedMessage = providerMessage.toLowerCase();
  const reconnectReason = status === 401
    ? 'http_401'
    : providerErrorCode === 190
      ? 'meta_oauth_code_190'
      : isProviderReconnectAuthMessage(normalizedMessage)
        ? 'auth_message'
        : null;

  if (reconnectReason) {
    logger.warn('provider_reconnect_required_error_classified', {
      providerStatusCode: status,
      providerErrorCode,
      providerErrorSubcode,
      reason: reconnectReason,
      message: readAxiosErrorMessage(error),
    });
    throw new ProviderReconnectRequiredError(providerMessage);
  }
}

function readProviderErrorCode(error: unknown) {
  return readProviderNumericErrorField(error, 'code');
}

function readProviderErrorSubcode(error: unknown) {
  return readProviderNumericErrorField(error, 'error_subcode');
}

function readProviderNumericErrorField(error: unknown, field: string): number | null {
  if (!axios.isAxiosError(error)) {
    return null;
  }

  const payload = readRecord(error.response?.data);
  const nestedError = readRecord(payload?.error);
  const value = nestedError?.[field] ?? payload?.[field];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function isProviderReconnectAuthMessage(normalizedMessage: string) {
  return normalizedMessage.includes('invalid_grant')
    || normalizedMessage.includes('invalid oauth')
    || normalizedMessage.includes('empty_access_token')
    || normalizedMessage.includes('oauth2_access_token')
    || normalizedMessage.includes('error validating access token')
    || normalizedMessage.includes('invalid access token')
    || normalizedMessage.includes('access token is invalid')
    || normalizedMessage.includes('expired access token')
    || normalizedMessage.includes('access token has expired')
    || normalizedMessage.includes('token has expired')
    || normalizedMessage.includes('invalid token')
    || normalizedMessage.includes('bad bearer token')
    || normalizedMessage.includes('token has been revoked')
    || normalizedMessage.includes('session has expired');
}

function getGoogleServiceDisabledMessage(error: unknown): string | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 403) {
    return null;
  }

  const responseData = error.response?.data;
  if (!responseData || typeof responseData !== 'object') {
    return null;
  }

  const rootError = 'error' in responseData && responseData.error && typeof responseData.error === 'object'
    ? (responseData.error as Record<string, unknown>)
    : null;

  const message = typeof rootError?.message === 'string' ? rootError.message : error.message;
  const details = Array.isArray(rootError?.details) ? rootError.details : [];

  const errorInfo = details.find((detail) =>
    detail
    && typeof detail === 'object'
    && detail !== null
    && (detail as Record<string, unknown>)['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo'
    && (detail as Record<string, unknown>).reason === 'SERVICE_DISABLED');

  if (!errorInfo && !message.toLowerCase().includes('has not been used in project')) {
    return null;
  }

  const activationUrl = errorInfo
    && typeof errorInfo === 'object'
    && errorInfo !== null
    && 'metadata' in errorInfo
    && errorInfo.metadata
    && typeof errorInfo.metadata === 'object'
    ? (errorInfo.metadata as Record<string, unknown>).activationUrl
    : undefined;

  return typeof activationUrl === 'string'
    ? `${message} Enable it in Google Cloud Console: ${activationUrl}`
    : message;
}

function throwIfGoogleConfigurationError(error: unknown) {
  const message = getGoogleServiceDisabledMessage(error);
  if (message) {
    throw new ProviderConfigurationError(message);
  }
}

function readAxiosErrorMessage(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error ? error.message : String(error);
  }

  const payload = error.response?.data;
  if (typeof payload === 'string' && payload.trim()) {
    return payload;
  }

  if (payload && typeof payload === 'object') {
    const topLevelMessage = 'message' in payload && typeof payload.message === 'string'
      ? payload.message
      : null;
    if (topLevelMessage) {
      return topLevelMessage;
    }

    const nestedError = 'error' in payload && payload.error && typeof payload.error === 'object'
      ? (payload.error as Record<string, unknown>)
      : null;
    const nestedMessage = typeof nestedError?.message === 'string' ? nestedError.message : null;
    if (nestedMessage) {
      return nestedMessage;
    }
  }

  return error.message;
}

function humanizeMetricToken(value: string): string {
  const normalized = value
    .replace(/^urn:li:[^:]+:/, '')
    .replace(/^[^a-zA-Z0-9]+/, '')
    .replace(/[._-]+/g, ' ')
    .trim();

  if (!normalized) {
    return value;
  }

  return normalized
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => {
      const source = /^[A-Z0-9]+$/.test(part) ? part.toLowerCase() : part;
      return `${source.charAt(0).toUpperCase()}${source.slice(1)}`;
    })
    .join(' ');
}

function sumNullableValues(values: Array<number | null>): number | null {
  const presentValues = values.filter((value): value is number => value !== null);
  if (presentValues.length === 0) {
    return null;
  }

  return round(presentValues.reduce((sum, value) => sum + value, 0));
}

const mockPlatformOffsets: Record<AdPlatformSlug, number> = {
  meta: 0,
  google: 1,
  tiktok: 2,
  linkedin: 3,
  reddit: 4,
};

const mockCampaignTemplates = [
  {
    idSuffix: 'prospecting',
    name: 'Prospecting',
    spendBase: 120,
    impressionBase: 9000,
    clickBase: 240,
    conversionBase: 3,
    revenueMultiplier: 55,
  },
  {
    idSuffix: 'retargeting',
    name: 'Retargeting',
    spendBase: 85,
    impressionBase: 5200,
    clickBase: 190,
    conversionBase: 6,
    revenueMultiplier: 75,
  },
  {
    idSuffix: 'brand-search',
    name: 'Brand Search',
    spendBase: 60,
    impressionBase: 3600,
    clickBase: 140,
    conversionBase: 8,
    revenueMultiplier: 95,
  },
] as const;

type SeededMockCampaignTemplate = {
  id: string;
  name: string;
  status?: string;
  spendBase: number;
  impressionBase: number;
  clickBase: number;
  conversionBase: number;
  revenueMultiplier: number;
  instagramFollowsBase?: number | null;
  instagramProfileVisitsBase?: number | null;
  startDate: string | null;
  endDate: string | null;
  objective: string | null;
  dailyBudgetMinor: number | null;
};

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readSeededMockCampaignTemplates(account: ProviderAdAccount): SeededMockCampaignTemplate[] {
  const metadata = readRecord(account.metadata);
  const seededMock = readRecord(metadata?.seededMock);
  const campaigns = Array.isArray(seededMock?.campaigns) ? seededMock.campaigns : [];

  return campaigns.flatMap((campaign): SeededMockCampaignTemplate[] => {
    const row = readRecord(campaign);
    const id = typeof row?.id === 'string' && row.id.trim() ? row.id.trim() : null;
    const name = typeof row?.name === 'string' && row.name.trim() ? row.name.trim() : null;
    if (!row || !id || !name) {
      return [];
    }

    return [{
      id,
      name,
      status: typeof row.status === 'string' && row.status.trim() ? row.status.trim() : undefined,
      spendBase: Math.max(1, safeNumber(row.spendBase)),
      impressionBase: Math.max(1, safeNumber(row.impressionBase)),
      clickBase: Math.max(1, safeNumber(row.clickBase)),
      conversionBase: Math.max(0, safeNumber(row.conversionBase)),
      revenueMultiplier: Math.max(1, safeNumber(row.revenueMultiplier)),
      instagramFollowsBase: row.instagramFollowsBase === null || row.instagramFollowsBase === undefined ? null : Math.max(0, safeNumber(row.instagramFollowsBase)),
      instagramProfileVisitsBase: row.instagramProfileVisitsBase === null || row.instagramProfileVisitsBase === undefined ? null : Math.max(0, safeNumber(row.instagramProfileVisitsBase)),
      startDate: typeof row.startDate === 'string' ? row.startDate : null,
      endDate: typeof row.endDate === 'string' ? row.endDate : null,
      objective: typeof row.objective === 'string' ? row.objective : null,
      dailyBudgetMinor: safeNumber(row.dailyBudgetMinor) || null,
    }];
  });
}

function readSeededChangeEffects(account: ProviderAdAccount): SyntheticChangeEffect[] {
  const effects = readRecord(readRecord(account.metadata)?.seededMock)?.changeEffects;
  // Written only by the demo seed, already limited to this account.
  return Array.isArray(effects)
    ? effects.map((effect) => ({ ...(effect as SyntheticChangeEffect), platform: null, accountId: null }))
    : [];
}

function getDayOfYear(date: Date) {
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.floor((date.getTime() - yearStart) / 86_400_000) + 1;
}

function isMockConnectionContext(connection: ProviderConnectionContext): boolean {
  if (!isSyntheticConnection(connection)) {
    return false;
  }

  if (process.env.NODE_ENV === 'production' && !isSyntheticReportingEnabled()) {
    throw new ProviderReconnectRequiredError('Reconnect this ad platform account before using it in production');
  }

  return true;
}

function buildMockAccountId(platform: AdPlatformSlug) {
  return normalizePlatformAccountId(platform, `${platform}-demo`);
}

function buildMockAdAccounts(platform: AdPlatformSlug): ProviderAdAccount[] {
  return [{
    accountId: buildMockAccountId(platform),
    accountName: `${getPlatformDisplayName(platform)} Demo`,
    currency: 'USD',
    timezone: 'UTC',
    metadata: { source: 'mock' },
  }];
}

function buildMockCampaignInsights(
  platform: AdPlatformSlug,
  account: ProviderAdAccount,
  dateRange: DateRange,
): CampaignReportRow[] {
  const date = parseDate(dateRange.end);
  const daySeed = getDayOfYear(date);
  const platformOffset = mockPlatformOffsets[platform] || 0;
  const seededTemplates = readSeededMockCampaignTemplates(account);
  if (seededTemplates.length > 0) {
    const effects = readSeededChangeEffects(account);
    const days = listDateRangeDays(dateRange);
    return seededTemplates.flatMap((template) => {
      const activeDays = days.filter((day) => isSyntheticCampaignActive(template, day));
      if (activeDays.length === 0) return [];
      return [sumSyntheticCampaignDays(activeDays.map((day) => buildSyntheticCampaignRow({
        platform,
        accountId: account.accountId,
        accountName: account.accountName,
        campaignId: template.id,
        campaignName: template.name,
        status: template.status || 'ACTIVE',
        spendBase: template.spendBase,
        impressionBase: template.impressionBase,
        clickBase: template.clickBase,
        conversionBase: template.conversionBase,
        revenueMultiplier: template.revenueMultiplier,
        instagramFollowsBase: template.instagramFollowsBase ?? null,
        instagramProfileVisitsBase: template.instagramProfileVisitsBase ?? null,
        startDate: template.startDate,
        endDate: template.endDate,
        objective: template.objective,
        dailyBudgetMinor: template.dailyBudgetMinor,
      }, day, effects)))];
    });
  }

  const templates = mockCampaignTemplates.map((template) => ({
    ...template,
    id: `${platform}-${template.idSuffix}`,
    name: `${getPlatformDisplayName(platform)} ${template.name}`,
  }));

  return templates.map((template, index) => {
    const rowSeed = daySeed + platformOffset + index;
    const seasonality = 1 + Math.sin(rowSeed / 8) * 0.1 + ((rowSeed % 7) - 3) * 0.018;
    const spend = round(Math.max(1, template.spendBase * seasonality + (rowSeed % 13) * 1.7));
    const impressions = Math.max(1, Math.round(template.impressionBase * (seasonality + 0.03) + (rowSeed % 17) * 85));
    const clicks = Math.max(1, Math.round(template.clickBase * (seasonality + 0.02) + (rowSeed % 11) * 3));
    const conversions = Math.max(0, Math.round(template.conversionBase * (seasonality + 0.04) + (rowSeed % 5)));
    const revenue = round(conversions * template.revenueMultiplier);
    return {
      platform,
      accountId: account.accountId,
      accountName: account.accountName,
      campaignId: template.id,
      campaignName: template.name,
      status: 'ACTIVE',
      spend,
      impressions,
      clicks,
      ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
      cpc: clicks > 0 ? round(spend / clicks) : 0,
      cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
      conversions,
      cpa: conversions > 0 ? round(spend / conversions) : null,
      instagramFollows: null,
      costPerInstagramFollow: null,
      instagramProfileVisits: null,
      costPerInstagramProfileVisit: null,
      revenue,
      roas: spend > 0 ? round(revenue / spend) : null,
      deltas: {},
      rawPayload: {
        source: 'mock',
        date: dateRange.end,
      },
    } satisfies CampaignReportRow;
  });
}

function buildMockConversionBreakdown(
  platform: AdPlatformSlug,
  account: ProviderAdAccount,
  dateRange: DateRange,
): ProviderConversionBreakdownResult {
  const rows = buildMockCampaignInsights(platform, account, dateRange)
    .filter((row) => (row.conversions || 0) > 0)
    .map((row) => ({
      platform,
      accountId: row.accountId,
      accountName: row.accountName,
      campaignId: row.campaignId,
      campaignName: row.campaignName,
      status: row.status,
      conversionKey: 'purchase',
      conversionLabel: 'Purchase',
      sourceLabel: 'Mock conversion',
      count: row.conversions || 0,
      value: row.revenue,
      availability: 'full',
      metadata: {
        sourceType: 'mock',
      },
    } satisfies ConversionBreakdownRow));

  return {
    availability: 'available',
    notes: ['These figures are synthetic.'],
    rows,
  };
}

export class ProviderReconnectRequiredError extends Error {
  constructor(message = 'Provider reconnect required') {
    super(message);
    this.name = 'ProviderReconnectRequiredError';
  }
}

export class ProviderConfigurationError extends Error {
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ProviderConfigurationError';
  }
}

/** A performance row and the day its provider reported it for. The day is null when the read had no daily breakdown. */
type DatedPerformanceRow = { date: string | null; row: PerformanceMetricRow };

function groupPerformanceRowsByDay(rows: DatedPerformanceRow[], dateRange: DateRange): PerformanceMetricTimelinePoint[] {
  const byDay = new Map(listDateRangeDays(dateRange).map((date) => [date, [] as PerformanceMetricRow[]]));
  rows.forEach(({ date, row }) => {
    const day = date === null ? undefined : byDay.get(date);
    if (!day) throw new IncompleteProviderResponseError('The provider returned an invalid daily date');
    day.push(row);
  });
  return Array.from(byDay, ([date, dayRows]) => ({ date, rows: dayRows }));
}

abstract class BaseAdsProvider implements AdsProvider {
  fetchConversionBreakdown?(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<ProviderConversionBreakdownResult>;

  constructor(protected readonly platform: AdPlatformSlug) {}

  protected isMockConnection(connection: ProviderConnectionContext) {
    return isMockConnectionContext(connection);
  }

  /** Only a connection marked as synthetic gets synthetic figures. A real one without credentials fails and is reported as unavailable. */
  protected shouldUseMockData(connection: ProviderConnectionContext) {
    return this.isMockConnection(connection);
  }

  protected listMockAdAccounts() {
    return buildMockAdAccounts(this.platform);
  }

  protected buildMockCampaignInsights(account: ProviderAdAccount, dateRange: DateRange) {
    return buildMockCampaignInsights(this.platform, account, dateRange);
  }

  protected buildMockConversionBreakdown(account: ProviderAdAccount, dateRange: DateRange) {
    return buildMockConversionBreakdown(this.platform, account, dateRange);
  }

  protected buildMockRefreshResult(connection: ProviderConnectionContext): ProviderRefreshResult {
    const source = connection.metadata?.source === 'mock' ? 'mock' : SEEDED_CONNECTION_SOURCE;

    return {
      accessToken: null,
      refreshToken: null,
      expiresAt: null,
      metadata: {
        ...(connection.metadata || {}),
        source,
      },
    };
  }

  protected buildMockCampaignInsightsHourly(account: ProviderAdAccount, dateRange: DateRange) {
    return listDateRangeDays(dateRange).flatMap((date) => {
      const rowsByHour = new Map<number, CampaignReportRow[]>();
      this.buildMockCampaignInsights(account, { start: date, end: date }).flatMap(splitSyntheticCampaignDay).forEach(({ hour, row }) => {
        rowsByHour.set(hour, [...(rowsByHour.get(hour) || []), row]);
      });
      return Array.from(rowsByHour, ([hour, rows]) => ({
        date,
        dayOfWeek: parseDate(date).getUTCDay(),
        hour,
        rows,
      } satisfies CampaignReportHourlyPoint));
    });
  }

  abstract connect(input: ProviderConnectInput): Promise<ProviderConnectResult>;

  abstract refreshToken(connection: ProviderConnectionContext): Promise<ProviderRefreshResult>;

  buildAuthorizationUrl(_state: string, _redirectUri: string): string | null {
    return null;
  }

  async listAdAccounts(connection: ProviderConnectionContext): Promise<ProviderAdAccount[]> {
    if (this.isMockConnection(connection)) {
      return this.listMockAdAccounts();
    }

    void connection;
    throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} live account sync is not implemented`);
  }

  async fetchCampaignInsights(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportRow[]> {
    if (this.isMockConnection(connection)) {
      return this.buildMockCampaignInsights(account, dateRange);
    }

    void connection;
    void account;
    void dateRange;
    throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} live reporting is not implemented`);
  }

  async fetchPerformanceRows(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<PerformanceMetricRow[]> {
    return legacyCampaignRowsToPerformanceRows(await this.fetchCampaignInsights(connection, account, dateRange));
  }

  async fetchPerformanceRowsTimeline(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<PerformanceMetricTimelinePoint[]> {
    return mapProviderReads(listDateRangeDays(dateRange), 4, async (date) => ({
      date,
      rows: await this.fetchPerformanceRows(connection, account, { start: date, end: date }),
    }));
  }

  async fetchCampaignInsightsTimeline(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportTimelinePoint[]> {
    const dates = listDateRangeDays(dateRange);
    const points: CampaignReportTimelinePoint[] = [];

    for (let offset = 0; offset < dates.length; offset += 4) {
      const batchDates = dates.slice(offset, offset + 4);
      const batch = await Promise.all(
        batchDates.map(async (date) => ({
          date,
          rows: await this.fetchCampaignInsights(connection, account, { start: date, end: date }),
        })),
      );
      points.push(...batch);
    }

    return points;
  }

  supportsHourlyBreakdown(): boolean {
    return false;
  }

  async fetchCampaignInsightsHourly(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportHourlyPoint[]> {
    if (this.isMockConnection(connection)) {
      return this.buildMockCampaignInsightsHourly(account, dateRange);
    }

    return [];
  }

  async fetchCampaignInsightsWithComparison(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
    comparisonRange: DateRange,
  ): Promise<CampaignReportRow[]> {
    const [currentRows, comparisonRows] = await Promise.all([
      this.fetchCampaignInsights(connection, account, dateRange),
      this.fetchCampaignInsights(connection, account, comparisonRange),
    ]);

    return mergeComparisonRows(currentRows, comparisonRows);
  }
}

export type { DatedPerformanceRow };
export {
  BaseAdsProvider,
  groupPerformanceRowsByDay,
  assertTikTokSuccess,
  buildLinkedInDateRange,
  buildLinkedInHeaders,
  buildRedditHeaders,
  buildTikTokHeaders,
  chunkValues,
  getDayOfWeekIndex,
  getPlatformDisplayName,
  humanizeMetricToken,
  listDateRangeDays,
  normalizePlatformAccountId,
  parseDate,
  parseDateHourBucket,
  parseDateOnlyBucket,
  parseLinkedInDateValue,
  parseLinkedInUrnId,
  parseMetaHourlyBucket,
  parseTikTokData,
  readAxiosErrorMessage,
  round,
  safeNullable,
  safeNumber,
  safeRate,
  sumNullableValues,
  throwIfGoogleConfigurationError,
  throwIfReconnectRequired,
  toRedditNextUrl,
  withRetry,
};
