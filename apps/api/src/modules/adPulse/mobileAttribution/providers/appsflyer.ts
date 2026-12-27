import { requireProviderRows } from '../../../../lib/providerPagination';
import { providerAxios as axios, withProviderRetry } from '../../../../lib/providerRequests';
import {
  AttributionAppPlatform,
  AttributionProvider,
  AttributionProviderConnectionInput,
  AttributionProviderContext,
  AttributionProviderSyncResult,
  AttributionSyncInput,
  NormalizedAttributionCohort,
  NormalizedAttributionEvent,
  NormalizedAttributionLink,
  StoredAttributionApp,
} from '../types';
import {
  AttributionProviderConfigurationError,
  AttributionProviderReconnectRequiredError,
} from './errors';

type ReportKind = 'installs' | 'in_app_events' | 'uninstalls' | 'reinstalls';

function normalizeText(value: unknown, maxLength = 255): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

function normalizeCurrency(value: unknown): string | null {
  const normalized = normalizeText(value, 10);
  return normalized ? normalized.toUpperCase() : null;
}

function normalizeCountryCode(value: unknown): string | null {
  const normalized = normalizeText(value, 8);
  return normalized ? normalized.toUpperCase() : null;
}

function normalizeNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    return value !== 0;
  }

  const normalized = normalizeText(value, 16)?.toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

function normalizeFieldName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function createRowAccessor(row: Record<string, unknown>) {
  const values = new Map<string, unknown>();

  Object.entries(row).forEach(([key, value]) => {
    values.set(normalizeFieldName(key), value);
  });

  return {
    get(...candidateKeys: string[]) {
      for (const key of candidateKeys) {
        const value = values.get(normalizeFieldName(key));
        if (value !== undefined && value !== null && value !== '') {
          return value;
        }
      }

      return null;
    },
  };
}

function parseDateValue(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }

  const normalized = normalizeText(value, 128);
  if (!normalized) {
    return null;
  }

  const direct = new Date(normalized);
  if (!Number.isNaN(direct.getTime())) {
    return direct;
  }

  const normalizedWithTimezone = normalized.includes(' ') && !normalized.endsWith('Z')
    ? new Date(normalized.replace(' ', 'T') + 'Z')
    : null;

  if (normalizedWithTimezone && !Number.isNaN(normalizedWithTimezone.getTime())) {
    return normalizedWithTimezone;
  }

  return null;
}

function safeRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseCsv(content: string): Record<string, unknown>[] {
  const rows: string[][] = [];
  let field = '';
  let currentRow: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    const nextCharacter = content[index + 1];

    if (character === '"') {
      if (inQuotes && nextCharacter === '"') {
        field += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && character === ',') {
      currentRow.push(field);
      field = '';
      continue;
    }

    if (!inQuotes && (character === '\n' || character === '\r')) {
      if (character === '\r' && nextCharacter === '\n') {
        index += 1;
      }

      currentRow.push(field);
      field = '';
      if (currentRow.some((value) => value.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      continue;
    }

    field += character;
  }

  if (inQuotes) throw new Error('AppsFlyer returned incomplete CSV');
  if (field.length > 0 || currentRow.length > 0) {
    currentRow.push(field);
    if (currentRow.some((value) => value.length > 0)) {
      rows.push(currentRow);
    }
  }

  const [header, ...dataRows] = rows;
  if (!header || header.length < 2 || dataRows.some((row) => row.length !== header.length)) {
    throw new Error('AppsFlyer returned a malformed CSV report');
  }

  return dataRows.map((row) => Object.fromEntries(
    header.map((column, index) => [column.trim(), row[index] ?? '']),
  ));
}

function parseResponseRows(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return requireProviderRows(data);

  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return parseResponseRows(JSON.parse(trimmed));
    }
    return parseCsv(trimmed);
  }

  const record = safeRecord(data);
  return requireProviderRows(record?.rows ?? record?.data);
}

function resolveAttributionType(row: Record<string, unknown>) {
  const accessor = createRowAccessor(row);
  const explicitType = normalizeText(accessor.get('attribution_type', 'af_attribution_type'), 32)?.toLowerCase();
  const mediaSource = normalizeText(accessor.get('media_source'), 120)?.toLowerCase();

  if (explicitType === 'skan' || normalizeBoolean(accessor.get('is_skan'))) {
    return 'skan' as const;
  }

  if (normalizeBoolean(accessor.get('is_retargeting', 'retargeting_conversion_type'))) {
    return 'retargeting' as const;
  }

  if (explicitType === 'organic' || mediaSource === 'organic') {
    return 'organic' as const;
  }

  if (explicitType === 'non_organic' || mediaSource) {
    return 'non_organic' as const;
  }

  return 'unknown' as const;
}

