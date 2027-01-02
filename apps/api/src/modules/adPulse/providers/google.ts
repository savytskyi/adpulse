import { readProviderVersion } from '../../../config/providerVersions';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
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
import {
  BaseAdsProvider,
  groupPerformanceRowsByDay,
  type DatedPerformanceRow,
  ProviderConfigurationError,
  getDayOfWeekIndex,
  getPlatformDisplayName,
  humanizeMetricToken,
  listDateRangeDays,
  parseDateOnlyBucket,
  round,
  safeNullable,
  safeNumber,
  safeRate,
  throwIfGoogleConfigurationError,
  throwIfReconnectRequired,
  requireProviderRows,
  validateProviderNumbers,
  requireProviderId,
  IncompleteProviderResponseError,
  withRetry,
} from './internal';
import { fetchGoogleIdentity, getGoogleAdsClientId } from './googleIdentity';

function readGoogleString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const knownGoogleCampaignStatuses = new Set(['ENABLED', 'PAUSED', 'REMOVED', 'UNKNOWN', 'UNSPECIFIED']);

function normalizeGoogleCampaignStatus(value: unknown): string {
  const status = readGoogleString(value)?.toUpperCase();
  return status && knownGoogleCampaignStatuses.has(status) ? status : 'UNKNOWN';
}

function readGoogleBudgetMinorFromMicros(value: unknown): number | null {
  const micros = safeNullable(value);
  return micros === null ? null : Math.round(micros / 10_000);
}

function normalizeGoogleDate(value: unknown): string | null {
  const text = readGoogleString(value);
  if (!text) {
    return null;
  }

  if (/^\d{8}$/.test(text)) {
    return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  }

  return parseDateOnlyBucket(text);
}

function resolveGoogleCampaignMetadata(
  campaign: Record<string, unknown>,
  campaignBudget: Record<string, unknown>,
): Partial<CampaignMetadataFields> {
  const channelType = readGoogleString(campaign.advertisingChannelType ?? campaign.advertising_channel_type);
  const channelSubtype = readGoogleString(campaign.advertisingChannelSubType ?? campaign.advertising_channel_sub_type);

  return {
    objective: channelSubtype ? `${channelType || 'UNKNOWN'}:${channelSubtype}` : channelType,
    optimizationGoal: channelSubtype,
    bidStrategy: readGoogleString(campaign.biddingStrategyType ?? campaign.bidding_strategy_type),
    dailyBudgetMinor: readGoogleBudgetMinorFromMicros(campaignBudget.amountMicros ?? campaignBudget.amount_micros),
    lifetimeBudgetMinor: null,
    startDate: normalizeGoogleDate(campaign.startDate ?? campaign.start_date),
    endDate: normalizeGoogleDate(campaign.endDate ?? campaign.end_date),
  };
}

function buildStatusQualityFlags(status: string) {
  return status === 'UNKNOWN' ? ['unknown_provider_status'] : [];
}

function readGoogleAdsStreamResults(payload: unknown): Record<string, unknown>[] {
  const batches = Array.isArray(payload) ? payload : [payload];

  return requireProviderRows(batches).flatMap((batch) => {
    if (batch.error || batch.nextPageToken || batch.next_page_token) {
      throw new IncompleteProviderResponseError('Google Ads returned an incomplete stream');
    }
    if (batch.results === undefined && typeof (batch.fieldMask ?? batch.field_mask) === 'string') {
      return [];
    }
    return requireProviderRows(batch.results);
  });
}

function readGoogleReportMetrics(value: unknown) {
  const [metrics] = requireProviderRows([value]);
  validateProviderNumbers(metrics, [
    'impressions', 'clicks', 'costMicros', 'cost_micros', 'conversions',
    'conversionsValue', 'conversions_value', 'allConversions', 'all_conversions',
    'allConversionsValue', 'all_conversions_value',
  ]);
  return metrics;
}

export class GoogleAdsProvider extends BaseAdsProvider {
  constructor() {
    super('google');
  }

