import { mapProviderReads, providerAxios as axios } from '../../../lib/providerRequests';
import { logger } from '../../../lib/logger';
import type {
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
  TikTokApiError,
  aggregateTikTokConversionBreakdownRows,
  assertTikTokSuccess,
  buildTikTokCampaignReportRow,
  buildTikTokConversionBreakdownRows,
  buildTikTokStatusQualityFlags,
  buildTikTokHeaders,
  getPlatformDisplayName,
  listDateRangeDays,
  parseDateHourBucket,
  parseDateOnlyBucket,
  parseTikTokData,
  pickTikTokCampaignMetadata,
  readRecord,
  readTikTokMetricValue,
  readTikTokUnsupportedMetrics,
  resolveTikTokCampaignId,
  resolveTikTokMetricSummary,
  resolveTikTokOptimizationEventLabel,
  resolveTikTokStatus,
  safeNumber,
  throwIfReconnectRequired,
  tikTokConversionBreakdownMetrics,
  tikTokCoreReportMetrics,
  type TikTokCampaignMetadata,
  requireProviderRows,
  validateProviderNumbers,
  requireProviderId,
  IncompleteProviderResponseError,
  PartialProviderResponseError,
  withRetry,
} from './internal';

/** The longest range of one report: https://business-api.tiktok.com/portal/docs/run-a-synchronous-report/v1.3 */
const maxDaysPerReport = { stat_time_hour: 1, stat_time_day: 30 } as const;
// TikTok rejects too many IDs with 40011, but does not publish the limit of this endpoint.
const advertiserInfoBatchSize = 50;

function readTikTokString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readTikTokMoneyMinor(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsed = safeNumber(value);
  return parsed > 0 ? Math.round(parsed * 100) : null;
}

function resolveTikTokBudgetMetadata(source: Record<string, unknown>) {
  const budgetMode = readTikTokString(source.budget_mode ?? source.budgetMode)?.toUpperCase() || '';
  const budgetMinor = readTikTokMoneyMinor(source.budget);

  return {
    dailyBudgetMinor: budgetMinor !== null && budgetMode.includes('DAY') ? budgetMinor : null,
    lifetimeBudgetMinor: budgetMinor !== null && (budgetMode.includes('TOTAL') || budgetMode.includes('LIFETIME')) ? budgetMinor : null,
  };
}

function readTikTokPageCount(pageInfo: Record<string, unknown> | null, page: number, previous: number, rowCount: number) {
  if (!pageInfo && page === 1 && rowCount < 1000) return 1;
  const total = Number(pageInfo?.total_page);
  const reportedPage = pageInfo?.page;
  if (total === 0 && page === 1 && rowCount === 0) return 1;
  if (!Number.isInteger(total) || total < page || total > 1000 || (page > 1 && total !== previous) ||
      (reportedPage !== undefined && Number(reportedPage) !== page) || (page < total && rowCount === 0)) {
    throw new IncompleteProviderResponseError('TikTok returned inconsistent pagination');
  }
  return total;
}

type TikTokReportInput = {
  // TikTok accepts one ID dimension and one time dimension at most.
  metrics?: string[];
  dateRange: DateRange;
} & (
  | { dataLevel: 'AUCTION_CAMPAIGN'; dimensions: ['campaign_id', ('stat_time_day' | 'stat_time_hour')?] }
  | { dataLevel: 'AUCTION_ADGROUP'; dimensions: ['adgroup_id', 'stat_time_day'?] }
);

export class TikTokAdsProvider extends BaseAdsProvider {
  constructor() {
    super('tiktok');
  }

  private get appId(): string {
    return process.env.AD_PULSE_TIKTOK_APP_ID || '';
  }

  private get appSecret(): string {
    return process.env.AD_PULSE_TIKTOK_APP_SECRET || '';
  }

  private isLiveConfigured(): boolean {
    return Boolean(this.appId && this.appSecret);
  }

