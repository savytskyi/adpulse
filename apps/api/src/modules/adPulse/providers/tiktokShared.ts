import type { CampaignMetadataFields, CampaignReportRow, ConversionBreakdownRow, ProviderAdAccount } from '../types';

export type TikTokCampaignMetadata = Partial<CampaignMetadataFields> & {
  name: string;
  status: string;
};
import {
  humanizeMetricToken,
  readAxiosErrorMessage,
  round,
  safeNullable,
  safeNumber,
  safeRate,
  sumNullableValues,
} from './common';

const tikTokCoreReportMetrics = ['spend', 'impressions', 'clicks', 'ctr', 'cpc', 'cpm', 'conversion', 'conversion_value'] as const;

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function normalizeTikTokStatusValue(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().toUpperCase();
  return normalized || null;
}

const knownTikTokStatusValues = new Set([
  'ACTIVE',
  'ADGROUP_STATUS_ADVERTISER_AUDIT_DENY',
  'ADGROUP_STATUS_CAMPAIGN_DELETE',
  'ADGROUP_STATUS_CAMPAIGN_DISABLE',
  'ADGROUP_STATUS_DELETE',
  'ADGROUP_STATUS_DISABLE',
  'ADGROUP_STATUS_ENABLE',
  'ADGROUP_STATUS_FROZEN',
  'ADGROUP_STATUS_NOT_START',
  'ADGROUP_STATUS_TIMEOUT',
  'ADVERTISER_AUDIT_DENY',
  'CAMPAIGN_STATUS_ADVERTISER_AUDIT_DENY',
  'CAMPAIGN_STATUS_DELETE',
  'CAMPAIGN_STATUS_DISABLE',
  'CAMPAIGN_STATUS_ENABLE',
  'CAMPAIGN_STATUS_FROZEN',
  'CAMPAIGN_STATUS_NOT_START',
  'CAMPAIGN_STATUS_TIMEOUT',
  'DELETE',
  'DELETED',
  'DISABLE',
  'DISABLED',
  'ENABLE',
  'ENABLED',
  'FROZEN',
  'INACTIVE',
  'NOT_START',
  'PAUSED',
  'PENDING',
  'REJECTED',
  'TIMEOUT',
]);

export function resolveTikTokStatus(...values: unknown[]): string {
  for (const value of values) {
    const status = normalizeTikTokStatusValue(value);
    if (status && knownTikTokStatusValues.has(status)) {
      return status;
    }
  }

  return 'UNKNOWN';
}

export function buildTikTokStatusQualityFlags(status: string) {
  return status === 'UNKNOWN' ? ['unknown_provider_status'] : [];
}

function resolveTikTokCampaignId(row: Record<string, unknown>): string {
  const dimensions = readRecord(row.dimensions);
  return String(row.campaign_id || dimensions?.campaign_id || '');
}

function resolveTikTokMetricSummary(row: Record<string, unknown>) {
  const metrics = readRecord(row.metrics);
  const spend = safeNumber(row.spend ?? metrics?.spend);
  const impressions = Math.round(safeNumber(row.impressions ?? metrics?.impressions));
  const clicks = Math.round(safeNumber(row.clicks ?? metrics?.clicks));
  const conversions = safeNullable(row.conversion ?? row.conversions ?? metrics?.conversion ?? metrics?.conversions);
  const revenue = safeNullable(row.conversion_value ?? metrics?.conversion_value);

  return {
    spend: round(spend),
    impressions,
    clicks,
    ctr: safeNumber(row.ctr ?? metrics?.ctr) || (impressions > 0 ? round((clicks / impressions) * 100) : 0),
    cpc: round(safeNumber(row.cpc ?? metrics?.cpc) || (clicks > 0 ? spend / clicks : 0)),
    cpm: round(safeNumber(row.cpm ?? metrics?.cpm) || (impressions > 0 ? (spend / impressions) * 1000 : 0)),
    conversions,
    cpa: safeRate(spend, conversions),
    revenue,
    roas: safeRate(revenue, spend),
  };
}

