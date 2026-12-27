import { readProviderVersion } from '../../../config/providerVersions';
import { isLinkedInAdsEnabled } from '../../../config/deployment';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { shiftDateString } from '../reportContract/reportCalendar';
import type {
  CampaignMetadataFields,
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
import { buildLinkedInPerformanceEntity, resolveLinkedInAnalyticsGranularity } from './linkedinReporting';
import {
  BaseAdsProvider,
  groupPerformanceRowsByDay,
  type DatedPerformanceRow,
  ProviderConfigurationError,
  ProviderReconnectRequiredError,
  buildLinkedInDateRange,
  buildLinkedInHeaders,
  chunkValues,
  getPlatformDisplayName,
  humanizeMetricToken,
  listDateRangeDays,
  parseLinkedInDateValue,
  parseLinkedInUrnId,
  round,
  safeNullable,
  safeNumber,
  safeRate,
  throwIfReconnectRequired,
  requireProviderRows,
  validateProviderNumbers,
  requireProviderId,
  readProviderCursor,
  visitProviderPage,
  IncompleteProviderResponseError,
  withRetry,
} from './internal';

type LinkedInCampaignMetadata = Partial<CampaignMetadataFields> & {
  name: string;
  status: string;
};

const linkedInCampaignSearchStatuses = 'ACTIVE,PAUSED,ARCHIVED,COMPLETED,CANCELED,DRAFT,PENDING_DELETION,REMOVED';
const linkedInCampaignSearchPageSize = 500;

function readLinkedInString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readLinkedInMoneyMinor(value: unknown): number | null {
  const money = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  const amount = money ? money.amount ?? money.value : value;
  const parsed = safeNullable(amount);
  return parsed === null ? null : Math.round(parsed * 100);
}

function readLinkedInScheduleDate(value: unknown): string | null {
  const structuredDate = parseLinkedInDateValue(value);
  if (structuredDate) {
    return structuredDate;
  }

  if (typeof value === 'string') {
    const match = value.match(/(\d{4}-\d{2}-\d{2})/);
    return match?.[1] || null;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value > 10_000_000_000 ? value : value * 1000;
    return new Date(milliseconds).toISOString().slice(0, 10);
  }

  return null;
}

function resolveLinkedInCampaignMetadata(campaign: Record<string, unknown>, id: string): LinkedInCampaignMetadata {
  const runSchedule = campaign.runSchedule && typeof campaign.runSchedule === 'object'
    ? campaign.runSchedule as Record<string, unknown>
    : {};

  return {
    name: String(campaign.name || `LinkedIn campaign ${id}`),
    status: String(campaign.status || 'UNKNOWN'),
    objective: readLinkedInString(campaign.objectiveType ?? campaign.objective_type),
    optimizationGoal: readLinkedInString(campaign.optimizationTargetType ?? campaign.optimization_target_type),
    bidStrategy: readLinkedInString(campaign.costType ?? campaign.cost_type),
    dailyBudgetMinor: readLinkedInMoneyMinor(campaign.dailyBudget ?? campaign.daily_budget),
    lifetimeBudgetMinor: readLinkedInMoneyMinor(campaign.totalBudget ?? campaign.total_budget),
    startDate: readLinkedInScheduleDate(runSchedule.start ?? runSchedule.startDate),
    endDate: readLinkedInScheduleDate(runSchedule.end ?? runSchedule.endDate),
  };
}

function pickLinkedInCampaignMetadata(campaign: LinkedInCampaignMetadata | undefined): Partial<CampaignMetadataFields> {
  return {
    objective: campaign?.objective ?? null,
    optimizationGoal: campaign?.optimizationGoal ?? null,
    bidStrategy: campaign?.bidStrategy ?? null,
    dailyBudgetMinor: campaign?.dailyBudgetMinor ?? null,
    lifetimeBudgetMinor: campaign?.lifetimeBudgetMinor ?? null,
    startDate: campaign?.startDate ?? null,
    endDate: campaign?.endDate ?? null,
  };
}

function readLinkedInAnalyticsRows(payload: { elements?: unknown; metadata?: { nextPageToken?: unknown }; paging?: { links?: Array<{ rel?: string }> } } | undefined, pivotCount: number) {
  const rows = requireProviderRows(payload?.elements);
  // adAnalytics has no pagination. A response at its cap may be truncated.
  if (rows.length >= 15_000 || readProviderCursor(payload?.metadata?.nextPageToken) ||
      payload?.paging?.links?.some((link) => link.rel === 'next')) {
    throw new IncompleteProviderResponseError('LinkedIn analytics coverage could not be verified');
  }
  rows.forEach((row) => {
    if (!Array.isArray(row.pivotValues) || row.pivotValues.length < 1 || row.pivotValues.length > pivotCount) {
      throw new IncompleteProviderResponseError('LinkedIn returned an analytics row without a pivot');
    }
    requireProviderId(row.pivotValues[0]);
    validateProviderNumbers(row, ['impressions', 'clicks', 'costInLocalCurrency', 'externalWebsiteConversions', 'conversionValueInLocalCurrency']);
  });
  return rows;
}

export class LinkedInAdsProvider extends BaseAdsProvider {
  constructor() {
    super('linkedin');
  }

  private get clientId(): string {
    return process.env.AD_PULSE_LINKEDIN_CLIENT_ID || '';
  }

  private get clientSecret(): string {
    return process.env.AD_PULSE_LINKEDIN_CLIENT_SECRET || '';
  }

  private get apiVersion(): string {
    return readProviderVersion('linkedin');
  }

  private isLiveConfigured(): boolean {
    return Boolean(isLinkedInAdsEnabled() && this.clientId && this.clientSecret);
  }

  private async readAnalytics(
    payload: Parameters<typeof readLinkedInAnalyticsRows>[0],
    pivotCount: number,
    headers: Record<string, string>,
    accountUrn: string,
    range: DateRange,
  ) {
    const rows = readLinkedInAnalyticsRows(payload, pivotCount);
    if (rows.length) return rows;

    // LinkedIn returns the same empty collection for denied access and no activity.
    // Evidence from the same analytics permission and account verifies quiet slices.
    const response = await withRetry(() => axios.get('https://api.linkedin.com/rest/adAnalytics', {
      headers,
      params: {
        q: 'analytics',
        pivot: 'ACCOUNT',
        timeGranularity: 'ALL',
        accounts: `List(${accountUrn})`,
        dateRange: buildLinkedInDateRange({ start: shiftDateString(range.start, -30), end: range.end }),
        fields: 'pivotValues,impressions',
      },
    }));
    if (!readLinkedInAnalyticsRows(response.data, 1).some((row) =>
      Array.isArray(row.pivotValues) && row.pivotValues[0] === accountUrn)) {
      throw new IncompleteProviderResponseError('LinkedIn did not confirm analytics access for this account');
    }
    return rows;
  }

  private async fetchAllAdAccounts(accessToken: string): Promise<Array<Record<string, unknown>>> {
    const headers = buildLinkedInHeaders(accessToken, this.apiVersion);
    const accounts: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;

    do {
      visitProviderPage(seen, pageToken ?? '');
      const response = await withRetry(() =>
        axios.get('https://api.linkedin.com/rest/adAccounts', {
          headers,
          params: {
            q: 'search',
            pageSize: 1000,
            ...(pageToken ? { pageToken } : {}),
          },
        }),
      );

      const elements = requireProviderRows(response.data?.elements);
      accounts.push(...elements);
      pageToken = readProviderCursor(response.data?.metadata?.nextPageToken);
    } while (pageToken);

    return accounts;
  }

  private async fetchCampaignMap(accessToken: string, accountId: string) {
    const headers = buildLinkedInHeaders(accessToken, this.apiVersion);
    const campaigns = new Map<string, LinkedInCampaignMetadata>();
    const seen = new Set<string>();
    let pageToken: string | undefined;

    do {
      visitProviderPage(seen, pageToken ?? '');
      const response = await withRetry(() =>
        axios.get(`https://api.linkedin.com/rest/adAccounts/${accountId}/adCampaigns`, {
          headers,
          params: {
            q: 'search',
            search: `(status:(values:List(${linkedInCampaignSearchStatuses})))`,
            pageSize: linkedInCampaignSearchPageSize,
            ...(pageToken ? { pageToken } : {}),
          },
        }),
      );

      const elements = requireProviderRows(response.data?.elements);

      elements.forEach((campaign) => {
        const id = String(campaign.id || '');
        if (!id) {
          return;
        }

        campaigns.set(id, resolveLinkedInCampaignMetadata(campaign, id));
      });

      pageToken = readProviderCursor(response.data?.metadata?.nextPageToken);
    } while (pageToken);

    return campaigns;
  }

  private async fetchCreativeMap(accessToken: string, accountId: string, creativeUrns: string[]) {
    const uniqueCreativeUrns = Array.from(new Set(creativeUrns.filter((value) => Boolean(value))));

    if (uniqueCreativeUrns.length === 0) {
      return new Map<string, string>();
    }

    const headers = {
      ...buildLinkedInHeaders(accessToken, this.apiVersion),
      'X-RestLi-Method': 'BATCH_GET',
    };
    const creativeMap = new Map<string, string>();

    for (const creativeUrnChunk of chunkValues(uniqueCreativeUrns, 50)) {
      const response = await withRetry(() =>
        axios.get(`https://api.linkedin.com/rest/adAccounts/${accountId}/creatives`, {
          headers,
          params: {
            ids: `List(${creativeUrnChunk.join(',')})`,
          },
        }),
      );

      const results = response.data?.results && typeof response.data.results === 'object'
        ? response.data.results as Record<string, unknown>
        : {};

      Object.entries(results).forEach(([creativeUrn, creative]) => {
        if (!creative || typeof creative !== 'object') {
          return;
        }

        const creativeName = String((creative as Record<string, unknown>).name || '').trim();
        const creativeId = parseLinkedInUrnId(creativeUrn);

        if (creativeId && creativeName) {
          creativeMap.set(creativeId, creativeName);
        }
      });
    }

    return creativeMap;
  }

  private async fetchConversionMap(accessToken: string, accountId: string, conversionUrns: string[]) {
    const conversionIds = Array.from(new Set(
      conversionUrns
        .map((value) => parseLinkedInUrnId(value))
        .filter((value) => Boolean(value)),
    ));

    if (conversionIds.length === 0) {
      return new Map<string, { name: string; type: string | null }>();
    }

    const headers = buildLinkedInHeaders(accessToken, this.apiVersion);
    const accountUrn = `urn:li:sponsoredAccount:${accountId}`;
    const conversionMap = new Map<string, { name: string; type: string | null }>();

    for (const conversionIdChunk of chunkValues(conversionIds, 50)) {
      const response = await withRetry(() =>
        axios.get('https://api.linkedin.com/rest/conversions', {
          headers,
          params: {
            account: accountUrn,
            ids: `List(${conversionIdChunk.join(',')})`,
          },
        }));

      const results = response.data?.results && typeof response.data.results === 'object'
        ? response.data.results as Record<string, unknown>
        : {};

      Object.entries(results).forEach(([conversionId, conversion]) => {
        if (!conversion || typeof conversion !== 'object') {
          return;
        }

        const typedConversion = conversion as Record<string, unknown>;
        conversionMap.set(conversionId, {
          name: String(typedConversion.name || `Conversion ${conversionId}`),
          type: typeof typedConversion.type === 'string' ? typedConversion.type : null,
        });
      });
    }

    return conversionMap;
  }

  override buildAuthorizationUrl(state: string, redirectUri: string): string | null {
    if (!this.isLiveConfigured()) {
      return null;
    }

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: redirectUri,
      state,
      scope: 'r_ads r_ads_reporting',
    });

    return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
  }

  async connect(input: ProviderConnectInput): Promise<ProviderConnectResult> {
    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live connections`);
    }

    try {
      const payload = new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: input.redirectUri,
      });

      const response = await withRetry(() =>
        axios.post('https://www.linkedin.com/oauth/v2/accessToken', payload.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      );

      const expiresIn = safeNumber(response.data?.expires_in);
      const refreshTokenExpiresIn = safeNumber(response.data?.refresh_token_expires_in);

      return {
        accessToken: response.data?.access_token || null,
        refreshToken: response.data?.refresh_token || null,
        expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
        metadata: {
          source: 'live',
          apiVersion: this.apiVersion,
          scope: response.data?.scope,
          refreshTokenExpiresAt:
            refreshTokenExpiresIn > 0 ? new Date(Date.now() + refreshTokenExpiresIn * 1000).toISOString() : null,
        },
        mode: 'live',
      };
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  async refreshToken(connection: ProviderConnectionContext): Promise<ProviderRefreshResult> {
    if (this.shouldUseMockData(connection)) {
      return this.buildMockRefreshResult(connection);
    }

    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live token refresh`);
    }

    if (!connection.refreshToken) {
      throw new ProviderReconnectRequiredError('LinkedIn access token expired and must be reconnected');
    }

    try {
      const payload = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: connection.refreshToken,
        client_id: this.clientId,
        client_secret: this.clientSecret,
      });

      const response = await withRetry(() =>
        axios.post('https://www.linkedin.com/oauth/v2/accessToken', payload.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      );

      const expiresIn = safeNumber(response.data?.expires_in);
      const refreshTokenExpiresIn = safeNumber(response.data?.refresh_token_expires_in);

      return {
        accessToken: response.data?.access_token || connection.accessToken,
        refreshToken: response.data?.refresh_token || connection.refreshToken,
        expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : connection.expiresAt,
        metadata: {
          ...(connection.metadata || {}),
          source: 'live',
          apiVersion: this.apiVersion,
          scope: response.data?.scope || connection.metadata?.scope,
          refreshTokenExpiresAt:
            refreshTokenExpiresIn > 0 ? new Date(Date.now() + refreshTokenExpiresIn * 1000).toISOString() : null,
        },
      };
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override async listAdAccounts(connection: ProviderConnectionContext): Promise<ProviderAdAccount[]> {
    if (this.shouldUseMockData(connection)) {
      return this.listMockAdAccounts();
    }

    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live account sync`);
    }

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing LinkedIn access token');
    }

    try {
      const accounts = await this.fetchAllAdAccounts(connection.accessToken);
      return accounts.map((account) => ({
        accountId: requireProviderId(account.id),
        accountName: String(account.name || `LinkedIn Ads ${String(account.id || '')}`),
        currency: typeof account.currency === 'string' && account.currency.trim() ? account.currency.trim().toUpperCase() : null,
        timezone: typeof account.timeZone === 'string' && account.timeZone.trim()
          ? account.timeZone.trim()
          : typeof account.time_zone === 'string' && account.time_zone.trim()
            ? account.time_zone.trim()
            : null,
        metadata: {
          reference: account.reference,
          servingStatuses: account.servingStatuses,
          status: account.status,
          test: account.test,
          type: account.type,
        },
      }));
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override async fetchCampaignInsights(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportRow[]> {
    if (this.shouldUseMockData(connection)) {
      return this.buildMockCampaignInsights(account, dateRange);
    }

    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live reporting`);
    }

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing LinkedIn access token');
    }

    const accountId = parseLinkedInUrnId(account.accountId);
    const accountUrn = `urn:li:sponsoredAccount:${accountId}`;
    const headers = buildLinkedInHeaders(connection.accessToken, this.apiVersion);
    const timeGranularity = resolveLinkedInAnalyticsGranularity(dateRange);

    try {
      const [campaignMap, analyticsResponse] = await Promise.all([
        this.fetchCampaignMap(connection.accessToken, accountId),
        withRetry(() =>
          axios.get('https://api.linkedin.com/rest/adAnalytics', {
            headers,
            params: {
              q: 'analytics',
              pivot: 'CAMPAIGN',
              timeGranularity,
              dateRange: buildLinkedInDateRange(dateRange),
              accounts: `List(${accountUrn})`,
              fields: 'pivotValues,impressions,clicks,costInLocalCurrency,externalWebsiteConversions,conversionValueInLocalCurrency',
            },
          }),
        ),
      ]);

      const rows = await this.readAnalytics(analyticsResponse.data, 1, headers, accountUrn, dateRange);

      return rows.map((row) => {
        const pivotValues = Array.isArray(row.pivotValues) ? row.pivotValues : [];
        const campaignUrn = typeof pivotValues[0] === 'string' ? pivotValues[0] : '';
        const campaignId = parseLinkedInUrnId(campaignUrn);
        const campaign = campaignMap.get(campaignId);
        const spend = safeNumber(row.costInLocalCurrency);
        const impressions = Math.round(safeNumber(row.impressions));
        const clicks = Math.round(safeNumber(row.clicks));
        const conversions = safeNullable(row.externalWebsiteConversions);
        const revenue = safeNullable(row.conversionValueInLocalCurrency ?? row.conversion_value_in_local_currency);
        const status = campaign?.status || 'UNKNOWN';

        return {
          platform: 'linkedin',
          accountId,
          accountName: account.accountName,
          campaignId,
          campaignName: campaign?.name || campaignUrn || `LinkedIn campaign ${campaignId}`,
          status,
          ...pickLinkedInCampaignMetadata(campaign),
          spend: round(spend),
          impressions,
          clicks,
          ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
          cpc: clicks > 0 ? round(spend / clicks) : 0,
          cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
          conversions,
          cpa: safeRate(spend, conversions),
          instagramFollows: null,
          costPerInstagramFollow: null,
          revenue,
          roas: safeRate(revenue, spend),
          deltas: {},
          dataQualityFlags: buildLinkedInStatusQualityFlags(status),
        };
      });
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override async fetchCampaignInsightsTimeline(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportTimelinePoint[]> {
    if (this.shouldUseMockData(connection)) {
      return super.fetchCampaignInsightsTimeline(connection, account, dateRange);
    }

    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live reporting`);
    }

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing LinkedIn access token');
    }

    const accountId = parseLinkedInUrnId(account.accountId);
    const accountUrn = `urn:li:sponsoredAccount:${accountId}`;
    const headers = buildLinkedInHeaders(connection.accessToken, this.apiVersion);

    try {
      const [campaignMap, analyticsResponse] = await Promise.all([
        this.fetchCampaignMap(connection.accessToken, accountId),
        withRetry(() =>
          axios.get('https://api.linkedin.com/rest/adAnalytics', {
            headers,
            params: {
              q: 'analytics',
              pivot: 'CAMPAIGN',
              timeGranularity: 'DAILY',
              dateRange: buildLinkedInDateRange(dateRange),
              accounts: `List(${accountUrn})`,
              fields: 'dateRange,pivotValues,impressions,clicks,costInLocalCurrency,externalWebsiteConversions,conversionValueInLocalCurrency',
            },
          }),
        ),
      ]);

      const rows = await this.readAnalytics(analyticsResponse.data, 1, headers, accountUrn, dateRange);
      const pointMap = new Map<string, CampaignReportRow[]>();

      rows.forEach((row) => {
        const linkedInDateRange = row.dateRange && typeof row.dateRange === 'object'
          ? row.dateRange as Record<string, unknown>
          : null;
        const date = parseLinkedInDateValue(linkedInDateRange?.start) || parseLinkedInDateValue(linkedInDateRange?.end);

        if (!date || date < dateRange.start || date > dateRange.end) {
          throw new IncompleteProviderResponseError('LinkedIn returned an invalid daily date');
        }

        const pivotValues = Array.isArray(row.pivotValues) ? row.pivotValues : [];
        const campaignUrn = typeof pivotValues[0] === 'string' ? pivotValues[0] : '';
        const campaignId = parseLinkedInUrnId(campaignUrn);
        const campaign = campaignMap.get(campaignId);
        const spend = safeNumber(row.costInLocalCurrency);
        const impressions = Math.round(safeNumber(row.impressions));
        const clicks = Math.round(safeNumber(row.clicks));
        const conversions = safeNullable(row.externalWebsiteConversions);
        const revenue = safeNullable(row.conversionValueInLocalCurrency ?? row.conversion_value_in_local_currency);
        const status = campaign?.status || 'UNKNOWN';
        const pointRows = pointMap.get(date) || [];

        pointRows.push({
          platform: 'linkedin',
          accountId,
          accountName: account.accountName,
          campaignId,
          campaignName: campaign?.name || campaignUrn || `LinkedIn campaign ${campaignId}`,
          status,
          ...pickLinkedInCampaignMetadata(campaign),
          spend: round(spend),
          impressions,
          clicks,
          ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
          cpc: clicks > 0 ? round(spend / clicks) : 0,
          cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
          conversions,
          cpa: safeRate(spend, conversions),
          instagramFollows: null,
          costPerInstagramFollow: null,
          revenue,
          roas: safeRate(revenue, spend),
          rawPayload: row,
          deltas: {},
          dataQualityFlags: buildLinkedInStatusQualityFlags(status),
        });

        pointMap.set(date, pointRows);
      });

      return listDateRangeDays(dateRange).map((date) => ({
        date,
        rows: pointMap.get(date) || [],
      }));
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override async fetchPerformanceRows(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<PerformanceMetricRow[]> {
    if (this.shouldUseMockData(connection)) {
      return super.fetchPerformanceRows(connection, account, dateRange);
    }

    return (await this.loadPerformanceRows(connection, account, dateRange, false)).map(({ row }) => row);
  }

  override async fetchPerformanceRowsTimeline(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<PerformanceMetricTimelinePoint[]> {
    if (this.shouldUseMockData(connection)) {
      return super.fetchPerformanceRowsTimeline(connection, account, dateRange);
    }

    return groupPerformanceRowsByDay(await this.loadPerformanceRows(connection, account, dateRange, true), dateRange);
  }

  private async loadPerformanceRows(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
    daily: boolean,
  ): Promise<DatedPerformanceRow[]> {
    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live reporting`);
    }

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing LinkedIn access token');
    }

    const accountId = parseLinkedInUrnId(account.accountId);
    const accountUrn = `urn:li:sponsoredAccount:${accountId}`;
    const headers = buildLinkedInHeaders(connection.accessToken, this.apiVersion);
    const timeGranularity = daily ? 'DAILY' : resolveLinkedInAnalyticsGranularity(dateRange);

    try {
      const campaignMap = await this.fetchCampaignMap(connection.accessToken, accountId);
      const analyticsResponse = await withRetry(() =>
        axios.get('https://api.linkedin.com/rest/adAnalytics', {
          headers,
          params: {
            q: 'statistics',
            pivots: 'List(CAMPAIGN,CREATIVE)',
            timeGranularity,
            dateRange: buildLinkedInDateRange(dateRange),
            accounts: `List(${accountUrn})`,
            fields: `${daily ? 'dateRange,' : ''}pivotValues,impressions,clicks,costInLocalCurrency,externalWebsiteConversions,conversionValueInLocalCurrency`,
          },
        }),
      );

      const rows = await this.readAnalytics(analyticsResponse.data, 2, headers, accountUrn, dateRange);
      const creativeUrns = rows.flatMap((row) => {
        const pivotValues = Array.isArray(row.pivotValues) ? row.pivotValues : [];
        const creativeUrn = typeof pivotValues[1] === 'string' ? pivotValues[1] : '';
        return creativeUrn ? [creativeUrn] : [];
      });

      let creativeMap = new Map<string, string>();
      if (creativeUrns.length > 0) {
        try {
          creativeMap = await this.fetchCreativeMap(connection.accessToken, accountId, creativeUrns);
        } catch {
          creativeMap = new Map<string, string>();
        }
      }

      return rows.map((row): DatedPerformanceRow => {
        const pivotValues = Array.isArray(row.pivotValues) ? row.pivotValues : [];
        const campaignUrn = typeof pivotValues[0] === 'string' ? pivotValues[0] : '';
        const creativeUrn = typeof pivotValues[1] === 'string' ? pivotValues[1] : '';
        const campaignId = parseLinkedInUrnId(campaignUrn);
        const creativeId = parseLinkedInUrnId(creativeUrn);
        const campaign = campaignMap.get(campaignId);
        const resolvedCampaignName = campaign?.name || campaignUrn || `LinkedIn campaign ${campaignId}`;
        const entity = buildLinkedInPerformanceEntity(
          creativeId,
          creativeMap.get(creativeId) || null,
          campaignId,
          resolvedCampaignName,
        );
        const spend = safeNumber(row.costInLocalCurrency);
        const impressions = Math.round(safeNumber(row.impressions));
        const clicks = Math.round(safeNumber(row.clicks));
        const conversions = safeNullable(row.externalWebsiteConversions);
        const revenue = safeNullable(row.conversionValueInLocalCurrency ?? row.conversion_value_in_local_currency);
        const status = campaign?.status || 'UNKNOWN';

        const period = row.dateRange as Record<string, unknown> | undefined;
        const date = daily ? parseLinkedInDateValue(period?.start) || parseLinkedInDateValue(period?.end) || '' : null;
        return { date, row: {
          platform: 'linkedin',
          accountId,
          accountName: account.accountName,
          ...entity,
          campaignId,
          campaignName: resolvedCampaignName,
          status,
          ...pickLinkedInCampaignMetadata(campaign),
          spend: round(spend),
          impressions,
          clicks,
          ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
          cpc: clicks > 0 ? round(spend / clicks) : 0,
          cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
          conversions,
          cpa: safeRate(spend, conversions),
          instagramFollows: null,
          costPerInstagramFollow: null,
          revenue,
          roas: safeRate(revenue, spend),
          dataQualityFlags: [
            ...buildLinkedInStatusQualityFlags(status),
            ...(!creativeId ? ['incomplete_retrieval'] : []),
          ],
        } };
      });
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override async fetchCampaignInsightsHourly(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportHourlyPoint[]> {
    if (this.shouldUseMockData(connection)) {
      return this.buildMockCampaignInsightsHourly(account, dateRange);
    }

    return super.fetchCampaignInsightsHourly(connection, account, dateRange);
  }

  async fetchConversionBreakdown(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<ProviderConversionBreakdownResult> {
    if (this.shouldUseMockData(connection)) {
      return this.buildMockConversionBreakdown(account, dateRange);
    }

    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live reporting`);
    }

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing LinkedIn access token');
    }

    const accountId = parseLinkedInUrnId(account.accountId);
    const accountUrn = `urn:li:sponsoredAccount:${accountId}`;
    const headers = buildLinkedInHeaders(connection.accessToken, this.apiVersion);
    const timeGranularity = resolveLinkedInAnalyticsGranularity(dateRange);

    try {
      const campaignMap = await this.fetchCampaignMap(connection.accessToken, accountId);
      const analyticsResponse = await withRetry(() =>
        axios.get('https://api.linkedin.com/rest/adAnalytics', {
          headers,
          params: {
            q: 'statistics',
            pivots: 'List(CAMPAIGN,CONVERSION)',
            timeGranularity,
            dateRange: buildLinkedInDateRange(dateRange),
            accounts: `List(${accountUrn})`,
            fields: 'pivotValues,externalWebsiteConversions,conversionValueInLocalCurrency',
          },
        }),
      );

      const rows = await this.readAnalytics(analyticsResponse.data, 2, headers, accountUrn, dateRange);

      const conversionUrns = rows
        .map((row) => {
          const pivotValues = Array.isArray(row.pivotValues) ? row.pivotValues : [];
          return typeof pivotValues[1] === 'string' ? pivotValues[1] : '';
        })
        .filter((value) => Boolean(value));

      let conversionLookupFailed = false;
      let conversionMap = new Map<string, { name: string; type: string | null }>();

      try {
        conversionMap = await this.fetchConversionMap(connection.accessToken, accountId, conversionUrns);
      } catch (error) {
        throwIfReconnectRequired(error);
        conversionLookupFailed = true;
      }

      const breakdownRows = rows.flatMap((row) => {
        const pivotValues = Array.isArray(row.pivotValues) ? row.pivotValues : [];
        const campaignUrn = typeof pivotValues[0] === 'string' ? pivotValues[0] : '';
        const conversionUrn = typeof pivotValues[1] === 'string' ? pivotValues[1] : '';
        const campaignId = parseLinkedInUrnId(campaignUrn);
        const campaign = campaignMap.get(campaignId);
        const count = safeNullable(row.externalWebsiteConversions);

        if (!conversionUrn || count === null || count <= 0) {
          return [];
        }

        const conversionId = parseLinkedInUrnId(conversionUrn);
        const conversion = conversionMap.get(conversionId);
        const conversionTypeLabel = conversion?.type ? humanizeMetricToken(conversion.type) : null;
        const conversionLabel = conversion?.name || (conversionId ? `Conversion ${conversionId}` : conversionUrn);
        const sourceLabel = conversion
          ? conversionTypeLabel && conversionTypeLabel !== conversionLabel
            ? conversionTypeLabel
            : null
          : conversionUrn;
        const status = campaign?.status || 'UNKNOWN';

        return [{
          platform: 'linkedin',
          accountId,
          accountName: account.accountName,
          campaignId,
          campaignName: campaign?.name || campaignUrn || `LinkedIn campaign ${campaignId}`,
          status,
          conversionKey: conversionUrn,
          conversionLabel,
          sourceLabel,
          count,
          value: safeNullable(row.conversionValueInLocalCurrency ?? row.conversion_value_in_local_currency),
          availability: conversion ? 'full' as const : 'partial' as const,
          metadata: {
            conversionType: conversion?.type || null,
            conversionUrn,
          },
          dataQualityFlags: buildLinkedInStatusQualityFlags(status),
        } satisfies ConversionBreakdownRow];
      });

      const unresolvedRowCount = breakdownRows.filter((row) => row.availability === 'partial').length;
      const incompletePivots = rows.some((row) => !Array.isArray(row.pivotValues) || !row.pivotValues[1]);

      return {
        availability: conversionLookupFailed || incompletePivots || unresolvedRowCount > 0 ? 'partial' : 'available',
        ...(conversionLookupFailed || unresolvedRowCount > 0
          ? { notes: ['LinkedIn could not resolve some conversion names for this account, so a few labels may remain technical.'] }
          : {}),
        rows: breakdownRows,
      };
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }
}

function buildLinkedInStatusQualityFlags(status: string) {
  return status === 'UNKNOWN' ? ['unknown_provider_status'] : [];
}