  private async fetchCustomerAccountMetadata(
    accountId: string,
    resourceName: string,
    headers: Record<string, string>,
  ): Promise<ProviderAdAccount> {
    const query = [
      'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone,',
      'customer.resource_name, customer.manager, customer.test_account',
      'FROM customer',
    ].join(' ');

    const response = await withRetry(() =>
      axios.post(
        `https://googleads.googleapis.com/${this.apiVersion}/customers/${accountId}/googleAds:searchStream`,
        { query },
        { headers },
      ),
    );

    const [result] = readGoogleAdsStreamResults(response.data);
    const customer = result?.customer && typeof result.customer === 'object'
      ? (result.customer as Record<string, unknown>)
      : {};
    const discoveredAccountId = customer.id === null || customer.id === undefined || customer.id === ''
      ? accountId
      : String(customer.id);

    if (discoveredAccountId !== accountId) throw new IncompleteProviderResponseError('Google Ads returned metadata for a different account');

    return {
      accountId: discoveredAccountId,
      accountName: readGoogleString(customer.descriptiveName ?? customer.descriptive_name) || discoveredAccountId,
      currency: readGoogleString(customer.currencyCode ?? customer.currency_code),
      timezone: readGoogleString(customer.timeZone ?? customer.time_zone),
      metadata: {
        resourceName,
        customer,
      },
    };
  }

  private get clientId(): string {
    return getGoogleAdsClientId();
  }

  private get clientSecret(): string {
    return process.env.AD_PULSE_GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '';
  }

  private get developerToken(): string {
    return process.env.AD_PULSE_GOOGLE_ADS_DEVELOPER_TOKEN?.trim() || process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim() || '';
  }

  private get apiVersion(): string {
    return readProviderVersion('googleAds');
  }

  private get loginCustomerId(): string {
    return process.env.AD_PULSE_GOOGLE_ADS_LOGIN_CUSTOMER_ID || '';
  }

  private requestHeaders(connection: ProviderConnectionContext): Record<string, string> {
    const developerToken = this.developerToken;
    const loginCustomerId = this.loginCustomerId;
    return {
      Authorization: `Bearer ${connection.accessToken}`,
      ...(developerToken ? { 'developer-token': developerToken } : {}),
      ...(loginCustomerId ? { 'login-customer-id': loginCustomerId } : {}),
    };
  }

