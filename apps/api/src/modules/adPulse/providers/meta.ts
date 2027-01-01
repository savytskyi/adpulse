import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { logger } from '../../../lib/logger';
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
import { normalizePlatformAccountId } from '../adMetrics/accountIds';
import { resolveMetaGraphVersion } from './metaGraphVersion';
import {
  BaseAdsProvider,
  groupPerformanceRowsByDay,
  type DatedPerformanceRow,
  ProviderConfigurationError,
  ProviderReconnectRequiredError,
  appendCommaSeparatedFields,
  buildMetaCampaignReportRow,
  buildMetaConversionBreakdownRows,
  buildMetaInstagramFollowBreakdownRow,
  buildMetaPerformanceMetricRow,
  getPlatformDisplayName,
  listDateRangeDays,
  logMetaInsightsResponseFields,
  metaOptionalInsightsRequestedFields,
  parseDate,
  parseDateOnlyBucket,
  parseMetaCustomConversionId,
  parseMetaHourlyBucket,
  readMetaUnsupportedInsightsField,
  safeNumber,
  selectPreferredMetaInstagramFollowBreakdownRows,
  selectPreferredMetaPerformanceRows,
  throwIfReconnectRequired,
  requireProviderRows,
  validateProviderNumbers,
  requireProviderId,
  visitProviderPage,
  nextProviderUrl,
  IncompleteProviderResponseError,
  PartialProviderResponseError,
  withRetry,
} from './internal';

type MetaCampaignMetadata = Partial<CampaignMetadataFields> & { status: string };

function readMetaString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readMetaMinorBudget(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsed = safeNumber(value);
  return parsed > 0 ? Math.round(parsed) : null;
}

export class MetaAdsProvider extends BaseAdsProvider {
  private readonly unsupportedInsightsFieldsByAccount = new Map<string, Set<string>>();

  constructor() {
    super('meta');
  }

  private get graphVersion() {
    return resolveMetaGraphVersion(process.env.AD_PULSE_META_API_VERSION);
  }

  private get graphBaseUrl() {
    return `https://graph.facebook.com/${this.graphVersion}`;
  }

  private async fetchCustomConversionMap(accessToken: string | null, accountId: string) {
    const normalizedAccountId = accountId.startsWith('act_') ? accountId.slice(4) : accountId;
    const rows = await this.fetchPagedRows(`${this.graphBaseUrl}/act_${normalizedAccountId}/customconversions`, {
      access_token: accessToken,
      fields: 'id,name,custom_event_type,is_archived',
      limit: 200,
    });

    return rows.reduce((accumulator, row) => {
      const id = String(row.id || '').trim();
      if (!id) {
        return accumulator;
      }

      accumulator.set(id, {
        name: String(row.name || `Custom Conversion ${id}`),
        customEventType: typeof row.custom_event_type === 'string' ? row.custom_event_type : null,
      });
      return accumulator;
    }, new Map<string, { name: string; customEventType: string | null }>());
  }

  private async fetchPagedRows(
    url: string,
    params: Record<string, unknown>,
  ): Promise<Array<Record<string, unknown>>> {
    const rows: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    const startedAt = Date.now();
    let nextUrl: string | null = url;
    const token = typeof params.access_token === 'string' ? params.access_token : null;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    let nextParams: Record<string, unknown> | null = params;

    while (nextUrl) {
      visitProviderPage(seen, nextUrl);
      const currentUrl: string = nextUrl;
      const response = nextParams
        ? await withRetry(() => axios.get(currentUrl, { params: nextParams, maxRedirects: 0 }))
        : await withRetry(() => axios.get(currentUrl, { headers, maxRedirects: 0 }));

      if (response.data?.error || (response.data?.paging != null &&
          (typeof response.data.paging !== 'object' || Array.isArray(response.data.paging)))) {
        throw new IncompleteProviderResponseError('Meta returned a malformed collection');
      }
      rows.push(...requireProviderRows(response.data?.data));
      nextUrl = nextProviderUrl(response.data?.paging?.next, url);
      nextParams = null;
    }

    logger.info('meta_provider_collection_retrieved', { pageCount: seen.size, rowCount: rows.length, durationMs: Date.now() - startedAt });
    return rows;
  }