  /** The list of authorized accounts has only IDs and names. Currency and time zone are on this endpoint. */
  private async fetchAdvertiserDetails(accessToken: string, advertiserIds: string[]) {
    const batches = Array.from({ length: Math.ceil(advertiserIds.length / advertiserInfoBatchSize) },
      (_, index) => advertiserIds.slice(index * advertiserInfoBatchSize, (index + 1) * advertiserInfoBatchSize));
    try {
      const rows = (await mapProviderReads(batches, 2, async (ids) => {
        const response = await withRetry(() => axios.get('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/', {
          headers: buildTikTokHeaders(accessToken),
          params: {
            advertiser_ids: JSON.stringify(ids),
            fields: JSON.stringify(['advertiser_id', 'name', 'currency', 'timezone', 'display_timezone', 'status']),
          },
        }));
        assertTikTokSuccess(response.data);
        return requireProviderRows(parseTikTokData(response.data).list);
      })).flat();
      return new Map(rows.map((row) => [requireProviderId(row.advertiser_id), row]));
    } catch (error) {
      // Without this permission the accounts are still listed, marked as missing currency and time zone.
      if (!(error instanceof TikTokApiError) || error.tikTokCode !== 40001) throw error;
      logger.warn('tiktok_account_details_not_permitted', { error });
      return new Map<string, Record<string, unknown>>();
    }
  }

  private async fetchCampaignMap(accessToken: string, advertiserId: string) {
    const campaigns = new Map<string, TikTokCampaignMetadata>();
    let page = 1;
    let totalPage = 1;

    do {
      const response = await withRetry(() =>
        axios.get('https://business-api.tiktok.com/open_api/v1.3/campaign/get/', {
          headers: buildTikTokHeaders(accessToken),
          params: {
            advertiser_id: advertiserId,
            page,
            page_size: 1000,
            fields: JSON.stringify(['campaign_id', 'campaign_name', 'operation_status', 'objective_type', 'budget_mode', 'budget']),
          },
        }),
      );
      assertTikTokSuccess(response.data);
      const data = parseTikTokData(response.data);
      const list = requireProviderRows(data.list);
      const pageInfo = data.page_info && typeof data.page_info === 'object'
        ? (data.page_info as Record<string, unknown>)
        : null;

      list.forEach((campaign) => {
        const id = String(campaign.campaign_id || '');
        if (!id) {
          return;
        }

        campaigns.set(id, {
          name: String(campaign.campaign_name || `TikTok campaign ${id}`),
          status: resolveTikTokStatus(campaign.operation_status, campaign.status, campaign.secondary_status),
          objective: readTikTokString(campaign.objective_type ?? campaign.objectiveType),
          ...resolveTikTokBudgetMetadata(campaign),
        });
      });

      totalPage = readTikTokPageCount(pageInfo, page, totalPage, list.length);
      page += 1;
    } while (page <= totalPage);

    return campaigns;
  }

  private async fetchAdGroupMap(accessToken: string, advertiserId: string) {
    const adGroups = new Map<string, {
      campaignId: string;
      name: string;
      status: string;
      optimizationEvent: string | null;
      customConversionId: string | null;
      bidStrategy: string | null;
      dailyBudgetMinor: number | null;
      lifetimeBudgetMinor: number | null;
      startDate: string | null;
      endDate: string | null;
    }>();
    let page = 1;
    let totalPage = 1;

    do {
      const response = await withRetry(() =>
        axios.get('https://business-api.tiktok.com/open_api/v1.3/adgroup/get/', {
          headers: buildTikTokHeaders(accessToken),
          params: {
            advertiser_id: advertiserId,
            page,
            page_size: 1000,
            fields: JSON.stringify(['adgroup_id', 'campaign_id', 'adgroup_name', 'operation_status', 'optimization_event', 'custom_conversion_id', 'bid_type', 'budget_mode', 'budget', 'schedule_start_time', 'schedule_end_time']),
          },
        }),
      );
      assertTikTokSuccess(response.data);
      const data = parseTikTokData(response.data);
      const list = requireProviderRows(data.list);
      const pageInfo = readRecord(data.page_info);

      list.forEach((adGroup) => {
        const id = String(adGroup.adgroup_id || adGroup.ad_group_id || '');
        if (!id) {
          return;
        }

        adGroups.set(id, {
          campaignId: String(adGroup.campaign_id || ''),
          name: String(adGroup.adgroup_name || adGroup.ad_group_name || `TikTok ad group ${id}`),
          status: resolveTikTokStatus(adGroup.operation_status, adGroup.status, adGroup.secondary_status),
          optimizationEvent: typeof adGroup.optimization_event === 'string'
            ? adGroup.optimization_event
            : typeof adGroup.external_action === 'string'
              ? adGroup.external_action
              : null,
          customConversionId: typeof adGroup.custom_conversion_id === 'string' ? adGroup.custom_conversion_id : null,
          bidStrategy: readTikTokString(adGroup.bid_type ?? adGroup.bidType),
          ...resolveTikTokBudgetMetadata(adGroup),
          startDate: parseDateOnlyBucket(adGroup.schedule_start_time ?? adGroup.scheduleStartTime),
          endDate: parseDateOnlyBucket(adGroup.schedule_end_time ?? adGroup.scheduleEndTime),
        });
      });

      totalPage = readTikTokPageCount(pageInfo, page, totalPage, list.length);
      page += 1;
    } while (page <= totalPage);

    return adGroups;
  }