  private isLiveConfigured(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  override buildAuthorizationUrl(state: string, redirectUri: string): string | null {
    if (!this.isLiveConfigured()) {
      return null;
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      scope: 'https://www.googleapis.com/auth/adwords profile email',
      state,
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async connect(input: ProviderConnectInput): Promise<ProviderConnectResult> {
    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live connections`);
    }

    try {
      const payload = new URLSearchParams({
        code: input.code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: input.redirectUri,
        grant_type: 'authorization_code',
      });

      const response = await withRetry(() =>
        axios.post('https://oauth2.googleapis.com/token', payload.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      );

      const expiresIn = safeNumber(response.data?.expires_in);

      return {
        accessToken: response.data?.access_token || null,
        refreshToken: response.data?.refresh_token || null,
        expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
        externalUserId: await fetchGoogleIdentity(response.data?.access_token) ?? undefined,
        metadata: { source: 'live', tokenType: response.data?.token_type },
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

    try {
      const payload = new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: connection.refreshToken || '',
        grant_type: 'refresh_token',
      });

      const response = await withRetry(() =>
        axios.post('https://oauth2.googleapis.com/token', payload.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      );

      return {
        accessToken: response.data?.access_token || connection.accessToken,
        refreshToken: connection.refreshToken,
        expiresAt: new Date(Date.now() + safeNumber(response.data?.expires_in || 0) * 1000),
        // For connections from before the identity was stored.
        externalUserId: connection.externalUserId ? undefined : await fetchGoogleIdentity(response.data?.access_token) ?? undefined,
        metadata: connection.metadata,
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

    try {
      const headers = this.requestHeaders(connection);

      const response = await withRetry(() =>
        axios.get(`https://googleads.googleapis.com/${this.apiVersion}/customers:listAccessibleCustomers`, {
          headers,
        }),
      );

      const resourceNames: unknown = response.data?.resourceNames;
      if (!Array.isArray(resourceNames) || resourceNames.some((name) => typeof name !== 'string' || !/^customers\/\d+$/.test(name))) {
        throw new IncompleteProviderResponseError('Google Ads returned an invalid customer listing');
      }
      const accounts: ProviderAdAccount[] = [];

      for (const resourceName of resourceNames) {
        const accountId = resourceName.split('/').pop() || resourceName;
        accounts.push(await this.fetchCustomerAccountMetadata(accountId, resourceName, headers));
      }

      return accounts;
    } catch (error) {
      throwIfGoogleConfigurationError(error);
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

    try {
      const query = [
        'SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.advertising_channel_sub_type,',
        'campaign.bidding_strategy_type, campaign_budget.amount_micros, metrics.impressions, metrics.clicks,',
        'metrics.cost_micros, metrics.ctr, metrics.average_cpc, metrics.average_cpm,',
        'metrics.conversions, metrics.conversions_value',
        'FROM campaign',
        `WHERE segments.date BETWEEN '${dateRange.start}' AND '${dateRange.end}'`,
      ].join(' ');

      const headers = this.requestHeaders(connection);

      const response = await withRetry(() =>
        axios.post(
          `https://googleads.googleapis.com/${this.apiVersion}/customers/${account.accountId}/googleAds:searchStream`,
          { query },
          { headers },
        ),
      );

      const results = readGoogleAdsStreamResults(response.data);

      return results.map((result) => {
        const campaign = (result.campaign || {}) as Record<string, unknown>;
        requireProviderId(campaign.id);
        const campaignBudget = (result.campaignBudget || result.campaign_budget || {}) as Record<string, unknown>;
        const metrics = readGoogleReportMetrics(result.metrics);
        const impressions = Math.round(safeNumber(metrics.impressions));
        const clicks = Math.round(safeNumber(metrics.clicks));
        const spend = safeNumber(metrics.costMicros ?? metrics.cost_micros) / 1_000_000;
        const conversions = safeNullable(metrics.conversions);
        const revenue = safeNullable(metrics.conversionsValue ?? metrics.conversions_value);

        const status = normalizeGoogleCampaignStatus(campaign.status);

        return {
          platform: 'google',
          accountId: account.accountId,
          accountName: account.accountName,
          campaignId: String(campaign.id || ''),
          campaignName: String(campaign.name || 'Untitled campaign'),
          status,
          ...resolveGoogleCampaignMetadata(campaign, campaignBudget),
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
          dataQualityFlags: buildStatusQualityFlags(status),
        };
      });
    } catch (error) {
      throwIfGoogleConfigurationError(error);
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

    try {
      const query = [
        'SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.advertising_channel_sub_type,',
        `campaign.bidding_strategy_type, campaign_budget.amount_micros, ${daily ? 'segments.date, ' : ''}ad_group.id, ad_group.name, metrics.impressions, metrics.clicks,`,
        'metrics.cost_micros, metrics.ctr, metrics.average_cpc, metrics.average_cpm,',
        'metrics.conversions, metrics.conversions_value',
        'FROM ad_group',
        `WHERE segments.date BETWEEN '${dateRange.start}' AND '${dateRange.end}'`,
      ].join(' ');

      const headers = this.requestHeaders(connection);

      const response = await withRetry(() =>
        axios.post(
          `https://googleads.googleapis.com/${this.apiVersion}/customers/${account.accountId}/googleAds:searchStream`,
          { query },
          { headers },
        ),
      );

      const results = readGoogleAdsStreamResults(response.data);

      return results.map((result): DatedPerformanceRow => {
        const campaign = (result.campaign || {}) as Record<string, unknown>;
        requireProviderId(campaign.id);
        const campaignBudget = (result.campaignBudget || result.campaign_budget || {}) as Record<string, unknown>;
        const adGroup = (result.adGroup || result.ad_group || {}) as Record<string, unknown>;
        const metrics = readGoogleReportMetrics(result.metrics);
        const impressions = Math.round(safeNumber(metrics.impressions));
        const clicks = Math.round(safeNumber(metrics.clicks));
        const spend = safeNumber(metrics.costMicros ?? metrics.cost_micros) / 1_000_000;
        const conversions = safeNullable(metrics.conversions);
        const revenue = safeNullable(metrics.conversionsValue ?? metrics.conversions_value);

        const status = normalizeGoogleCampaignStatus(campaign.status);

        const segments = (result.segments || {}) as Record<string, unknown>;
        return { date: daily ? requireProviderId(segments.date) : null, row: {
          platform: 'google',
          accountId: account.accountId,
          accountName: account.accountName,
          entityLevel: 'subcampaign',
          entityId: String(adGroup.id || ''),
          entityName: String(adGroup.name || 'Untitled ad group'),
          entityType: 'google_ad_group',
          campaignId: String(campaign.id || ''),
          campaignName: String(campaign.name || 'Untitled campaign'),
          status,
          ...resolveGoogleCampaignMetadata(campaign, campaignBudget),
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
          dataQualityFlags: buildStatusQualityFlags(status),
        } };
      });
    } catch (error) {
      throwIfGoogleConfigurationError(error);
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

    try {
      const query = [
        'SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.advertising_channel_sub_type,',
        'campaign.bidding_strategy_type, campaign_budget.amount_micros, segments.date, metrics.impressions, metrics.clicks,',
        'metrics.cost_micros, metrics.ctr, metrics.average_cpc, metrics.average_cpm,',
        'metrics.conversions, metrics.conversions_value',
        'FROM campaign',
        `WHERE segments.date BETWEEN '${dateRange.start}' AND '${dateRange.end}'`,
      ].join(' ');

      const headers = this.requestHeaders(connection);

      const response = await withRetry(() =>
        axios.post(
          `https://googleads.googleapis.com/${this.apiVersion}/customers/${account.accountId}/googleAds:searchStream`,
          { query },
          { headers },
        ),
      );

      const results = readGoogleAdsStreamResults(response.data);
      const pointMap = new Map<string, CampaignReportRow[]>();

      results.forEach((result) => {
        const campaign = (result.campaign || {}) as Record<string, unknown>;
        requireProviderId(campaign.id);
        const campaignBudget = (result.campaignBudget || result.campaign_budget || {}) as Record<string, unknown>;
        const metrics = readGoogleReportMetrics(result.metrics);
        const segments = (result.segments || {}) as Record<string, unknown>;
        const impressions = Math.round(safeNumber(metrics.impressions));
        const clicks = Math.round(safeNumber(metrics.clicks));
        const spend = safeNumber(metrics.costMicros ?? metrics.cost_micros) / 1_000_000;
        const conversions = safeNullable(metrics.conversions);
        const revenue = safeNullable(metrics.conversionsValue ?? metrics.conversions_value);
        const date = requireProviderId(segments.date);
        if (date < dateRange.start || date > dateRange.end) throw new IncompleteProviderResponseError('Google Ads returned an invalid daily date');
        const rows = pointMap.get(date) || [];

        const status = normalizeGoogleCampaignStatus(campaign.status);

        rows.push({
          platform: 'google',
          accountId: account.accountId,
          accountName: account.accountName,
          campaignId: String(campaign.id || ''),
          campaignName: String(campaign.name || 'Untitled campaign'),
          status,
          ...resolveGoogleCampaignMetadata(campaign, campaignBudget),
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
          rawPayload: result,
          deltas: {},
          dataQualityFlags: buildStatusQualityFlags(status),
        });

        pointMap.set(date, rows);
      });

      return listDateRangeDays(dateRange).map((date) => ({
        date,
        rows: pointMap.get(date) || [],
      }));
    } catch (error) {
      throwIfGoogleConfigurationError(error);
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  async fetchCampaignInsightsHourly(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<CampaignReportHourlyPoint[]> {
    if (this.shouldUseMockData(connection)) {
      return this.buildMockCampaignInsightsHourly(account, dateRange);
    }

    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live reporting`);
    }

    try {
      const query = [
        'SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.advertising_channel_sub_type,',
        'campaign.bidding_strategy_type, campaign_budget.amount_micros, segments.date, segments.day_of_week, segments.hour, metrics.impressions, metrics.clicks,',
        'metrics.cost_micros, metrics.ctr, metrics.average_cpc, metrics.average_cpm,',
        'metrics.conversions, metrics.conversions_value',
        'FROM campaign',
        `WHERE segments.date BETWEEN '${dateRange.start}' AND '${dateRange.end}'`,
      ].join(' ');

      const headers = this.requestHeaders(connection);

      const response = await withRetry(() =>
        axios.post(
          `https://googleads.googleapis.com/${this.apiVersion}/customers/${account.accountId}/googleAds:searchStream`,
          { query },
          { headers },
        ),
      );

      const results = readGoogleAdsStreamResults(response.data);
      const pointMap = new Map<string, CampaignReportRow[]>();

      results.forEach((result) => {
        const campaign = (result.campaign || {}) as Record<string, unknown>;
        requireProviderId(campaign.id);
        const campaignBudget = (result.campaignBudget || result.campaign_budget || {}) as Record<string, unknown>;
        const metrics = readGoogleReportMetrics(result.metrics);
        const segments = (result.segments || {}) as Record<string, unknown>;
        const impressions = Math.round(safeNumber(metrics.impressions));
        const clicks = Math.round(safeNumber(metrics.clicks));
        const spend = safeNumber(metrics.costMicros ?? metrics.cost_micros) / 1_000_000;
        const conversions = safeNullable(metrics.conversions);
        const revenue = safeNullable(metrics.conversionsValue ?? metrics.conversions_value);
        const hour = Math.round(safeNumber(segments.hour));
        const date = requireProviderId(segments.date);
        if (date < dateRange.start || date > dateRange.end) throw new IncompleteProviderResponseError('Google Ads returned an invalid daily date');
        const dayOfWeek = getDayOfWeekIndex(String(segments.dayOfWeek ?? segments.day_of_week ?? date));
        const key = `${dayOfWeek}:${hour}:${date}`;
        const rows = pointMap.get(key) || [];

        const status = normalizeGoogleCampaignStatus(campaign.status);

        rows.push({
          platform: 'google',
          accountId: account.accountId,
          accountName: account.accountName,
          campaignId: String(campaign.id || ''),
          campaignName: String(campaign.name || 'Untitled campaign'),
          status,
          ...resolveGoogleCampaignMetadata(campaign, campaignBudget),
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
          dataQualityFlags: buildStatusQualityFlags(status),
        });

        pointMap.set(key, rows);
      });

      return Array.from(pointMap.entries()).map(([key, rows]) => {
        const [dayOfWeek, hour, date] = key.split(':');
        return {
          date,
          dayOfWeek: Number(dayOfWeek),
          hour: Number(hour),
          rows,
        } satisfies CampaignReportHourlyPoint;
      });
    } catch (error) {
      throwIfGoogleConfigurationError(error);
      throwIfReconnectRequired(error);
      throw error;
    }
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

    try {
      const query = [
        'SELECT campaign.id, campaign.name, campaign.status, segments.conversion_action, segments.conversion_action_name, segments.conversion_action_category,',
        'metrics.conversions, metrics.conversions_value',
        'FROM campaign',
        `WHERE segments.date BETWEEN '${dateRange.start}' AND '${dateRange.end}'`,
      ].join(' ');
      const headers = this.requestHeaders(connection);

      const response = await withRetry(() =>
        axios.post(
          `https://googleads.googleapis.com/${this.apiVersion}/customers/${account.accountId}/googleAds:searchStream`,
          { query },
          { headers },
        ),
      );
      const results = readGoogleAdsStreamResults(response.data);

      return {
        availability: 'available',
        rows: results.flatMap((result) => {
          const campaign = (result.campaign || {}) as Record<string, unknown>;
        requireProviderId(campaign.id);
          const metrics = readGoogleReportMetrics(result.metrics);
          const segments = (result.segments || {}) as Record<string, unknown>;
          const count = safeNullable(metrics.conversions);
          if (count === null || count <= 0) {
            return [];
          }

          const rawConversionAction = segments.conversionAction ?? segments.conversion_action;
          const rawConversionActionName = segments.conversionActionName ?? segments.conversion_action_name;
          const rawCategory = segments.conversionActionCategory ?? segments.conversion_action_category;
          const conversionKey = String(rawConversionAction || rawConversionActionName || 'unknown_conversion');
          const conversionLabel = String(rawConversionActionName || conversionKey);
          const category = String(rawCategory || '').trim();

          const status = normalizeGoogleCampaignStatus(campaign.status);

          return [{
            platform: 'google',
            accountId: account.accountId,
            accountName: account.accountName,
            campaignId: String(campaign.id || ''),
            campaignName: String(campaign.name || 'Untitled campaign'),
            status,
            conversionKey,
            conversionLabel,
            sourceLabel: category ? humanizeMetricToken(category) : null,
            count,
            value: safeNullable(metrics.conversionsValue ?? metrics.conversions_value),
            availability: 'full' as const,
            metadata: null,
            dataQualityFlags: buildStatusQualityFlags(status),
          } satisfies ConversionBreakdownRow];
        }),
      };
    } catch (error) {
      throwIfGoogleConfigurationError(error);
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override supportsHourlyBreakdown(): boolean {
    return true;
  }

}
