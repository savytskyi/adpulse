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
  ProviderReconnectRequiredError,
  buildRedditHeaders,
  getPlatformDisplayName,
  listDateRangeDays,
  parseDateHourBucket,
  round,
  safeNumber,
  safeRate,
  throwIfReconnectRequired,
  toRedditNextUrl,
  IncompleteProviderResponseError,
  requireProviderRows,
  validateProviderNumbers,
  requireProviderId,
  visitProviderPage,
  withRetry,
} from './internal';

const redditCoreOutcomeFields = [
  'SPEND',
  'IMPRESSIONS',
  'CLICKS',
  'CTR',
  'CPC',
  'ECPM',
  'KEY_CONVERSION_TOTAL_COUNT',
  'CONVERSION_PURCHASE_TOTAL_VALUE',
  'CONVERSION_ROAS',
] as const;

const redditCampaignReportFields = ['CAMPAIGN_ID', ...redditCoreOutcomeFields] as const;
const redditTimelineReportFields = ['CAMPAIGN_ID', 'DATE', ...redditCoreOutcomeFields] as const;
const redditHourlyReportFields = ['CAMPAIGN_ID', 'HOUR', ...redditCoreOutcomeFields] as const;
const redditAdGroupPerformanceFields = ['CAMPAIGN_ID', 'AD_GROUP_ID', ...redditCoreOutcomeFields] as const;

type RedditConversionMetricConfig = {
  conversionKey: string;
  conversionLabel: string;
  countFields: string[];
  valueField?: string;
  ecpaField?: string;
};

type RedditCampaignMetadata = Partial<CampaignMetadataFields> & {
  name: string;
  status: string;
};

type RedditAdGroupMetadata = Partial<CampaignMetadataFields> & {
  campaignId: string;
  name: string;
  status: string;
};

const redditStandardConversionMetricConfigs: RedditConversionMetricConfig[] = [
  {
    conversionKey: 'reddit_add_to_cart',
    conversionLabel: 'Add To Cart',
    countFields: ['CONVERSION_ADD_TO_CART_CLICKS', 'CONVERSION_ADD_TO_CART_VIEWS'],
    valueField: 'CONVERSION_ADD_TO_CART_TOTAL_VALUE',
    ecpaField: 'CONVERSION_ADD_TO_CART_ECPA',
  },
  {
    conversionKey: 'reddit_add_to_wishlist',
    conversionLabel: 'Add To Wishlist',
    countFields: ['CONVERSION_ADD_TO_WISHLIST_CLICKS', 'CONVERSION_ADD_TO_WISHLIST_VIEWS'],
    valueField: 'CONVERSION_ADD_TO_WISHLIST_TOTAL_VALUE',
    ecpaField: 'CONVERSION_ADD_TO_WISHLIST_ECPA',
  },
  {
    conversionKey: 'reddit_custom',
    conversionLabel: 'Custom',
    countFields: ['CONVERSION_CUSTOM_CLICKS', 'CONVERSION_CUSTOM_VIEWS'],
    valueField: 'CONVERSION_CUSTOM_TOTAL_VALUE',
    ecpaField: 'CONVERSION_CUSTOM_ECPA',
  },
  {
    conversionKey: 'reddit_lead',
    conversionLabel: 'Lead',
    countFields: ['CONVERSION_LEAD_CLICKS', 'CONVERSION_LEAD_VIEWS'],
    valueField: 'CONVERSION_LEAD_TOTAL_VALUE',
    ecpaField: 'CONVERSION_LEAD_ECPA',
  },
  {
    conversionKey: 'reddit_page_visit',
    conversionLabel: 'Page Visit',
    countFields: ['CONVERSION_PAGE_VISIT_CLICKS', 'CONVERSION_PAGE_VISIT_VIEWS'],
    ecpaField: 'CONVERSION_PAGE_VISIT_ECPA',
  },
  {
    conversionKey: 'reddit_purchase',
    conversionLabel: 'Purchase',
    countFields: ['CONVERSION_PURCHASE_CLICKS', 'CONVERSION_PURCHASE_VIEWS'],
    valueField: 'CONVERSION_PURCHASE_TOTAL_VALUE',
    ecpaField: 'CONVERSION_PURCHASE_ECPA',
  },
  {
    conversionKey: 'reddit_search',
    conversionLabel: 'Search',
    countFields: ['CONVERSION_SEARCH_CLICKS', 'CONVERSION_SEARCH_VIEWS'],
    ecpaField: 'CONVERSION_SEARCH_ECPA',
  },
  {
    conversionKey: 'reddit_sign_up',
    conversionLabel: 'Sign Up',
    countFields: ['CONVERSION_SIGN_UP_CLICKS', 'CONVERSION_SIGN_UP_VIEWS'],
    valueField: 'CONVERSION_SIGNUP_TOTAL_VALUE',
    ecpaField: 'CONVERSION_SIGN_UP_ECPA',
  },
  {
    conversionKey: 'reddit_view_content',
    conversionLabel: 'View Content',
    countFields: ['CONVERSION_VIEW_CONTENT_CLICKS', 'CONVERSION_VIEW_CONTENT_VIEWS'],
    ecpaField: 'CONVERSION_VIEW_CONTENT_ECPA',
  },
];