function resolveEventType(reportKind: ReportKind, row: Record<string, unknown>) {
  if (reportKind === 'installs' || reportKind === 'reinstalls') {
    return 'install' as const;
  }

  if (reportKind === 'uninstalls') {
    return 'custom' as const;
  }

  const accessor = createRowAccessor(row);
  const eventName = normalizeText(accessor.get('event_name', 'eventname', 'af_event_name'), 120)?.toLowerCase() || '';
  const revenue = normalizeNumber(accessor.get('event_revenue', 'af_revenue', 'revenue')) || 0;

  if (eventName === 'af_session' || eventName === 'session') {
    return 'session' as const;
  }

  if (/sub|trial|renew/.test(eventName)) {
    return 'subscribe' as const;
  }

  if (revenue > 0 || /purchase|sale|checkout|revenue/.test(eventName)) {
    return 'purchase' as const;
  }

  return 'custom' as const;
}

function resolveAppPlatform(row: Record<string, unknown>, fallback: AttributionAppPlatform): AttributionAppPlatform {
  const accessor = createRowAccessor(row);
  const normalized = normalizeText(accessor.get('platform', 'os', 'device_platform'), 32)?.toLowerCase();

  if (!normalized) {
    return fallback;
  }

  if (normalized.includes('ios')) {
    return 'ios';
  }

  if (normalized.includes('android')) {
    return 'android';
  }

  return fallback;
}

function buildEventDedupeKey(input: {
  ingestionSource: string;
  appExternalId: string;
  eventType: string;
  eventName: string | null;
  occurredAt: Date;
  userProviderId: string | null;
  customerUserId: string | null;
  campaignId: string | null;
  externalEventId: string | null;
}) {
  return [
    'appsflyer',
    input.ingestionSource,
    input.appExternalId,
    input.eventType,
    input.eventName || 'na',
    input.occurredAt.toISOString(),
    input.externalEventId || 'na',
    input.userProviderId || 'na',
    input.customerUserId || 'na',
    input.campaignId || 'na',
  ].join(':');
}

function buildCohortDedupeKey(input: {
  appExternalId: string;
  cohortDate: Date;
  retentionDay: number;
  mediaSource: string | null;
  campaignId: string | null;
  countryCode: string | null;
  appPlatform: AttributionAppPlatform;
}) {
  return [
    'appsflyer',
    input.appExternalId,
    input.cohortDate.toISOString().slice(0, 10),
    input.retentionDay,
    input.mediaSource || 'na',
    input.campaignId || 'na',
    input.countryCode || 'na',
    input.appPlatform,
  ].join(':');
}

function buildLinkRows(events: NormalizedAttributionEvent[]): NormalizedAttributionLink[] {
  const links = new Map<string, NormalizedAttributionLink>();

  events.forEach((event) => {
    const url = normalizeText(event.deepLinkUrl, 2000);
    const externalLinkId = normalizeText(event.externalLinkId, 255) || (url ? `url:${url}` : null);

    if (!externalLinkId || !url) {
      return;
    }

    links.set(`${event.appExternalId}:${externalLinkId}`, {
      provider: 'appsflyer',
      appExternalId: event.appExternalId,
      externalLinkId,
      url,
      linkType: event.externalLinkId ? 'one_link' : 'deep_link',
      campaignId: event.campaignId,
      campaignName: event.campaignName,
      mediaSource: event.mediaSource,
      rawPayload: event.rawPayload,
    });
  });

  return Array.from(links.values());
}

function resolveWebhookApp(record: Record<string, unknown>, apps: StoredAttributionApp[]) {
  const accessor = createRowAccessor(record);
  const appIdentifier = normalizeText(accessor.get('app_id', 'appsid', 'bundle_id', 'package_name', 'appsflyer_id'), 255);

  if (appIdentifier) {
    const byExternalId = apps.find((app) => app.externalAppId === appIdentifier);
    if (byExternalId) {
      return byExternalId;
    }

    const byBundleId = apps.find((app) => app.bundleId === appIdentifier);
    if (byBundleId) {
      return byBundleId;
    }
  }

  return apps.length === 1 ? apps[0] || null : null;
}