  private async fetchIntegratedReportRows(accessToken: string, advertiserId: string, input: TikTokReportInput) {
    const timeDimension = input.dimensions[1];
    if (!timeDimension) return this.fetchReportWindow(accessToken, advertiserId, input);

    const days = listDateRangeDays(input.dateRange);
    const size = maxDaysPerReport[timeDimension];
    const windows = Array.from({ length: Math.ceil(days.length / size) }, (_, index) => days.slice(index * size, (index + 1) * size));
    const reports = await mapProviderReads(windows, 2, (window) => this.fetchReportWindow(accessToken, advertiserId, {
      ...input, dateRange: { start: window[0]!, end: window.at(-1)! },
    }));
    return { rows: reports.flatMap(({ rows }) => rows), omittedMetrics: reports.some(({ omittedMetrics }) => omittedMetrics) };
  }

  private async fetchReportWindow(accessToken: string, advertiserId: string, input: TikTokReportInput) {
    const requestedMetrics = input.metrics || [...tikTokCoreReportMetrics];
    const skippedMetrics = new Set<string>();

    while (true) {
      const activeMetrics = requestedMetrics.filter((metric) => !skippedMetrics.has(metric));
      const rows: Array<Record<string, unknown>> = [];
      let page = 1;
      let missingRequestedMetrics = false;
      let totalPage = 1;

      try {
        do {
          const response = await withRetry(() =>
            axios.get('https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/', {
              headers: buildTikTokHeaders(accessToken),
              params: {
                advertiser_id: advertiserId,
                service_type: 'AUCTION',
                report_type: 'BASIC',
                data_level: input.dataLevel,
                dimensions: JSON.stringify(input.dimensions),
                metrics: JSON.stringify(activeMetrics),
                start_date: input.dateRange.start,
                end_date: input.dateRange.end,
                page,
                page_size: 1000,
              },
            }),
          );
          assertTikTokSuccess(response.data);
          const data = parseTikTokData(response.data);
          const list = requireProviderRows(data.list);
          const pageInfo = readRecord(data.page_info);

          list.forEach((row) => {
            const dimensions = readRecord(row.dimensions);
            const campaignId = row.campaign_id ?? dimensions?.campaign_id;
            const adGroupId = row.adgroup_id ?? row.ad_group_id ?? dimensions?.adgroup_id ?? dimensions?.ad_group_id;
            const metrics = readRecord(row.metrics) ?? row;
            requireProviderId(input.dataLevel === 'AUCTION_CAMPAIGN' ? campaignId : adGroupId);
            validateProviderNumbers(metrics, activeMetrics);
            if (!activeMetrics.some((metric) => metrics[metric] != null)) {
              if (!input.metrics || !readRecord(row.metrics)) {
                throw new IncompleteProviderResponseError('TikTok returned a row without requested metrics');
              }
              missingRequestedMetrics = true;
            }
          });
          rows.push(...list);
          totalPage = readTikTokPageCount(pageInfo, page, totalPage, list.length);
          page += 1;
        } while (page <= totalPage);

        if (skippedMetrics.size && !input.metrics) {
          throw new PartialProviderResponseError('TikTok omitted requested performance metrics');
        }
        return { rows, omittedMetrics: skippedMetrics.size > 0 || missingRequestedMetrics };
      } catch (error) {
        const unsupportedMetrics = readTikTokUnsupportedMetrics(error, activeMetrics);
        if (unsupportedMetrics.length === 0 || unsupportedMetrics.length === activeMetrics.length) {
          throw error;
        }

        unsupportedMetrics.forEach((metric) => skippedMetrics.add(metric));
      }
    }
  }

  override buildAuthorizationUrl(state: string, redirectUri: string): string | null {
    if (!this.isLiveConfigured()) {
      return null;
    }

    const params = new URLSearchParams({
      app_id: this.appId,
      redirect_uri: redirectUri,
      state,
    });

    return `https://ads.tiktok.com/marketing_api/auth?${params.toString()}`;
  }