const redditCustomEventConversionMetricConfigs: RedditConversionMetricConfig[] = Array.from({ length: 20 }, (_, index) => {
  const eventNumber = index + 1;
  return {
    conversionKey: `reddit_custom_event_${eventNumber}`,
    conversionLabel: `Custom Event ${eventNumber}`,
    countFields: [
      `CONVERSION_CUSTOM_EVENT_${eventNumber}_CLICKS`,
      `CONVERSION_CUSTOM_EVENT_${eventNumber}_VIEWS`,
    ],
    valueField: `CONVERSION_CUSTOM_EVENT_${eventNumber}_TOTAL_VALUE`,
    ecpaField: `CONVERSION_CUSTOM_EVENT_${eventNumber}_ECPA`,
  } satisfies RedditConversionMetricConfig;
});

const redditConversionMetricConfigs = [
  ...redditStandardConversionMetricConfigs,
  ...redditCustomEventConversionMetricConfigs,
];

const redditAggregateKeyConversionMetricConfig: RedditConversionMetricConfig = {
  conversionKey: 'reddit_key_conversion',
  conversionLabel: 'Key Conversion',
  countFields: ['KEY_CONVERSION_TOTAL_COUNT'],
  ecpaField: 'KEY_CONVERSION_ECPA',
};