function normalizeBatchEvent(reportKind: ReportKind, app: StoredAttributionApp, row: Record<string, unknown>): NormalizedAttributionEvent | null {
  const accessor = createRowAccessor(row);
  const occurredAt = parseDateValue(
    accessor.get('event_time', 'install_time', 'reinstall_time', 'uninstall_time', 'event_date', 'install_date'),
  );

  if (!occurredAt) {
    return null;
  }

  const eventName = reportKind === 'uninstalls'
    ? 'uninstall'
    : normalizeText(accessor.get('event_name', 'eventname', 'af_event_name'), 120);
  const eventType = resolveEventType(reportKind, row);
  const userProviderId = normalizeText(accessor.get('appsflyer_id', 'af_user_id'), 191);
  const customerUserId = normalizeText(accessor.get('customer_user_id', 'customeruserid', 'cuid'), 191);
  const campaignId = normalizeText(accessor.get('campaign_id', 'af_campaign_id'), 191);
  const externalEventId = normalizeText(accessor.get('event_uuid', 'event_id', 'af_event_id'), 255);

  return {
    provider: 'appsflyer',
    ingestionSource: 'pull_api',
    dedupeKey: buildEventDedupeKey({
      ingestionSource: 'pull_api',
      appExternalId: app.externalAppId,
      eventType,
      eventName,
      occurredAt,
      userProviderId,
      customerUserId,
      campaignId,
      externalEventId,
    }),
    appExternalId: app.externalAppId,
    eventType,
    eventName: eventName || undefined,
    occurredAt,
    userProviderId: userProviderId || undefined,
    customerUserId: customerUserId || undefined,
    mediaSource: normalizeText(accessor.get('media_source', 'pid', 'source'), 120) || undefined,
    campaignName: normalizeText(accessor.get('campaign', 'campaign_name', 'c'), 255) || undefined,
    campaignId: campaignId || undefined,
    adsetName: normalizeText(accessor.get('adset', 'adset_name', 'ad_set'), 255) || undefined,
    adsetId: normalizeText(accessor.get('adset_id', 'ad_set_id'), 191) || undefined,
    countryCode: normalizeCountryCode(accessor.get('country_code', 'country')) || undefined,
    appPlatform: resolveAppPlatform(row, app.appPlatform),
    attributionType: resolveAttributionType(row),
    revenue: normalizeNumber(accessor.get('event_revenue', 'af_revenue', 'revenue')) || undefined,
    currency: normalizeCurrency(accessor.get('event_revenue_currency', 'currency')) || undefined,
    deepLinkUrl: normalizeText(accessor.get('deep_link_url', 'deeplink_url', 'deep_link_value'), 2000) || undefined,
    externalLinkId: normalizeText(accessor.get('one_link_id', 'onelink_id'), 255) || undefined,
    externalEventId: externalEventId || undefined,
    rawPayload: row,
  };
}

function normalizeWebhookEvent(app: StoredAttributionApp, row: Record<string, unknown>): NormalizedAttributionEvent | null {
  const accessor = createRowAccessor(row);
  const occurredAt = parseDateValue(accessor.get('event_time', 'install_time', 'event_timestamp', 'timestamp'));

  if (!occurredAt) {
    return null;
  }

  const rawEventType = normalizeText(accessor.get('event_type', 'type'), 32)?.toLowerCase();
  const rawEventName = normalizeText(accessor.get('event_name', 'eventName', 'af_event_name'), 120);
  const revenue = normalizeNumber(accessor.get('event_revenue', 'af_revenue', 'revenue'));
  const eventType = rawEventType === 'install'
    ? 'install'
    : rawEventType === 'session'
      ? 'session'
      : rawEventType === 'purchase'
        ? 'purchase'
        : rawEventType === 'subscribe'
          ? 'subscribe'
          : rawEventName && /sub|trial|renew/i.test(rawEventName)
            ? 'subscribe'
            : revenue && revenue > 0
              ? 'purchase'
              : 'custom';
  const userProviderId = normalizeText(accessor.get('appsflyer_id', 'af_user_id'), 191);
  const customerUserId = normalizeText(accessor.get('customer_user_id', 'customeruserid', 'cuid'), 191);
  const campaignId = normalizeText(accessor.get('campaign_id', 'af_campaign_id'), 191);
  const externalEventId = normalizeText(accessor.get('event_id', 'event_uuid', 'af_event_id'), 255);

  return {
    provider: 'appsflyer',
    ingestionSource: 'push_api',
    dedupeKey: buildEventDedupeKey({
      ingestionSource: 'push_api',
      appExternalId: app.externalAppId,
      eventType,
      eventName: rawEventName,
      occurredAt,
      userProviderId,
      customerUserId,
      campaignId,
      externalEventId,
    }),
    appExternalId: app.externalAppId,
    eventType,
    eventName: rawEventName || undefined,
    occurredAt,
    userProviderId: userProviderId || undefined,
    customerUserId: customerUserId || undefined,
    mediaSource: normalizeText(accessor.get('media_source', 'pid', 'source'), 120) || undefined,
    campaignName: normalizeText(accessor.get('campaign', 'campaign_name', 'c'), 255) || undefined,
    campaignId: campaignId || undefined,
    adsetName: normalizeText(accessor.get('adset', 'adset_name', 'ad_set'), 255) || undefined,
    adsetId: normalizeText(accessor.get('adset_id', 'ad_set_id'), 191) || undefined,
    countryCode: normalizeCountryCode(accessor.get('country_code', 'country')) || undefined,
    appPlatform: resolveAppPlatform(row, app.appPlatform),
    attributionType: resolveAttributionType(row),
    revenue: revenue || undefined,
    currency: normalizeCurrency(accessor.get('event_revenue_currency', 'currency')) || undefined,
    deepLinkUrl: normalizeText(accessor.get('deep_link_url', 'deeplink_url', 'deep_link_value'), 2000) || undefined,
    externalLinkId: normalizeText(accessor.get('one_link_id', 'onelink_id'), 255) || undefined,
    externalEventId: externalEventId || undefined,
    rawPayload: row,
  };
}