function buildTikTokCampaignReportRow(
  row: Record<string, unknown>,
  account: ProviderAdAccount,
  advertiserId: string,
  campaignMap: Map<string, TikTokCampaignMetadata>,
): CampaignReportRow {
  const campaignId = resolveTikTokCampaignId(row);
  const campaign = campaignMap.get(campaignId);
  const status = resolveTikTokStatus(campaign?.status, row.operation_status, row.status, row.secondary_status);

  return {
    platform: 'tiktok',
    accountId: advertiserId,
    accountName: account.accountName,
    campaignId,
    campaignName: campaign?.name || `TikTok campaign ${campaignId}`,
    status,
    ...pickTikTokCampaignMetadata(campaign),
    ...resolveTikTokMetricSummary(row),
    instagramFollows: null,
    costPerInstagramFollow: null,
    deltas: {},
    dataQualityFlags: buildTikTokStatusQualityFlags(status),
  } satisfies CampaignReportRow;
}

function pickTikTokCampaignMetadata(campaign: TikTokCampaignMetadata | undefined): Partial<CampaignMetadataFields> {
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

type TikTokConversionMetricConfig = {
  conversionKey: string;
  conversionLabel: string;
  countField: string;
  valueField?: string;
  valuePerField?: string;
  sourceLabel?: string | null;
};

const tikTokConversionMetricConfigs: TikTokConversionMetricConfig[] = [
  {
    conversionKey: 'app_install',
    conversionLabel: 'App Install',
    countField: 'app_install',
    sourceLabel: 'App',
  },
  {
    conversionKey: 'total_add_payment_info',
    conversionLabel: 'Add Payment Info',
    countField: 'total_add_payment_info',
  },
  {
    conversionKey: 'total_add_to_wishlist',
    conversionLabel: 'Add To Wishlist',
    countField: 'total_add_to_wishlist',
    valueField: 'total_add_to_wishlist_value',
  },
  {
    conversionKey: 'total_app_event_add_to_cart',
    conversionLabel: 'Add To Cart',
    countField: 'total_app_event_add_to_cart',
    valueField: 'total_app_event_add_to_cart_value',
    sourceLabel: 'App',
  },
  {
    conversionKey: 'button_click',
    conversionLabel: 'Button Click',
    countField: 'button_click',
    valuePerField: 'value_per_button_click',
  },
  {
    conversionKey: 'total_checkout',
    conversionLabel: 'Checkout',
    countField: 'total_checkout',
    valueField: 'total_checkout_value',
  },
  {
    conversionKey: 'complete_payment',
    conversionLabel: 'Complete Payment',
    countField: 'complete_payment',
    valuePerField: 'value_per_complete_payment',
    sourceLabel: 'TikTok Shop',
  },
  {
    conversionKey: 'total_complete_tutorial',
    conversionLabel: 'Complete Tutorial',
    countField: 'total_complete_tutorial',
    valueField: 'total_complete_tutorial_value',
  },
  {
    conversionKey: 'custom_app_events',
    conversionLabel: 'Custom Event',
    countField: 'custom_app_events',
    valueField: 'custom_app_events_value',
    sourceLabel: 'App',
  },
  {
    conversionKey: 'custom_page_events',
    conversionLabel: 'Custom Event',
    countField: 'custom_page_events',
    valueField: 'custom_page_events_value',
    sourceLabel: 'Website',
  },
  {
    conversionKey: 'download_start',
    conversionLabel: 'Download Start',
    countField: 'download_start',
    valuePerField: 'value_per_download_start',
  },
  {
    conversionKey: 'initiate_checkout',
    conversionLabel: 'Initiate Checkout',
    countField: 'initiate_checkout',
    valuePerField: 'value_per_initiate_checkout',
  },
  {
    conversionKey: 'on_web_subscribe',
    conversionLabel: 'Subscribe',
    countField: 'on_web_subscribe',
    valuePerField: 'value_per_on_web_subscribe',
    sourceLabel: 'Website',
  },
  {
    conversionKey: 'total_purchase',
    conversionLabel: 'Purchase',
    countField: 'total_purchase',
    valueField: 'total_purchase_value',
  },
  {
    conversionKey: 'total_registration',
    conversionLabel: 'Registration',
    countField: 'total_registration',
  },
  {
    conversionKey: 'total_sales_lead',
    conversionLabel: 'Lead',
    countField: 'total_sales_lead',
    valueField: 'total_sales_lead_value',
  },
  {
    conversionKey: 'total_search',
    conversionLabel: 'Search',
    countField: 'total_search',
  },
  {
    conversionKey: 'total_subscribe',
    conversionLabel: 'Subscribe',
    countField: 'total_subscribe',
    valueField: 'total_subscribe_value',
  },
  {
    conversionKey: 'total_view_content',
    conversionLabel: 'View Content',
    countField: 'total_view_content',
    valueField: 'total_view_content_value',
  },
  {
    conversionKey: 'web_event_add_to_cart',
    conversionLabel: 'Add To Cart',
    countField: 'web_event_add_to_cart',
    valuePerField: 'value_per_web_event_add_to_cart',
    sourceLabel: 'Website',
  },
  {
    conversionKey: 'offline_add_payment_info_events',
    conversionLabel: 'Add Payment Info',
    countField: 'offline_add_payment_info_events',
    valueField: 'offline_add_payment_info_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_add_to_cart_events',
    conversionLabel: 'Add To Cart',
    countField: 'offline_add_to_cart_events',
    valueField: 'offline_add_to_cart_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_add_to_wishlist_events',
    conversionLabel: 'Add To Wishlist',
    countField: 'offline_add_to_wishlist_events',
    valueField: 'offline_add_to_wishlist_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_click_button_events',
    conversionLabel: 'Button Click',
    countField: 'offline_click_button_events',
    valueField: 'offline_click_button_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_complete_registration_events',
    conversionLabel: 'Registration',
    countField: 'offline_complete_registration_events',
    valueField: 'offline_complete_registration_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_contact_events',
    conversionLabel: 'Contact',
    countField: 'offline_contact_events',
    valueField: 'offline_contact_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_download_events',
    conversionLabel: 'Download Start',
    countField: 'offline_download_events',
    valueField: 'offline_download_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_form_events',
    conversionLabel: 'Submit Form',
    countField: 'offline_form_events',
    valueField: 'offline_form_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_initiate_checkout_events',
    conversionLabel: 'Initiate Checkout',
    countField: 'offline_initiate_checkout_events',
    valueField: 'offline_initiate_checkout_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_place_order_events',
    conversionLabel: 'Purchase',
    countField: 'offline_place_order_events',
    valueField: 'offline_place_order_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_search_events',
    conversionLabel: 'Search',
    countField: 'offline_search_events',
    valueField: 'offline_search_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_shopping_events',
    conversionLabel: 'Complete Payment',
    countField: 'offline_shopping_events',
    valueField: 'offline_shopping_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_subscribe_events',
    conversionLabel: 'Subscribe',
    countField: 'offline_subscribe_events',
    valueField: 'offline_subscribe_events_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_total_crm_events',
    conversionLabel: 'CRM Event',
    countField: 'offline_total_crm_events',
    valueField: 'offline_crm_event_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_total_custom_events',
    conversionLabel: 'Custom Event',
    countField: 'offline_total_custom_events',
    valueField: 'offline_total_custom_event_value',
    sourceLabel: 'Offline',
  },
  {
    conversionKey: 'offline_view_content_events',
    conversionLabel: 'View Content',
    countField: 'offline_view_content_events',
    valueField: 'offline_view_content_events_value',
    sourceLabel: 'Offline',
  },
];

const tikTokConversionBreakdownMetrics = Array.from(new Set(tikTokConversionMetricConfigs.flatMap((config) => [
  config.countField,
  ...(config.valueField ? [config.valueField] : []),
  ...(config.valuePerField ? [config.valuePerField] : []),
])));

function readTikTokMetricValue(row: Record<string, unknown>, field: string): number | null {
  const metrics = readRecord(row.metrics);
  return safeNullable(row[field] ?? metrics?.[field]);
}

function readTikTokUnsupportedMetrics(error: unknown, requestedMetrics: string[]): string[] {
  const message = readAxiosErrorMessage(error).toLowerCase();
  if (!message || (!message.includes('metric') && !message.includes('field'))) {
    return [];
  }

  return requestedMetrics.filter((metric) => message.includes(metric.toLowerCase()));
}

function buildTikTokConversionBreakdownRows(
  account: ProviderAdAccount,
  advertiserId: string,
  row: Record<string, unknown>,
  campaignMap: Map<string, TikTokCampaignMetadata>,
): ConversionBreakdownRow[] {
  const campaignId = resolveTikTokCampaignId(row);
  const campaign = campaignMap.get(campaignId);

  return tikTokConversionMetricConfigs.flatMap((config) => {
    const count = readTikTokMetricValue(row, config.countField);
    if (count === null || count <= 0) {
      return [];
    }

    const directValue = config.valueField ? readTikTokMetricValue(row, config.valueField) : null;
    const derivedValuePerCount = config.valuePerField ? readTikTokMetricValue(row, config.valuePerField) : null;
    const value = directValue !== null
      ? directValue
      : derivedValuePerCount !== null
        ? round(derivedValuePerCount * count)
        : null;

    const status = resolveTikTokStatus(campaign?.status, row.operation_status, row.status, row.secondary_status);

    return [{
      platform: 'tiktok',
      accountId: advertiserId,
      accountName: account.accountName,
      campaignId,
      campaignName: campaign?.name || `TikTok campaign ${campaignId}`,
      status,
      conversionKey: config.conversionKey,
      conversionLabel: config.conversionLabel,
      sourceLabel: config.sourceLabel || null,
      count,
      value,
      availability: 'full',
      metadata: {
        sourceType: 'tiktok_platform_reported',
        countMetricField: config.countField,
        valueMetricField: config.valueField || null,
        valuePerMetricField: config.valuePerField || null,
      },
      dataQualityFlags: buildTikTokStatusQualityFlags(status),
    } satisfies ConversionBreakdownRow];
  });
}

function resolveTikTokOptimizationEventLabel(optimizationEvent: string | null, customConversionId: string | null) {
  if (customConversionId) {
    return `Custom Conversion ${customConversionId}`;
  }

  const normalized = String(optimizationEvent || '').trim();
  return normalized ? humanizeMetricToken(normalized) : 'Optimized Conversion';
}

function aggregateTikTokConversionBreakdownRows(rows: ConversionBreakdownRow[]) {
  const rowMap = new Map<string, ConversionBreakdownRow>();

  rows.forEach((row) => {
    const key = [
      row.platform,
      row.accountId,
      row.campaignId,
      row.entityLevel || '',
      row.entityId || '',
      row.conversionKey,
      row.sourceLabel || '',
    ].join(':');
    const existing = rowMap.get(key);
    if (!existing) {
      rowMap.set(key, { ...row });
      return;
    }

    rowMap.set(key, {
      ...existing,
      count: round(existing.count + row.count),
      value: sumNullableValues([existing.value ?? null, row.value ?? null]),
    });
  });

  return Array.from(rowMap.values()).sort((left, right) => {
    return right.count - left.count
      || left.conversionLabel.localeCompare(right.conversionLabel)
      || (left.sourceLabel || '').localeCompare(right.sourceLabel || '');
  });
}

export {
  aggregateTikTokConversionBreakdownRows,
  buildTikTokCampaignReportRow,
  buildTikTokConversionBreakdownRows,
  pickTikTokCampaignMetadata,
  readRecord,
  readTikTokMetricValue,
  readTikTokUnsupportedMetrics,
  resolveTikTokCampaignId,
  resolveTikTokMetricSummary,
  resolveTikTokOptimizationEventLabel,
  tikTokConversionBreakdownMetrics,
  tikTokCoreReportMetrics,
};