const redditConversionBreakdownFields = Array.from(new Set([
  'CAMPAIGN_ID',
  ...redditConversionMetricConfigs.flatMap((config) => [
    ...config.countFields,
    ...(config.valueField ? [config.valueField] : []),
    ...(config.ecpaField ? [config.ecpaField] : []),
  ]),
  ...redditAggregateKeyConversionMetricConfig.countFields,
  ...(redditAggregateKeyConversionMetricConfig.ecpaField ? [redditAggregateKeyConversionMetricConfig.ecpaField] : []),
]));

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsed = safeNumber(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRedditMicroCurrency(value: unknown): number | null {
  const amount = toNullableNumber(value);
  return amount === null ? null : round(amount / 1_000_000);
}

function normalizeRedditMinorCurrency(value: unknown): number | null {
  const amount = toNullableNumber(value);
  return amount === null ? null : round(amount / 100);
}

function readRedditMetricField(metric: Record<string, unknown>, field: string): unknown {
  return metric[field.toLowerCase()] ?? metric[field] ?? null;
}

function parseDateOnlyBucket(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const match = value.match(/(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || null;
}

function readRedditString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeRedditMicroCurrencyToMinor(value: unknown): number | null {
  const amount = toNullableNumber(value);
  return amount === null ? null : Math.round(amount / 10_000);
}

function normalizeRedditStandardCurrencyToMinor(value: unknown): number | null {
  const amount = toNullableNumber(value);
  return amount === null ? null : Math.round(amount * 100);
}

function readRedditCampaignMetadata(campaign: Record<string, unknown>, id: string): RedditCampaignMetadata {
  return {
    name: String(campaign.name || `Reddit campaign ${id}`),
    status: String(campaign.effective_status || campaign.configured_status || 'UNKNOWN'),
    objective: readRedditString(campaign.objective_type ?? campaign.objective),
    optimizationGoal: readRedditString(campaign.optimization_goal_type ?? campaign.optimization_goal),
    bidStrategy: readRedditString(campaign.bid_strategy_type ?? campaign.bid_strategy),
    dailyBudgetMinor: normalizeRedditMicroCurrencyToMinor(campaign.daily_budget_micro_dollars ?? campaign.daily_budget_micro)
      ?? normalizeRedditStandardCurrencyToMinor(campaign.daily_budget),
    lifetimeBudgetMinor: normalizeRedditMicroCurrencyToMinor(campaign.lifetime_budget_micro_dollars ?? campaign.lifetime_budget_micro)
      ?? normalizeRedditStandardCurrencyToMinor(campaign.lifetime_budget),
    startDate: parseDateOnlyBucket(campaign.starts_at ?? campaign.start_time),
    endDate: parseDateOnlyBucket(campaign.ends_at ?? campaign.end_time),
  };
}

function pickRedditCampaignMetadata(campaign: RedditCampaignMetadata | undefined): Partial<CampaignMetadataFields> {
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

function readRedditAdGroupMetadata(adGroup: Record<string, unknown>, id: string): RedditAdGroupMetadata {
  return {
    campaignId: String(adGroup.campaign_id || ''),
    name: String(adGroup.name || `Reddit ad group ${id}`),
    status: String(adGroup.effective_status || adGroup.configured_status || 'UNKNOWN'),
    optimizationGoal: readRedditString(adGroup.optimization_goal_type ?? adGroup.optimization_goal),
    bidStrategy: readRedditString(adGroup.bid_strategy_type ?? adGroup.bid_strategy),
    dailyBudgetMinor: normalizeRedditMicroCurrencyToMinor(adGroup.daily_budget_micro_dollars ?? adGroup.daily_budget_micro)
      ?? normalizeRedditStandardCurrencyToMinor(adGroup.daily_budget),
    lifetimeBudgetMinor: normalizeRedditMicroCurrencyToMinor(adGroup.lifetime_budget_micro_dollars ?? adGroup.lifetime_budget_micro)
      ?? normalizeRedditStandardCurrencyToMinor(adGroup.lifetime_budget),
    startDate: parseDateOnlyBucket(adGroup.starts_at ?? adGroup.start_time),
    endDate: parseDateOnlyBucket(adGroup.ends_at ?? adGroup.end_time),
  };
}

function sumNullableValues(values: Array<number | null>): number | null {
  const presentValues = values.filter((value): value is number => value !== null);
  if (presentValues.length === 0) {
    return null;
  }

  return round(presentValues.reduce((sum, value) => sum + value, 0));
}

function resolveRedditConversionSourceLabel(clickCount: number | null, viewCount: number | null): string | null {
  if ((clickCount || 0) > 0 && (viewCount || 0) > 0) {
    return 'Click + view-through';
  }

  if ((clickCount || 0) > 0) {
    return 'Click-through';
  }

  if ((viewCount || 0) > 0) {
    return 'View-through';
  }

  return null;
}

function resolveRedditMetricSummary(metric: Record<string, unknown>) {
  const impressions = Math.round(safeNumber(metric.impressions));
  const clicks = Math.round(safeNumber(metric.clicks));
  const spend = normalizeRedditMicroCurrency(metric.spend) ?? 0;
  const conversions = toNullableNumber(metric.key_conversion_total_count);
  const revenue = normalizeRedditMinorCurrency(metric.conversion_purchase_total_value);
  const ctr = toNullableNumber(metric.ctr);
  const cpc = normalizeRedditMicroCurrency(metric.cpc);
  const cpm = normalizeRedditMicroCurrency(metric.ecpm);
  const roas = toNullableNumber(metric.conversion_roas);

  return {
    spend,
    impressions,
    clicks,
    ctr: ctr ?? (impressions > 0 ? round((clicks / impressions) * 100) : 0),
    cpc: clicks > 0 ? cpc ?? round(spend / clicks) : 0,
    cpm: impressions > 0 ? cpm ?? round((spend / impressions) * 1000) : 0,
    conversions,
    cpa: safeRate(spend, conversions),
    revenue,
    roas: roas ?? safeRate(revenue, spend),
  };
}

function buildRedditCampaignReportRow(
  metric: Record<string, unknown>,
  account: ProviderAdAccount,
  campaignMap: Map<string, RedditCampaignMetadata>,
): CampaignReportRow {
  const campaignId = String(metric.campaign_id || '');
  const campaign = campaignMap.get(campaignId);
  const status = campaign?.status || 'UNKNOWN';

  return {
    platform: 'reddit',
    accountId: account.accountId,
    accountName: account.accountName,
    campaignId,
    campaignName: campaign?.name || `Reddit campaign ${campaignId}`,
    status,
    ...pickRedditCampaignMetadata(campaign),
    ...resolveRedditMetricSummary(metric),
    instagramFollows: null,
    costPerInstagramFollow: null,
    deltas: {},
    dataQualityFlags: status === 'UNKNOWN' ? ['unknown_provider_status'] : [],
  };
}

function buildRedditConversionBreakdownRows(
  metric: Record<string, unknown>,
  account: ProviderAdAccount,
  campaignMap: Map<string, RedditCampaignMetadata>,
): ConversionBreakdownRow[] {
  const campaignId = String(metric.campaign_id || '');
  const campaign = campaignMap.get(campaignId);
  const campaignName = campaign?.name || `Reddit campaign ${campaignId}`;
  const status = campaign?.status || 'UNKNOWN';
  const rows = redditConversionMetricConfigs.flatMap((config) => {
    const countValues = config.countFields.map((field) => toNullableNumber(readRedditMetricField(metric, field)));
    const clickField = config.countFields.find((field) => field.endsWith('CLICKS'));
    const viewField = config.countFields.find((field) => field.endsWith('VIEWS'));
    const clickCount = clickField ? toNullableNumber(readRedditMetricField(metric, clickField)) : null;
    const viewCount = viewField ? toNullableNumber(readRedditMetricField(metric, viewField)) : null;
    const count = sumNullableValues(countValues) ?? 0;
    const value = config.valueField ? normalizeRedditMinorCurrency(readRedditMetricField(metric, config.valueField)) : null;
    const attributedCostPerConversion = config.ecpaField ? normalizeRedditMicroCurrency(readRedditMetricField(metric, config.ecpaField)) : null;

    if (count <= 0 && (value ?? 0) <= 0) {
      return [];
    }

    return [{
      platform: 'reddit',
      accountId: account.accountId,
      accountName: account.accountName,
      campaignId,
      campaignName,
      status,
      conversionKey: config.conversionKey,
      conversionLabel: config.conversionLabel,
      sourceLabel: resolveRedditConversionSourceLabel(clickCount, viewCount),
      count,
      value,
      attributedCostPerConversion,
      availability: 'full' as const,
      metadata: {
        clickCount,
        viewCount,
        rawMetricFields: [
          ...config.countFields,
          ...(config.valueField ? [config.valueField] : []),
          ...(config.ecpaField ? [config.ecpaField] : []),
        ],
      },
      dataQualityFlags: status === 'UNKNOWN' ? ['unknown_provider_status'] : [],
    } satisfies ConversionBreakdownRow];
  });

  if (rows.length > 0) {
    return rows;
  }

  const keyConversionCount = sumNullableValues(
    redditAggregateKeyConversionMetricConfig.countFields.map((field) => toNullableNumber(readRedditMetricField(metric, field))),
  ) ?? 0;
  if (keyConversionCount <= 0) {
    return [];
  }

  return [{
    platform: 'reddit',
    accountId: account.accountId,
    accountName: account.accountName,
    campaignId,
    campaignName,
    status,
    conversionKey: redditAggregateKeyConversionMetricConfig.conversionKey,
    conversionLabel: redditAggregateKeyConversionMetricConfig.conversionLabel,
    sourceLabel: 'Reddit aggregate',
    count: keyConversionCount,
    value: null,
    attributedCostPerConversion: redditAggregateKeyConversionMetricConfig.ecpaField
      ? normalizeRedditMicroCurrency(readRedditMetricField(metric, redditAggregateKeyConversionMetricConfig.ecpaField))
      : null,
    availability: 'partial' as const,
    metadata: {
      rawMetricFields: [
        ...redditAggregateKeyConversionMetricConfig.countFields,
        ...(redditAggregateKeyConversionMetricConfig.ecpaField ? [redditAggregateKeyConversionMetricConfig.ecpaField] : []),
      ],
      usesAggregateKeyConversionMetric: true,
    },
    dataQualityFlags: status === 'UNKNOWN' ? ['unknown_provider_status'] : [],
  } satisfies ConversionBreakdownRow];
}

export class RedditAdsProvider extends BaseAdsProvider {
  constructor() {
    super('reddit');
  }

  private get clientId(): string {
    return process.env.AD_PULSE_REDDIT_CLIENT_ID || '';
  }

  private get clientSecret(): string {
    return process.env.AD_PULSE_REDDIT_CLIENT_SECRET || '';
  }

  private get userAgent(): string {
    return process.env.AD_PULSE_REDDIT_USER_AGENT || 'ad-pulse/1.0';
  }

  private isLiveConfigured(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  private async fetchBusinesses(accessToken: string): Promise<Array<Record<string, unknown>>> {
    const headers = buildRedditHeaders(accessToken, this.userAgent);
    const businesses: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    let nextUrl: string | null = 'https://ads-api.reddit.com/api/v3/me/businesses?page.size=100';

    while (nextUrl) {
      visitProviderPage(seen, nextUrl);
      const currentUrl = nextUrl;
      const response = await withRetry(() => axios.get(currentUrl, { headers, maxRedirects: 0 }));
      businesses.push(...requireProviderRows(response.data?.data));
      nextUrl = toRedditNextUrl(response.data?.pagination?.next_url);
    }

    return businesses;
  }

  private async fetchBusinessAdAccounts(accessToken: string, businessId: string): Promise<Array<Record<string, unknown>>> {
    const headers = buildRedditHeaders(accessToken, this.userAgent);
    const accounts: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    let nextUrl: string | null = `https://ads-api.reddit.com/api/v3/businesses/${encodeURIComponent(businessId)}/ad_accounts?page.size=100`;

    while (nextUrl) {
      visitProviderPage(seen, nextUrl);
      const currentUrl = nextUrl;
      const response = await withRetry(() => axios.get(currentUrl, { headers, maxRedirects: 0 }));
      accounts.push(...requireProviderRows(response.data?.data));
      nextUrl = toRedditNextUrl(response.data?.pagination?.next_url);
    }

    return accounts;
  }

  private async fetchCampaignMap(accessToken: string, adAccountId: string) {
    const headers = buildRedditHeaders(accessToken, this.userAgent);
    const campaigns = new Map<string, RedditCampaignMetadata>();
    const seen = new Set<string>();
    let nextUrl: string | null = `https://ads-api.reddit.com/api/v3/ad_accounts/${encodeURIComponent(adAccountId)}/campaigns?page.size=100`;

    while (nextUrl) {
      visitProviderPage(seen, nextUrl);
      const currentUrl = nextUrl;
      const response = await withRetry(() => axios.get(currentUrl, { headers, maxRedirects: 0 }));
      const items = requireProviderRows(response.data?.data);
      items.forEach((campaign) => {
        const id = String(campaign.id || campaign.campaign_id || '');
        if (!id) {
          return;
        }

        campaigns.set(id, readRedditCampaignMetadata(campaign, id));
      });
      nextUrl = toRedditNextUrl(response.data?.pagination?.next_url);
    }

    return campaigns;
  }

  private async fetchAdGroupMap(accessToken: string, adAccountId: string) {
    const headers = buildRedditHeaders(accessToken, this.userAgent);
    const adGroups = new Map<string, RedditAdGroupMetadata>();
    const seen = new Set<string>();
    let nextUrl: string | null = `https://ads-api.reddit.com/api/v3/ad_accounts/${encodeURIComponent(adAccountId)}/ad_groups?page.size=100`;

    while (nextUrl) {
      visitProviderPage(seen, nextUrl);
      const currentUrl = nextUrl;
      const response = await withRetry(() => axios.get(currentUrl, { headers, maxRedirects: 0 }));
      const items = requireProviderRows(response.data?.data);
      items.forEach((adGroup) => {
        const id = String(adGroup.id || adGroup.ad_group_id || '');
        if (!id) {
          return;
        }

        adGroups.set(id, readRedditAdGroupMetadata(adGroup, id));
      });
      nextUrl = toRedditNextUrl(response.data?.pagination?.next_url);
    }

    return adGroups;
  }

  private async fetchReportMetrics(
    accessToken: string,
    account: ProviderAdAccount,
    dateRange: DateRange,
    options: {
      breakdowns: string[];
      fields: readonly string[] | string[];
    },
  ): Promise<Array<Record<string, unknown>>> {
    const headers = buildRedditHeaders(accessToken, this.userAgent);
    const reportUrl = `https://ads-api.reddit.com/api/v3/ad_accounts/${encodeURIComponent(account.accountId)}/reports`;
    const body = {
      data: {
        starts_at: `${dateRange.start}T00:00:00Z`,
        ends_at: `${dateRange.end}T23:00:00Z`,
        time_zone_id: account.timezone || 'UTC',
        breakdowns: options.breakdowns,
        fields: [...options.fields],
      },
    };

    const metricFields = options.fields.filter((field) => !options.breakdowns.includes(field));
    const numericFields = metricFields.flatMap((field) => [field, field.toLowerCase()]);
    const rows: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    let nextUrl: string | null = reportUrl;
    let useDefaultParams = true;

    while (nextUrl) {
      visitProviderPage(seen, nextUrl);
      const currentUrl = nextUrl;
      const response = await withRetry(() =>
        axios.post(currentUrl, body, {
          maxRedirects: 0,
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          ...(useDefaultParams ? { params: { 'page.size': 100 } } : {}),
        }),
      );

      const page = requireProviderRows(response.data?.data?.metrics);
      page.forEach((metric) => {
        requireProviderId(metric.campaign_id);
        validateProviderNumbers(metric, numericFields);
        if (options.breakdowns.includes('AD_GROUP_ID')) requireProviderId(metric.ad_group_id ?? metric.adgroup_id);
      });
      rows.push(...page);

      nextUrl = toRedditNextUrl(response.data?.pagination?.next_url);
      useDefaultParams = false;
    }

    return rows;
  }

  override buildAuthorizationUrl(state: string, redirectUri: string): string | null {
    if (!this.isLiveConfigured()) {
      return null;
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      state,
      redirect_uri: redirectUri,
      duration: 'permanent',
      scope: 'adsread identity',
    });

    return `https://www.reddit.com/api/v1/authorize?${params.toString()}`;
  }

  async connect(input: ProviderConnectInput): Promise<ProviderConnectResult> {
    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live connections`);
    }

    try {
      const payload = new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: input.redirectUri,
      });
      const response = await withRetry(() =>
        axios.post('https://www.reddit.com/api/v1/access_token', payload.toString(), {
          auth: {
            username: this.clientId,
            password: this.clientSecret,
          },
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': this.userAgent,
          },
        }),
      );
      const expiresIn = safeNumber(response.data?.expires_in);

      let externalUserId: string | undefined;
      try {
        const meResponse = await withRetry(() =>
          axios.get('https://oauth.reddit.com/api/v1/me', {
            headers: buildRedditHeaders(response.data?.access_token || '', this.userAgent),
          }),
        );
        externalUserId = typeof meResponse.data?.name === 'string' ? meResponse.data.name : undefined;
      } catch {
        externalUserId = undefined;
      }

      return {
        accessToken: response.data?.access_token || null,
        refreshToken: response.data?.refresh_token || null,
        expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
        externalUserId,
        metadata: {
          source: 'live',
          scope: response.data?.scope,
          tokenType: response.data?.token_type,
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
      throw new ProviderReconnectRequiredError('Reddit access token expired and must be reconnected');
    }

    try {
      const payload = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: connection.refreshToken,
      });
      const response = await withRetry(() =>
        axios.post('https://www.reddit.com/api/v1/access_token', payload.toString(), {
          auth: {
            username: this.clientId,
            password: this.clientSecret,
          },
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': this.userAgent,
          },
        }),
      );
      const expiresIn = safeNumber(response.data?.expires_in);

      return {
        accessToken: response.data?.access_token || connection.accessToken,
        refreshToken: response.data?.refresh_token || connection.refreshToken,
        expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : connection.expiresAt,
        metadata: {
          ...(connection.metadata || {}),
          source: 'live',
          scope: response.data?.scope || connection.metadata?.scope,
          tokenType: response.data?.token_type || connection.metadata?.tokenType,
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
      throw new ProviderReconnectRequiredError('Missing Reddit access token');
    }

    try {
      const businesses = await this.fetchBusinesses(connection.accessToken);
      const allAccounts = await Promise.all(
        businesses.map(async (business) => {
          const businessId = requireProviderId(business.id ?? business.business_id);
          const businessName = String(business.name || 'Reddit business');
          const accounts = await this.fetchBusinessAdAccounts(connection.accessToken!, businessId);
          return accounts.map((account) => ({
            accountId: requireProviderId(account.id ?? account.ad_account_id ?? account.account_id),
            accountName: String(account.name || `Reddit Ads ${String(account.id || '')}`),
            currency: typeof account.currency === 'string' && account.currency.trim() ? account.currency.trim().toUpperCase() : null,
            timezone: typeof account.time_zone_id === 'string' && account.time_zone_id.trim() ? account.time_zone_id.trim() : null,
            metadata: {
              businessId,
              businessName,
              status: account.status,
            },
          }));
        }),
      );

      return allAccounts.flat();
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
      throw new ProviderReconnectRequiredError('Missing Reddit access token');
    }

    try {
      const campaignMap = await this.fetchCampaignMap(connection.accessToken, account.accountId);
      const metrics = await this.fetchReportMetrics(connection.accessToken, account, dateRange, {
        breakdowns: ['CAMPAIGN_ID'],
        fields: redditCampaignReportFields,
      });

      return metrics.map((metric) => buildRedditCampaignReportRow(metric, account, campaignMap));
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
      throw new ProviderReconnectRequiredError('Missing Reddit access token');
    }

    try {
      const campaignMap = await this.fetchCampaignMap(connection.accessToken, account.accountId);
      const metrics = await this.fetchReportMetrics(connection.accessToken, account, dateRange, {
        breakdowns: ['CAMPAIGN_ID', 'DATE'],
        fields: redditTimelineReportFields,
      });
      const pointMap = new Map<string, CampaignReportRow[]>();

      metrics.forEach((metric) => {
        const date = parseDateOnlyBucket(metric.date ?? metric.starts_at ?? metric.datetime);
        if (!date || date < dateRange.start || date > dateRange.end) {
          throw new IncompleteProviderResponseError('Reddit returned an invalid daily date');
        }

        pointMap.set(date, [...(pointMap.get(date) || []), {
          ...buildRedditCampaignReportRow(metric, account, campaignMap),
          rawPayload: metric,
        }]);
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
      throw new ProviderReconnectRequiredError('Missing Reddit access token');
    }

    try {
      const [campaignMap, adGroupMap, metrics] = await Promise.all([
        this.fetchCampaignMap(connection.accessToken, account.accountId),
        this.fetchAdGroupMap(connection.accessToken, account.accountId),
        this.fetchReportMetrics(connection.accessToken, account, dateRange, {
          breakdowns: ['CAMPAIGN_ID', 'AD_GROUP_ID', ...(daily ? ['DATE'] : [])],
          fields: [...redditAdGroupPerformanceFields, ...(daily ? ['DATE'] : [])],
        }),
      ]);

      return metrics.flatMap((metric): DatedPerformanceRow[] => {
        const adGroupId = String(metric.ad_group_id || metric.adgroup_id || '');
        if (!adGroupId) {
          return [];
        }

        const adGroup = adGroupMap.get(adGroupId);
        const campaignId = String(metric.campaign_id || adGroup?.campaignId || '');
        const campaign = campaignMap.get(campaignId);
        const status = adGroup?.status || campaign?.status || 'UNKNOWN';

        const date = daily ? parseDateOnlyBucket(metric.date ?? metric.starts_at ?? metric.datetime) || '' : null;
        return [{ date, row: {
          platform: 'reddit',
          accountId: account.accountId,
          accountName: account.accountName,
          entityLevel: 'subcampaign',
          entityId: adGroupId,
          entityName: adGroup?.name || `Reddit ad group ${adGroupId}`,
          entityType: 'reddit_ad_group',
          adSetId: adGroupId,
          adSetName: adGroup?.name || `Reddit ad group ${adGroupId}`,
          campaignId,
          campaignName: campaign?.name || `Reddit campaign ${campaignId}`,
          status,
          ...pickRedditCampaignMetadata(campaign),
          optimizationGoal: adGroup?.optimizationGoal ?? campaign?.optimizationGoal ?? null,
          bidStrategy: adGroup?.bidStrategy ?? campaign?.bidStrategy ?? null,
          dailyBudgetMinor: adGroup?.dailyBudgetMinor ?? campaign?.dailyBudgetMinor ?? null,
          lifetimeBudgetMinor: adGroup?.lifetimeBudgetMinor ?? campaign?.lifetimeBudgetMinor ?? null,
          startDate: adGroup?.startDate ?? campaign?.startDate ?? null,
          endDate: adGroup?.endDate ?? campaign?.endDate ?? null,
          ...resolveRedditMetricSummary(metric),
          instagramFollows: null,
          costPerInstagramFollow: null,
          dataQualityFlags: status === 'UNKNOWN' ? ['unknown_provider_status'] : [],
        } }];
      });
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override supportsHourlyBreakdown(): boolean {
    return true;
  }

  override async fetchCampaignInsightsHourly(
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

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing Reddit access token');
    }

    try {
      const campaignMap = await this.fetchCampaignMap(connection.accessToken, account.accountId);
      const metrics = await this.fetchReportMetrics(connection.accessToken, account, dateRange, {
        breakdowns: ['CAMPAIGN_ID', 'HOUR'],
        fields: redditHourlyReportFields,
      });
      const pointMap = new Map<string, CampaignReportRow[]>();

      metrics.forEach((metric) => {
        const bucket = parseDateHourBucket(metric.hour ?? metric.hour_start ?? metric.starts_at ?? metric.timestamp);
        if (!bucket) {
          return;
        }

        const key = `${bucket.date}:${bucket.dayOfWeek}:${bucket.hour}`;
        pointMap.set(key, [...(pointMap.get(key) || []), buildRedditCampaignReportRow(metric, account, campaignMap)]);
      });

      return Array.from(pointMap.entries()).map(([key, rows]) => {
        const [date, dayOfWeek, hour] = key.split(':');
        return {
          date,
          dayOfWeek: Number(dayOfWeek),
          hour: Number(hour),
          rows,
        } satisfies CampaignReportHourlyPoint;
      });
    } catch (error) {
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

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing Reddit access token');
    }

    try {
      const campaignMap = await this.fetchCampaignMap(connection.accessToken, account.accountId);
      const metrics = await this.fetchReportMetrics(connection.accessToken, account, dateRange, {
        breakdowns: ['CAMPAIGN_ID'],
        fields: redditConversionBreakdownFields,
      });
      const rows = metrics.flatMap((metric) => buildRedditConversionBreakdownRows(metric, account, campaignMap));
      const usesAggregateFallback = rows.some((row) => row.availability === 'partial');

      return {
        availability: usesAggregateFallback ? 'partial' : 'available',
        notes: [
          'Reddit conversion breakdown uses Reddit Ads reporting fields. Event rows can combine click-through and view-through conversions when Reddit reports both for the same event.',
          ...(usesAggregateFallback
            ? ['Some Reddit scopes only returned aggregate key conversion totals, so event-level detail remains limited.']
            : []),
        ],
        rows,
      };
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }
}