function normalizeCohortRow(app: StoredAttributionApp, row: Record<string, unknown>): NormalizedAttributionCohort | null {
  const accessor = createRowAccessor(row);
  const cohortDate = parseDateValue(accessor.get('cohort_date', 'install_date', 'date'));
  const retentionDay = normalizeNumber(accessor.get('retention_day', 'days_after_install', 'cohort_day'));

  if (!cohortDate || retentionDay === null) {
    return null;
  }

  const mediaSource = normalizeText(accessor.get('media_source', 'pid'), 120);
  const campaignId = normalizeText(accessor.get('campaign_id', 'af_campaign_id'), 191);
  const appPlatform = resolveAppPlatform(row, app.appPlatform);
  const countryCode = normalizeCountryCode(accessor.get('country_code', 'country'));

  return {
    provider: 'appsflyer',
    dedupeKey: buildCohortDedupeKey({
      appExternalId: app.externalAppId,
      cohortDate,
      retentionDay,
      mediaSource,
      campaignId,
      countryCode,
      appPlatform,
    }),
    appExternalId: app.externalAppId,
    cohortDate,
    retentionDay,
    mediaSource: mediaSource || undefined,
    campaignName: normalizeText(accessor.get('campaign', 'campaign_name'), 255) || undefined,
    campaignId: campaignId || undefined,
    countryCode: countryCode || undefined,
    appPlatform,
    installs: normalizeNumber(accessor.get('installs', 'cohort_size')),
    purchasers: normalizeNumber(accessor.get('purchasers', 'paying_users', 'conversions')),
    revenue: normalizeNumber(accessor.get('revenue', 'cohort_revenue')),
    currency: normalizeCurrency(accessor.get('currency')),
    retentionRate: normalizeNumber(accessor.get('retention_rate', 'retention')),
    ltv: normalizeNumber(accessor.get('ltv', 'cohort_ltv')),
    rawPayload: row,
  };
}

async function fetchAppsFlyerRows(url: string, apiToken: string, params: Record<string, unknown>) {
  try {
    const response = await withProviderRetry(() => axios.get(url, {
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
      params,
      timeout: 30000,
    }));

    const rows = parseResponseRows(response.data);
    if (rows.length >= 200_000) throw new Error('AppsFlyer returned a report at the row limit');
    return rows;
  } catch (error) {
    if (axios.isAxiosError(error) && (error.response?.status === 401 || error.response?.status === 403)) {
      throw new AttributionProviderReconnectRequiredError('AppsFlyer rejected the configured credentials');
    }

    throw error;
  }
}