  private getUnsupportedInsightsFields(accountId: string) {
    const existing = this.unsupportedInsightsFieldsByAccount.get(accountId);
    if (existing) {
      return existing;
    }

    const created = new Set<string>();
    this.unsupportedInsightsFieldsByAccount.set(accountId, created);
    return created;
  }

  private chunkValues<T>(values: T[], chunkSize: number) {
    const chunks: T[][] = [];

    for (let index = 0; index < values.length; index += chunkSize) {
      chunks.push(values.slice(index, index + chunkSize));
    }

    return chunks;
  }

  private readCampaignObjectStatus(campaign: Record<string, unknown>) {
    const configuredStatus = typeof campaign.status === 'string' ? campaign.status.trim() : '';
    if (configuredStatus) {
      return configuredStatus;
    }

    const effectiveStatus = typeof campaign.effective_status === 'string' ? campaign.effective_status.trim() : '';
    return effectiveStatus || null;
  }

  private readCampaignObjectMetadata(campaign: Record<string, unknown>): MetaCampaignMetadata {
    return {
      status: this.readCampaignObjectStatus(campaign) || 'UNKNOWN',
      objective: readMetaString(campaign.objective),
      optimizationGoal: readMetaString(campaign.optimization_goal ?? campaign.optimizationGoal),
      bidStrategy: readMetaString(campaign.bid_strategy ?? campaign.bidStrategy),
      dailyBudgetMinor: readMetaMinorBudget(campaign.daily_budget ?? campaign.dailyBudget),
      lifetimeBudgetMinor: readMetaMinorBudget(campaign.lifetime_budget ?? campaign.lifetimeBudget),
      startDate: parseDateOnlyBucket(campaign.start_time ?? campaign.startTime),
      endDate: parseDateOnlyBucket(campaign.stop_time ?? campaign.stopTime),
    };
  }