  async connect(input: ProviderConnectInput): Promise<ProviderConnectResult> {
    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live connections`);
    }

    try {
      const response = await withRetry(() =>
        axios.post(
          'https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/',
          {
            app_id: this.appId,
            secret: this.appSecret,
            auth_code: input.code,
          },
          {
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
      assertTikTokSuccess(response.data);
      const data = parseTikTokData(response.data);
      const expiresIn = safeNumber(data.expires_in);
      const refreshTokenExpiresIn = safeNumber(data.refresh_token_expires_in);

      return {
        accessToken: typeof data.access_token === 'string' ? data.access_token : null,
        refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
        expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
        externalUserId: typeof data.open_id === 'string' ? data.open_id : undefined,
        metadata: {
          source: 'live',
          advertiserIds: Array.isArray(data.advertiser_ids) ? data.advertiser_ids : [],
          scope: data.scope,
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
      throw new ProviderReconnectRequiredError('TikTok access token expired and must be reconnected');
    }

    try {
      const response = await withRetry(() =>
        axios.post(
          'https://business-api.tiktok.com/open_api/v1.3/oauth2/refresh_token/',
          {
            app_id: this.appId,
            secret: this.appSecret,
            refresh_token: connection.refreshToken,
          },
          {
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
      assertTikTokSuccess(response.data);
      const data = parseTikTokData(response.data);
      const expiresIn = safeNumber(data.expires_in);
      const refreshTokenExpiresIn = safeNumber(data.refresh_token_expires_in);

      return {
        accessToken: typeof data.access_token === 'string' ? data.access_token : connection.accessToken,
        refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : connection.refreshToken,
        expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : connection.expiresAt,
        metadata: {
          ...(connection.metadata || {}),
          source: 'live',
          advertiserIds: Array.isArray(data.advertiser_ids) ? data.advertiser_ids : connection.metadata?.advertiserIds,
          scope: data.scope || connection.metadata?.scope,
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
      throw new ProviderReconnectRequiredError('Missing TikTok access token');
    }

    const accessToken = connection.accessToken;

    try {
      const response = await withRetry(() =>
        axios.get('https://business-api.tiktok.com/open_api/v1.3/oauth2/advertiser/get/', {
          headers: buildTikTokHeaders(accessToken),
          params: {
            app_id: this.appId,
            secret: this.appSecret,
            access_token: accessToken,
          },
        }),
      );
      assertTikTokSuccess(response.data);
      const data = parseTikTokData(response.data);
      const list = requireProviderRows(data.list);

      if (readTikTokPageCount(readRecord(data.page_info), 1, 1, list.length) > 1) {
        throw new IncompleteProviderResponseError('TikTok returned unexpected advertiser pagination');
      }

      const details = await this.fetchAdvertiserDetails(accessToken, list.map((row) => requireProviderId(row.advertiser_id)));
      return list.map((row) => {
        const accountId = requireProviderId(row.advertiser_id);
        const detail = details.get(accountId);
        return {
          accountId,
          accountName: readTikTokString(row.advertiser_name) ?? readTikTokString(detail?.name) ?? `TikTok Ads ${accountId}`,
          currency: readTikTokString(detail?.currency)?.toUpperCase() ?? null,
          timezone: readTikTokString(detail?.timezone) ?? readTikTokString(detail?.display_timezone),
          metadata: { status: detail?.status },
        };
      });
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
      throw new ProviderReconnectRequiredError('Missing TikTok access token');
    }

    const accessToken = connection.accessToken;
    const advertiserId = account.accountId;

    try {
      const [campaignMap, { rows }] = await Promise.all([
        this.fetchCampaignMap(accessToken, advertiserId),
        this.fetchIntegratedReportRows(accessToken, advertiserId, {
          dataLevel: 'AUCTION_CAMPAIGN',
          dimensions: ['campaign_id'],
          dateRange,
        }),
      ]);

      return rows.map((row) => buildTikTokCampaignReportRow(row, account, advertiserId, campaignMap));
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
      throw new ProviderReconnectRequiredError('Missing TikTok access token');
    }

    const accessToken = connection.accessToken;
    const advertiserId = account.accountId;

    try {
      const [campaignMap, { rows }] = await Promise.all([
        this.fetchCampaignMap(accessToken, advertiserId),
        this.fetchIntegratedReportRows(accessToken, advertiserId, {
          dataLevel: 'AUCTION_CAMPAIGN',
          dimensions: ['campaign_id', 'stat_time_day'],
          dateRange,
        }),
      ]);
      const pointMap = new Map<string, CampaignReportRow[]>();

      rows.forEach((row) => {
        const dimensions = readRecord(row.dimensions);
        const date = parseDateOnlyBucket(row.stat_time_day ?? dimensions?.stat_time_day);
        if (!date || date < dateRange.start || date > dateRange.end) {
          throw new IncompleteProviderResponseError('TikTok returned an invalid daily date');
        }

        pointMap.set(date, [...(pointMap.get(date) || []), {
          ...buildTikTokCampaignReportRow(row, account, advertiserId, campaignMap),
          rawPayload: row,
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
      throw new ProviderReconnectRequiredError('Missing TikTok access token');
    }

    const accessToken = connection.accessToken;
    const advertiserId = account.accountId;

    try {
      const [campaignMap, adGroupMap, { rows }] = await Promise.all([
        this.fetchCampaignMap(accessToken, advertiserId),
        this.fetchAdGroupMap(accessToken, advertiserId),
        this.fetchIntegratedReportRows(accessToken, advertiserId, {
          dataLevel: 'AUCTION_ADGROUP',
          dimensions: daily ? ['adgroup_id', 'stat_time_day'] : ['adgroup_id'],
          dateRange,
        }),
      ]);

      return rows.flatMap((row): DatedPerformanceRow[] => {
        const dimensions = readRecord(row.dimensions);
        const adGroupId = String(row.adgroup_id || row.ad_group_id || dimensions?.adgroup_id || dimensions?.ad_group_id || '');
        if (!adGroupId) {
          return [];
        }

        const adGroup = adGroupMap.get(adGroupId);
        const campaignId = requireProviderId(resolveTikTokCampaignId(row) || adGroup?.campaignId);
        const campaign = campaignMap.get(campaignId);

        const status = resolveTikTokStatus(adGroup?.status, campaign?.status, row.operation_status, row.status, row.secondary_status);

        const date = daily ? parseDateOnlyBucket(row.stat_time_day ?? dimensions?.stat_time_day) || '' : null;
        return [{ date, row: {
          platform: 'tiktok',
          accountId: advertiserId,
          accountName: account.accountName,
          entityLevel: 'subcampaign',
          entityId: adGroupId,
          entityName: adGroup?.name || `TikTok ad group ${adGroupId}`,
          entityType: 'tiktok_ad_group',
          adSetId: adGroupId,
          adSetName: adGroup?.name || `TikTok ad group ${adGroupId}`,
          campaignId,
          campaignName: campaign?.name || `TikTok campaign ${campaignId}`,
          status,
          ...pickTikTokCampaignMetadata(campaign),
          optimizationGoal: adGroup?.optimizationEvent ?? campaign?.optimizationGoal ?? null,
          bidStrategy: adGroup?.bidStrategy ?? campaign?.bidStrategy ?? null,
          dailyBudgetMinor: adGroup?.dailyBudgetMinor ?? campaign?.dailyBudgetMinor ?? null,
          lifetimeBudgetMinor: adGroup?.lifetimeBudgetMinor ?? campaign?.lifetimeBudgetMinor ?? null,
          startDate: adGroup?.startDate ?? campaign?.startDate ?? null,
          endDate: adGroup?.endDate ?? campaign?.endDate ?? null,
          ...resolveTikTokMetricSummary(row),
          instagramFollows: null,
          costPerInstagramFollow: null,
          dataQualityFlags: buildTikTokStatusQualityFlags(status),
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
      throw new ProviderReconnectRequiredError('Missing TikTok access token');
    }

    const accessToken = connection.accessToken;
    const advertiserId = account.accountId;

    try {
      const [campaignMap, { rows }] = await Promise.all([
        this.fetchCampaignMap(accessToken, advertiserId),
        this.fetchIntegratedReportRows(accessToken, advertiserId, {
          dataLevel: 'AUCTION_CAMPAIGN',
          dimensions: ['campaign_id', 'stat_time_hour'],
          dateRange,
        }),
      ]);
      const pointMap = new Map<string, CampaignReportRow[]>();

      rows.forEach((row) => {
        const dimensions = readRecord(row.dimensions);
        const bucket = parseDateHourBucket(row.stat_time_hour ?? dimensions?.stat_time_hour);
        if (!bucket) {
          return;
        }

        const key = `${bucket.date}:${bucket.dayOfWeek}:${bucket.hour}`;
        pointMap.set(key, [...(pointMap.get(key) || []), buildTikTokCampaignReportRow(row, account, advertiserId, campaignMap)]);
      });

      return Array.from(pointMap.entries()).map(([key, pointRows]) => {
        const [date, dayOfWeek, hour] = key.split(':');
        return {
          date,
          dayOfWeek: Number(dayOfWeek),
          hour: Number(hour),
          rows: pointRows,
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
      throw new ProviderReconnectRequiredError('Missing TikTok access token');
    }

    try {
      const advertiserId = account.accountId;
      const [campaignMap, { rows, omittedMetrics }] = await Promise.all([
        this.fetchCampaignMap(connection.accessToken, advertiserId),
        this.fetchIntegratedReportRows(connection.accessToken, advertiserId, {
          dataLevel: 'AUCTION_CAMPAIGN',
          dimensions: ['campaign_id'],
          metrics: tikTokConversionBreakdownMetrics,
          dateRange,
        }),
      ]);
      const breakdownRows = rows.flatMap((row) => buildTikTokConversionBreakdownRows(account, advertiserId, row, campaignMap));
      const coveredCampaignIds = new Set(breakdownRows.map((row) => row.campaignId));
      const [adGroupMap, { rows: adGroupRows, omittedMetrics: omittedAdGroupMetrics }] = await Promise.all([
        this.fetchAdGroupMap(connection.accessToken, advertiserId),
        this.fetchIntegratedReportRows(connection.accessToken, advertiserId, {
          dataLevel: 'AUCTION_ADGROUP',
          dimensions: ['adgroup_id'],
          metrics: ['conversion'],
          dateRange,
        }),
      ]);

      const fallbackRows = adGroupRows.flatMap((row): ConversionBreakdownRow[] => {
        const dimensions = readRecord(row.dimensions);
        const adGroupId = String(row.adgroup_id || row.ad_group_id || dimensions?.adgroup_id || dimensions?.ad_group_id || '');
        if (!adGroupId) {
          return [];
        }

        const count = readTikTokMetricValue(row, 'conversion');
        if (count === null || count <= 0) {
          return [];
        }

        const adGroup = adGroupMap.get(adGroupId);
        const campaignId = requireProviderId(resolveTikTokCampaignId(row) || adGroup?.campaignId);
        if (coveredCampaignIds.has(campaignId)) {
          return [];
        }
        const campaign = campaignMap.get(campaignId);

        const status = resolveTikTokStatus(adGroup?.status, campaign?.status, row.operation_status, row.status, row.secondary_status);

        return [{
          platform: 'tiktok',
          accountId: advertiserId,
          accountName: account.accountName,
          campaignId,
          campaignName: campaign?.name || `TikTok campaign ${campaignId}`,
          entityLevel: 'adset',
          entityId: adGroupId,
          entityName: adGroup?.name || `TikTok ad group ${adGroupId}`,
          adSetId: adGroupId,
          adSetName: adGroup?.name || `TikTok ad group ${adGroupId}`,
          status,
          conversionKey: adGroup?.optimizationEvent || adGroup?.customConversionId || 'optimized_conversion',
          conversionLabel: resolveTikTokOptimizationEventLabel(adGroup?.optimizationEvent || null, adGroup?.customConversionId || null),
          sourceLabel: 'TikTok optimized event',
          count,
          value: null,
          availability: 'full',
          metadata: {
            sourceType: 'tiktok_platform_reported',
            metricSource: 'optimization_event_mapping',
            optimizationEvent: adGroup?.optimizationEvent || null,
            customConversionId: adGroup?.customConversionId || null,
          },
          dataQualityFlags: buildTikTokStatusQualityFlags(status),
        } satisfies ConversionBreakdownRow];
      });

      breakdownRows.push(...fallbackRows);

      const normalizedRows = aggregateTikTokConversionBreakdownRows(breakdownRows);

      return {
        availability: 'available',
        ...(omittedMetrics || omittedAdGroupMetrics ? { completeness: 'partial' as const } : {}),
        notes: ['TikTok conversion breakdown uses TikTok Ads event-specific reporting metrics. Totals can differ from TikTok\'s generic conversion summary metric when TikTok reports repetitive event totals or source-specific event families separately.'],
        rows: normalizedRows,
      };
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }
}