function readObject(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function readRequiredString(value: unknown, fieldName: string, maxLength = 255): string {
  const normalized = normalizeText(value, maxLength);

  if (!normalized) {
    throw new AttributionProviderConfigurationError(`${fieldName} is required`);
  }

  return normalized;
}

function parseAppPlatform(value: unknown): AttributionAppPlatform {
  const normalized = normalizeText(value, 16)?.toLowerCase();

  if (normalized === 'ios' || normalized === 'android' || normalized === 'other') {
    return normalized;
  }

  throw new AttributionProviderConfigurationError('apps[].appPlatform must be ios, android, or other');
}

export class AppsFlyerAttributionProvider implements AttributionProvider {
  readonly provider = 'appsflyer' as const;

  parseConnectionInput(input: unknown): AttributionProviderConnectionInput {
    const payload = readObject(input);
    if (!payload) {
      throw new AttributionProviderConfigurationError('AppsFlyer connection payload must be an object');
    }

    const apps = Array.isArray(payload.apps) ? payload.apps : [];
    if (apps.length === 0) {
      throw new AttributionProviderConfigurationError('At least one AppsFlyer app is required');
    }

    return {
      apiToken: readRequiredString(payload.apiToken, 'apiToken', 1024),
      webhookSecret: normalizeText(payload.webhookSecret, 512),
      accountName: normalizeText(payload.accountName, 120),
      externalAccountId: normalizeText(payload.externalAccountId, 255),
      metadata: safeRecord(payload.metadata),
      apps: apps.map((app, index) => {
        const record = readObject(app);
        if (!record) {
          throw new AttributionProviderConfigurationError(`apps[${index}] must be an object`);
        }

        return {
          externalAppId: readRequiredString(record.externalAppId, `apps[${index}].externalAppId`),
          name: readRequiredString(record.name, `apps[${index}].name`, 120),
          appPlatform: parseAppPlatform(record.appPlatform),
          bundleId: normalizeText(record.bundleId, 255),
          appStoreId: normalizeText(record.appStoreId, 255),
          timezone: normalizeText(record.timezone, 100),
          currency: normalizeCurrency(record.currency),
          isSelected: record.isSelected === undefined ? true : normalizeBoolean(record.isSelected),
          metadata: safeRecord(record.metadata),
        };
      }),
    };
  }

  async sync(context: AttributionProviderContext, input: AttributionSyncInput): Promise<AttributionProviderSyncResult> {
    if (!context.account.apiToken) {
      throw new AttributionProviderConfigurationError('AppsFlyer API token is missing');
    }

    const rawDataBaseUrl = process.env.AD_PULSE_APPSFLYER_RAW_DATA_BASE_URL || 'https://hq1.appsflyer.com/api/raw-data/export/app';
    const masterApiBaseUrl = process.env.AD_PULSE_APPSFLYER_MASTER_API_BASE_URL || 'https://hq1.appsflyer.com/api/master-agg-data/v1';
    const apps = context.apps.length > 0 ? context.apps : [];
    const events: NormalizedAttributionEvent[] = [];
    const cohorts: NormalizedAttributionCohort[] = [];

    for (const app of apps) {
      if (input.pullEvents) {
        const reportKinds: ReportKind[] = ['installs', 'in_app_events', 'uninstalls', 'reinstalls'];

        const reportRows = await Promise.all(reportKinds.map(async (reportKind) => {
          const rows = await fetchAppsFlyerRows(
            `${rawDataBaseUrl}/${encodeURIComponent(app.externalAppId)}/${reportKind}_report/v5`,
            context.account.apiToken as string,
            { from: input.startDate, to: input.endDate },
          );

          return rows
            .map((row) => normalizeBatchEvent(reportKind, app, row))
            .filter((row): row is NormalizedAttributionEvent => Boolean(row));
        }));

        events.push(...reportRows.flat());
      }

      if (input.pullCohorts) {
        const rows = await fetchAppsFlyerRows(
          `${masterApiBaseUrl}/${encodeURIComponent(app.externalAppId)}/cohorts`,
          context.account.apiToken as string,
          { from: input.startDate, to: input.endDate },
        );

        cohorts.push(
          ...rows
            .map((row) => normalizeCohortRow(app, row))
            .filter((row): row is NormalizedAttributionCohort => Boolean(row)),
        );
      }
    }

    return {
      events,
      cohorts,
      links: buildLinkRows(events),
    };
  }

  async parseWebhookPayload(context: AttributionProviderContext, payload: unknown): Promise<AttributionProviderSyncResult> {
    const records = Array.isArray(payload)
      ? payload
      : Array.isArray(readObject(payload)?.events)
        ? (readObject(payload)?.events as unknown[])
        : [payload];
    const events = records
      .map((record) => readObject(record))
      .filter((record): record is Record<string, unknown> => Boolean(record))
      .map((record) => {
        const app = resolveWebhookApp(record, context.apps);
        return app ? normalizeWebhookEvent(app, record) : null;
      })
      .filter((event): event is NormalizedAttributionEvent => Boolean(event));

    return {
      events,
      cohorts: [],
      links: buildLinkRows(events),
    };
  }
}