  private async fetchCampaignMetadataMap(accessToken: string | null, campaignIds: string[]) {
    const uniqueCampaignIds = Array.from(new Set(campaignIds.map((campaignId) => campaignId.trim()).filter(Boolean)));
    const metadataMap = new Map<string, MetaCampaignMetadata>();

    if (uniqueCampaignIds.length === 0) {
      return metadataMap;
    }

    try {
      await Promise.all(this.chunkValues(uniqueCampaignIds, 50).map(async (ids) => {
        const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/`, {
          params: {
            access_token: accessToken,
            ids: ids.join(','),
            fields: 'id,status,effective_status,objective,bid_strategy,daily_budget,lifetime_budget,start_time,stop_time',
          },
        }));
        const responseRows = response.data && typeof response.data === 'object'
          ? response.data as Record<string, unknown>
          : {};

        ids.forEach((campaignId) => {
          const campaign = responseRows[campaignId];
          if (!campaign || typeof campaign !== 'object') {
            return;
          }

          metadataMap.set(campaignId, this.readCampaignObjectMetadata(campaign as Record<string, unknown>));
        });
      }));
    } catch (error) {
      logger.warn('meta_campaign_metadata_fetch_failed', {
        campaignCount: uniqueCampaignIds.length,
        error,
      });

      try {
        await Promise.all(this.chunkValues(uniqueCampaignIds, 50).map(async (ids) => {
          const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/`, {
            params: {
              access_token: accessToken,
              ids: ids.join(','),
              fields: 'id,status,effective_status',
            },
          }));
          const responseRows = response.data && typeof response.data === 'object'
            ? response.data as Record<string, unknown>
            : {};

          ids.forEach((campaignId) => {
            if (metadataMap.has(campaignId)) {
              return;
            }

            const campaign = responseRows[campaignId];
            if (!campaign || typeof campaign !== 'object') {
              return;
            }

            metadataMap.set(campaignId, this.readCampaignObjectMetadata(campaign as Record<string, unknown>));
          });
        }));
      } catch (fallbackError) {
        logger.warn('meta_campaign_status_fallback_fetch_failed', {
          campaignCount: uniqueCampaignIds.length,
          error: fallbackError,
        });
      }
    }

    return metadataMap;
  }

  private resolveCampaignMetadata(metadataMap: Map<string, MetaCampaignMetadata>, row: Record<string, unknown>) {
    const campaignId = String(row.campaign_id || '').trim();
    return campaignId ? metadataMap.get(campaignId) || null : null;
  }

  private async fetchInsightsRowsWithOptionalFields(
    accountId: string,
    params: Record<string, unknown>,
  ): Promise<Array<Record<string, unknown>>> {
    const url = `${this.graphBaseUrl}/act_${accountId}/insights`;
    const baseFields = typeof params.fields === 'string' ? params.fields : '';
    const baseFieldSet = new Set(baseFields.split(',').map((field) => field.trim()).filter(Boolean));
    let requestedOptionalFields = metaOptionalInsightsRequestedFields.filter((field) => {
      return !baseFieldSet.has(field) && !this.getUnsupportedInsightsFields(accountId).has(field);
    });

    while (true) {
      const requestFields = requestedOptionalFields.length > 0
        ? appendCommaSeparatedFields(baseFields, ...requestedOptionalFields)
        : baseFields;
      const requestParams = requestFields === baseFields ? params : { ...params, fields: requestFields };

      try {
        const rows = await this.fetchPagedRows(url, requestParams);
        rows.forEach((row) => {
          requireProviderId(row.campaign_id);
          if (params.level === 'adset') requireProviderId(row.adset_id);
          if (params.level === 'ad') requireProviderId(row.ad_id);
          if (params.time_increment === 1 && (typeof row.date_start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date_start))) {
            throw new IncompleteProviderResponseError('Meta returned a row without a daily date');
          }
          validateProviderNumbers(row, ['spend', 'impressions', 'clicks']);
          for (const value of [row.actions, row.action_values]) {
            if (value == null) continue;
            for (const metric of requireProviderRows(value)) {
              requireProviderId(metric.action_type);
              validateProviderNumbers(metric, ['value']);
            }
          }
        });
        logMetaInsightsResponseFields({
          accountId,
          params: requestParams,
          rows,
          requestedOptionalFields,
        });
        return rows;
      } catch (error) {
        const unsupportedFieldResult = readMetaUnsupportedInsightsField(error, requestedOptionalFields);
        if (!unsupportedFieldResult) {
          throw error;
        }

        const unsupportedField = unsupportedFieldResult.field;
        if (unsupportedFieldResult.confidence === 'matched') {
          this.getUnsupportedInsightsFields(accountId).add(unsupportedField);
        }
        requestedOptionalFields = requestedOptionalFields.filter((field) => field !== unsupportedField);

        logger.info('meta_insights_optional_field_unsupported', {
          accountId,
          field: unsupportedField,
          confidence: unsupportedFieldResult.confidence,
          insightsLevel: typeof params.level === 'string' ? params.level : null,
          error,
        });
      }
    }
  }

  private async fetchInstagramFollowBreakdownRows(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ) {
    const accountId = account.accountId.startsWith('act_') ? account.accountId.slice(4) : account.accountId;
    const levelRequests = [
      {
        level: 'campaign',
        fields: 'account_id,account_name,campaign_id,campaign_name,actions',
      },
      {
        level: 'adset',
        fields: 'account_id,account_name,campaign_id,campaign_name,adset_id,adset_name,actions',
      },
      {
        level: 'ad',
        fields: 'account_id,account_name,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,actions',
      },
    ] as const;

    const settledRows = await Promise.allSettled(levelRequests.map((request) =>
      this.fetchInsightsRowsWithOptionalFields(accountId, {
        access_token: connection.accessToken,
        level: request.level,
        time_range: JSON.stringify({ since: dateRange.start, until: dateRange.end }),
        fields: request.fields,
        limit: request.level === 'ad' ? 500 : 200,
      })));

    const followRows = settledRows.flatMap((result, index) => {
      if (result.status === 'rejected') {
        logger.debug('meta_instagram_follow_breakdown_level_unavailable', {
          accountId,
          insightsLevel: levelRequests[index]?.level,
          error: result.reason,
        });
        return [];
      }

      return result.value;
    });

    const campaignMetadataMap = await this.fetchCampaignMetadataMap(
      connection.accessToken,
      followRows.map((row) => String(row.campaign_id || '')),
    );

    const rows = selectPreferredMetaInstagramFollowBreakdownRows(
      followRows
        .map((row) => {
          const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);
          return buildMetaInstagramFollowBreakdownRow(account, row, metadata?.status || 'UNKNOWN');
        })
        .filter((row): row is ConversionBreakdownRow => Boolean(row)),
    );
    return { rows, complete: settledRows.every((result) => result.status === 'fulfilled') };
  }

  private get appId(): string {
    return process.env.AD_PULSE_META_APP_ID || process.env.FACEBOOK_APP_ID || '';
  }

  private get appSecret(): string {
    return process.env.AD_PULSE_META_APP_SECRET || process.env.FACEBOOK_APP_SECRET || '';
  }

  private isLiveConfigured(): boolean {
    return Boolean(this.appId && this.appSecret);
  }

  private async exchangeForLongLivedToken(accessToken: string, fallbackExpiresAt: Date | null): Promise<ProviderRefreshResult> {
    const response = await withRetry(() =>
      axios.get(`${this.graphBaseUrl}/oauth/access_token`, {
        params: {
          grant_type: 'fb_exchange_token',
          client_id: this.appId,
          client_secret: this.appSecret,
          fb_exchange_token: accessToken,
        },
      }),
    );

    const expiresIn = safeNumber(response.data?.expires_in);

    return {
      accessToken: response.data?.access_token || accessToken,
      refreshToken: null,
      expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : fallbackExpiresAt,
      metadata: { source: 'live' },
    };
  }

  override buildAuthorizationUrl(state: string, redirectUri: string): string | null {
    if (!this.isLiveConfigured()) {
      return null;
    }

    const params = new URLSearchParams({
      client_id: this.appId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
      scope: 'ads_read',
    });

    return `https://www.facebook.com/${this.graphVersion}/dialog/oauth?${params.toString()}`;
  }

  async connect(input: ProviderConnectInput): Promise<ProviderConnectResult> {
    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live connections`);
    }

    try {
      const response = await withRetry(() =>
        axios.get(`${this.graphBaseUrl}/oauth/access_token`, {
          params: {
            client_id: this.appId,
            client_secret: this.appSecret,
            redirect_uri: input.redirectUri,
            code: input.code,
          },
        }),
      );

      const accessToken = typeof response.data?.access_token === 'string' ? response.data.access_token : null;
      const expiresIn = safeNumber(response.data?.expires_in);
      const shortLivedExpiresAt = expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null;

      if (!accessToken) {
        return {
          accessToken: null,
          refreshToken: null,
          expiresAt: shortLivedExpiresAt,
          metadata: { source: 'live' },
          mode: 'live',
        };
      }

      const longLived = await this.exchangeForLongLivedToken(accessToken, shortLivedExpiresAt);

      return {
        accessToken: longLived.accessToken,
        refreshToken: longLived.refreshToken,
        expiresAt: longLived.expiresAt,
        externalUserId: await this.fetchUserId(longLived.accessToken),
        metadata: longLived.metadata,
        mode: 'live',
      };
    } catch (error) {
      logger.warn('meta_connection_token_exchange_failed', {
        error,
      });
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  /** Only the id, which is different in every app. Without it nobody could tell whose permission a disconnect would end. */
  private async fetchUserId(accessToken: string | null): Promise<string> {
    const response = await withRetry(() => axios.get(`${this.graphBaseUrl}/me`, { params: { access_token: accessToken, fields: 'id' } }));
    return requireProviderId(response.data?.id);
  }

  async refreshToken(connection: ProviderConnectionContext): Promise<ProviderRefreshResult> {
    if (this.shouldUseMockData(connection)) {
      return this.buildMockRefreshResult(connection);
    }

    if (!this.isLiveConfigured()) {
      throw new ProviderConfigurationError(`${getPlatformDisplayName(this.platform)} is not configured for live token refresh`);
    }

    if (!connection.accessToken) {
      throw new ProviderReconnectRequiredError('Missing Meta access token');
    }

    try {
      const refreshed = await this.exchangeForLongLivedToken(connection.accessToken, connection.expiresAt);
      let externalUserId: string | undefined;
      if (!connection.externalUserId) {
        // For connections from before the id was stored. The import does not need it, so it can wait for the next refresh.
        externalUserId = await this.fetchUserId(refreshed.accessToken).catch((error: unknown) => {
          logger.warn('meta_identity_lookup_failed', { connectionId: connection.connectionId, error });
          return undefined;
        });
      }
      return { ...refreshed, externalUserId, metadata: connection.metadata };
    } catch (error) {
      logger.warn('meta_token_refresh_failed', {
        connectionId: connection.connectionId,
        userId: connection.userId,
        error,
      });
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
      const rows = await this.fetchPagedRows(`${this.graphBaseUrl}/me/adaccounts`, {
        access_token: connection.accessToken,
        fields: 'id,name,account_status,currency,timezone_name',
        limit: 50,
      });

      return rows.map((account) => ({
        accountId: normalizePlatformAccountId(this.platform, requireProviderId(account.id)),
        accountName: String(account.name || 'Meta Account'),
        currency: typeof account.currency === 'string' && account.currency.trim() ? account.currency.trim().toUpperCase() : null,
        timezone: typeof account.timezone_name === 'string' && account.timezone_name.trim() ? account.timezone_name.trim() : null,
        metadata: { accountStatus: account.account_status },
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

    try {
      const accountId = account.accountId.startsWith('act_') ? account.accountId.slice(4) : account.accountId;
      const rows = await this.fetchInsightsRowsWithOptionalFields(accountId, {
        access_token: connection.accessToken,
        level: 'campaign',
        time_range: JSON.stringify({ since: dateRange.start, until: dateRange.end }),
        fields:
          'account_id,account_name,campaign_id,campaign_name,spend,impressions,clicks,ctr,cpc,cpm,actions,action_values',
        limit: 200,
      });
      const campaignMetadataMap = await this.fetchCampaignMetadataMap(
        connection.accessToken,
        rows.map((row) => String(row.campaign_id || '')),
      );

      return rows.map((row: Record<string, unknown>) => {
        const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);
        return buildMetaCampaignReportRow(account, row, metadata?.status || 'UNKNOWN', metadata || undefined);
      });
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

    const rows = await this.loadPerformanceRows(connection, account, dateRange, false);
    return selectPreferredMetaPerformanceRows(rows.map(({ row }) => row));
  }

  override async fetchPerformanceRowsTimeline(
    connection: ProviderConnectionContext,
    account: ProviderAdAccount,
    dateRange: DateRange,
  ): Promise<PerformanceMetricTimelinePoint[]> {
    if (this.shouldUseMockData(connection)) {
      return super.fetchPerformanceRowsTimeline(connection, account, dateRange);
    }

    const points = groupPerformanceRowsByDay(await this.loadPerformanceRows(connection, account, dateRange, true), dateRange);
    return points.map((point) => ({ ...point, rows: selectPreferredMetaPerformanceRows(point.rows) }));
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
      const accountId = account.accountId.startsWith('act_') ? account.accountId.slice(4) : account.accountId;
      const period = {
        time_range: JSON.stringify({ since: dateRange.start, until: dateRange.end }),
        ...(daily ? { time_increment: 1 } : {}),
      };
      const dateField = daily ? 'date_start,' : '';
      const readDate = (row: Record<string, unknown>) => daily ? requireProviderId(row.date_start) : null;
      const settledRows = await Promise.allSettled([
        this.fetchInsightsRowsWithOptionalFields(accountId, {
          access_token: connection.accessToken,
          level: 'campaign',
          ...period,
          fields: `${dateField}account_id,account_name,campaign_id,campaign_name,spend,impressions,clicks,ctr,cpc,cpm,actions,action_values`,
          limit: daily ? 500 : 200,
        }),
        this.fetchInsightsRowsWithOptionalFields(accountId, {
          access_token: connection.accessToken,
          level: 'adset',
          ...period,
          fields: `${dateField}account_id,account_name,campaign_id,campaign_name,adset_id,adset_name,spend,impressions,clicks,ctr,cpc,cpm,actions,action_values`,
          limit: 500,
        }),
        this.fetchInsightsRowsWithOptionalFields(accountId, {
          access_token: connection.accessToken,
          level: 'ad',
          ...period,
          fields: `${dateField}account_id,account_name,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,ctr,cpc,cpm,actions,action_values`,
          limit: 500,
        }),
      ]);

      const [campaignResult, adsetResult, adResult] = settledRows;
      if (campaignResult.status === 'rejected' || adsetResult.status === 'rejected' || adResult.status === 'rejected') {
        const failed = settledRows.filter((result) => result.status === 'rejected');
        failed.forEach(({ reason }) => throwIfReconnectRequired(reason));
        if (failed.length === settledRows.length) throw failed[0]!.reason;
        throw new PartialProviderResponseError('Meta performance retrieval was incomplete across entity levels');
      }

      const campaignMetadataMap = await this.fetchCampaignMetadataMap(
        connection.accessToken,
        [campaignResult.value, adsetResult.value, adResult.value].flat().map((row) => String(row.campaign_id || '')),
      );

      const campaignRows = campaignResult.value.map((row) => {
        const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);
        return { date: readDate(row), row: buildMetaPerformanceMetricRow(
          account,
          row,
          {
            entityLevel: 'campaign',
            entityId: String(row.campaign_id || ''),
            entityName: String(row.campaign_name || 'Untitled campaign'),
            entityType: 'campaign',
          },
          metadata?.status || 'UNKNOWN',
          metadata || undefined,
        ) };
      });
      const adsetRows = adsetResult.value.map((row) => {
        const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);
        return { date: readDate(row), row: buildMetaPerformanceMetricRow(
          account,
          row,
          {
            entityLevel: 'subcampaign',
            entityId: String(row.adset_id || ''),
            entityName: String(row.adset_name || 'Untitled ad set'),
            entityType: 'meta_ad_set',
            adSetId: String(row.adset_id || ''),
            adSetName: String(row.adset_name || 'Untitled ad set'),
          },
          metadata?.status || 'UNKNOWN',
          metadata || undefined,
        ) };
      });
      const adRows = adResult.value.map((row) => {
        const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);
        return { date: readDate(row), row: buildMetaPerformanceMetricRow(
          account,
          row,
          {
            entityLevel: 'subcampaign',
            entityId: String(row.ad_id || ''),
            entityName: String(row.ad_name || 'Untitled ad'),
            entityType: 'meta_ad',
            adSetId: String(row.adset_id || ''),
            adSetName: String(row.adset_name || 'Untitled ad set'),
          },
          metadata?.status || 'UNKNOWN',
          metadata || undefined,
        ) };
      });

      return [...campaignRows, ...adsetRows, ...adRows];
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

    try {
      const accountId = account.accountId.startsWith('act_') ? account.accountId.slice(4) : account.accountId;
      const rows = await this.fetchInsightsRowsWithOptionalFields(accountId, {
        access_token: connection.accessToken,
        level: 'campaign',
        time_increment: 1,
        time_range: JSON.stringify({ since: dateRange.start, until: dateRange.end }),
        fields:
          'date_start,account_id,account_name,campaign_id,campaign_name,spend,impressions,clicks,ctr,cpc,cpm,actions,action_values',
        limit: 500,
      });
      const campaignMetadataMap = await this.fetchCampaignMetadataMap(
        connection.accessToken,
        rows.map((row) => String(row.campaign_id || '')),
      );

      const pointMap = new Map<string, CampaignReportRow[]>();

      rows.forEach((row: Record<string, unknown>) => {
        const date = requireProviderId(row.date_start);
        if (date < dateRange.start || date > dateRange.end) throw new IncompleteProviderResponseError('Meta returned an invalid daily date');
        const rows = pointMap.get(date) || [];

        const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);

        rows.push({
          ...buildMetaCampaignReportRow(account, row, metadata?.status || 'UNKNOWN', metadata || undefined),
          rawPayload: row,
        });

        pointMap.set(date, rows);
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
      const accountId = account.accountId.startsWith('act_') ? account.accountId.slice(4) : account.accountId;
      const rows = await this.fetchInsightsRowsWithOptionalFields(accountId, {
        access_token: connection.accessToken,
        level: 'campaign',
        time_increment: 1,
        time_range: JSON.stringify({ since: dateRange.start, until: dateRange.end }),
        breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone',
        fields:
          'date_start,account_id,account_name,campaign_id,campaign_name,spend,impressions,clicks,ctr,cpc,cpm,actions,action_values',
        limit: 500,
      });
      const campaignMetadataMap = await this.fetchCampaignMetadataMap(
        connection.accessToken,
        rows.map((row) => String(row.campaign_id || '')),
      );

      const pointMap = new Map<string, CampaignReportRow[]>();

      rows.forEach((row: Record<string, unknown>) => {
        const hour = parseMetaHourlyBucket(row.hourly_stats_aggregated_by_advertiser_time_zone);
        if (hour === null) {
          return;
        }

        const date = requireProviderId(row.date_start);
        if (date < dateRange.start || date > dateRange.end) throw new IncompleteProviderResponseError('Meta returned an invalid daily date');
        const dayOfWeek = parseDate(date).getUTCDay();
        const key = `${dayOfWeek}:${hour}:${date}`;
        const rows = pointMap.get(key) || [];

        const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);
        rows.push(buildMetaCampaignReportRow(account, row, metadata?.status || 'UNKNOWN', metadata || undefined));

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
      const accountId = account.accountId.startsWith('act_') ? account.accountId.slice(4) : account.accountId;
      const rows = await this.fetchInsightsRowsWithOptionalFields(accountId, {
        access_token: connection.accessToken,
        level: 'campaign',
        time_range: JSON.stringify({ since: dateRange.start, until: dateRange.end }),
        fields: 'account_id,account_name,campaign_id,campaign_name,actions,action_values',
        limit: 200,
      });

      const customActionTypes = Array.from(new Set(rows.flatMap((row) => {
        const actions = Array.isArray(row.actions) ? row.actions : [];
        return actions
          .map((action) => (action && typeof action === 'object' ? String((action as Record<string, unknown>).action_type || '') : ''))
          .filter((actionType) => parseMetaCustomConversionId(actionType) !== null);
      })));

      let customConversionsComplete = true;
      let customConversionMap = new Map<string, { name: string; customEventType: string | null }>();
      if (customActionTypes.length > 0) {
        try {
          customConversionMap = await this.fetchCustomConversionMap(connection.accessToken, accountId);
          customConversionsComplete = customActionTypes.every((actionType) => {
            const id = parseMetaCustomConversionId(actionType);
            return id !== null && customConversionMap.has(id);
          });
        } catch {
          customConversionsComplete = false;
          customConversionMap = new Map();
        }
      }

      const instagramFollows = await this.fetchInstagramFollowBreakdownRows(connection, account, dateRange);
      const campaignMetadataMap = await this.fetchCampaignMetadataMap(
        connection.accessToken,
        rows.map((row) => String(row.campaign_id || '')),
      );
      const notes = ['Meta conversion breakdown uses action-type mapping and may not perfectly match Meta\'s aggregate conversions total.'];
      if (instagramFollows.rows.length > 0) {
        notes.push('Instagram follows are Meta-reported platform outcomes, not pixel/CAPI conversions, and historical availability can vary by account and API response shape.');
      }

      return {
        availability: 'partial',
        completeness: customConversionsComplete && instagramFollows.complete ? 'complete' : 'partial',
        notes,
        rows: [
          ...rows.flatMap((row: Record<string, unknown>) => {
            const metadata = this.resolveCampaignMetadata(campaignMetadataMap, row);
            return buildMetaConversionBreakdownRows({
              platform: 'meta',
              accountId: normalizePlatformAccountId(this.platform, String(row.account_id || account.accountId)),
              accountName: String(row.account_name || account.accountName),
              campaignId: String(row.campaign_id || ''),
              campaignName: String(row.campaign_name || 'Untitled campaign'),
              status: metadata?.status || 'UNKNOWN',
            }, row.actions, row.action_values, customConversionMap);
          }),
          ...instagramFollows.rows,
        ],
      };
    } catch (error) {
      throwIfReconnectRequired(error);
      throw error;
    }
  }

  override supportsHourlyBreakdown(): boolean {
    return true;
  }

}
