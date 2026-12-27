import { logger } from '../../../lib/logger';
import type { CampaignMetadataFields, CampaignReportRow, ConversionBreakdownRow, PerformanceMetricRow, ProviderAdAccount } from '../types';
import {
  humanizeMetricToken,
  normalizePlatformAccountId,
  readAxiosErrorMessage,
  round,
  safeNullable,
  safeNumber,
  safeRate,
} from './common';

const metaExplicitConversionActionTypes = new Set([
  'add_payment_info',
  'add_to_cart',
  'complete_registration',
  'contact',
  'customize_product',
  'find_location',
  'initiate_checkout',
  'lead',
  'omni_add_to_cart',
  'omni_complete_registration',
  'omni_initiated_checkout',
  'omni_lead',
  'omni_purchase',
  'purchase',
  'schedule',
  'search',
  'start_trial',
  'submit_application',
  'subscribe',
  'view_content',
]);

const metaInstagramFollowMetricKey = 'instagram_follows';
const metaInstagramFollowRequestedField = 'instagram_follows';
const metaInstagramProfileVisitRequestedField = 'instagram_profile_visits';
const metaUniqueActionsRequestedField = 'unique_actions';
const metaOptionalInsightsRequestedFields = [
  metaInstagramProfileVisitRequestedField,
  metaUniqueActionsRequestedField,
];
// Meta has returned follow metrics both as explicit fields and as action-style rows.
// Keep the matcher centralized so we can expand it safely when new account-specific keys appear.
const metaInstagramFollowExplicitFieldCandidates = [
  metaInstagramFollowRequestedField,
  'instagram_profile_follows',
  'instagram_profile_follow',
  'follows',
  'follow',
];
const metaInstagramFollowActionExactTypes = new Set([
  'instagram_profile_follow',
  'instagram_profile_follows',
  'instagram_follow',
  'instagram_follows',
  'ig_profile_follow',
  'ig_profile_follows',
  'profile_follow',
  'profile_follows',
  'follow',
  'follows',
]);
const metaInstagramFollowActionPatterns = [
  /(^|[._-])instagram([._-]profile)?[._-]follow(s)?$/,
  /(^|[._-])ig([._-]profile)?[._-]follow(s)?$/,
  /(^|[._-])profile[._-]follow(s)?$/,
];
const metaInstagramProfileVisitExplicitFieldCandidates = [
  metaInstagramProfileVisitRequestedField,
  'instagram_profile_visit',
];
const loggedUnknownMetaInstagramFollowActionTypes = new Set<string>();

type MetaActionMetricItem = {
  action_type?: string;
  value?: string | number;
};

function appendCommaSeparatedFields(base: string, ...extraFields: string[]) {
  return Array.from(new Set([
    ...base.split(',').map((field) => field.trim()).filter(Boolean),
    ...extraFields.map((field) => field.trim()).filter(Boolean),
  ])).join(',');
}

function isMetaUnsupportedInsightsFieldMessage(normalizedMessage: string) {
  return (
    normalizedMessage.includes('nonexisting field')
    || normalizedMessage.includes('unknown field')
    || normalizedMessage.includes('not a valid field')
    || normalizedMessage.includes('not valid for fields param')
    || normalizedMessage.includes('invalid for fields param')
    || normalizedMessage.includes('does not exist')
  );
}

function readMetaUnsupportedInsightsField(error: unknown, candidateFields: string[]): { field: string; confidence: 'matched' | 'guessed' } | null {
  const normalizedMessage = readAxiosErrorMessage(error).toLowerCase();
  if (!isMetaUnsupportedInsightsFieldMessage(normalizedMessage)) {
    return null;
  }

  const matchedField = candidateFields.find((field) => normalizedMessage.includes(field.toLowerCase()));
  if (matchedField) {
    return { field: matchedField, confidence: 'matched' };
  }

  const [fallbackField] = candidateFields;
  return fallbackField ? { field: fallbackField, confidence: 'guessed' } : null;
}

function isKnownMetaInstagramFollowActionType(actionType: string) {
  if (metaInstagramFollowActionExactTypes.has(actionType)) {
    return true;
  }

  return metaInstagramFollowActionPatterns.some((pattern) => pattern.test(actionType));
}

function isUnknownMetaInstagramFollowLikeActionType(actionType: string) {
  return /follow(er|ing|s)?/i.test(actionType)
    && /(instagram|(^|[._-])ig([._-]|$)|profile)/i.test(actionType)
    && !isKnownMetaInstagramFollowActionType(actionType);
}

function logUnknownMetaInstagramFollowActionType(actionType: string) {
  if (loggedUnknownMetaInstagramFollowActionTypes.has(actionType)) {
    return;
  }

  loggedUnknownMetaInstagramFollowActionTypes.add(actionType);
  logger.debug('meta_instagram_follow_action_unmapped', { actionType });
}

function resolveMetaInstagramFollowActionMetric(items: unknown): {
  count: number | null;
  rawActionType: string | null;
  matchedActionTypes: string[];
  metricSource: 'actions' | 'unique_actions' | null;
} {
  if (!Array.isArray(items)) {
    return {
      count: null,
      rawActionType: null,
      matchedActionTypes: [],
      metricSource: null,
    };
  }

  const matchedItems: Array<{ actionType: string; value: number }> = [];

  items.forEach((item) => {
    const typedItem = item as MetaActionMetricItem;
    const actionType = String(typedItem.action_type || '').trim();
    if (!actionType) {
      return;
    }

    if (isUnknownMetaInstagramFollowLikeActionType(actionType)) {
      logUnknownMetaInstagramFollowActionType(actionType);
      return;
    }

    if (!isKnownMetaInstagramFollowActionType(actionType)) {
      return;
    }

    matchedItems.push({
      actionType,
      value: round(safeNumber(typedItem.value)),
    });
  });

  if (matchedItems.length === 0) {
    return {
      count: null,
      rawActionType: null,
      matchedActionTypes: [],
      metricSource: null,
    };
  }

  const positiveMatches = matchedItems.filter((item) => item.value > 0);
  const matchedActionTypes = Array.from(new Set(matchedItems.map((item) => item.actionType)));

  if (matchedActionTypes.length > 1) {
    logger.debug('meta_instagram_follow_action_ambiguous', { matchedActionTypes });
  }

  return {
    count: positiveMatches.length > 0 ? Math.max(...positiveMatches.map((item) => item.value)) : 0,
    rawActionType: matchedActionTypes[0] || null,
    matchedActionTypes,
    metricSource: null,
  };
}

function resolveMetaInstagramFollowMetric(row: Record<string, unknown>): {
  count: number | null;
  metadata: Record<string, unknown>;
} | null {
  for (const field of metaInstagramFollowExplicitFieldCandidates) {
    if (!Object.prototype.hasOwnProperty.call(row, field)) {
      continue;
    }

    const explicitValue = safeNullable(row[field]);
    if (explicitValue === null) {
      continue;
    }

    return {
      count: round(explicitValue),
      metadata: {
        excludeFromAggregateTotal: true,
        conversionQualityTier: 'audience_join',
        metricSource: 'explicit_field',
        outcomeCategory: 'engagement_outcome',
        outcomeLabel: 'Instagram follows',
        rawMetricField: field,
        sourceType: 'meta_platform_reported',
      },
    };
  }

  const actionSources: Array<{ key: 'actions' | 'unique_actions'; items: unknown }> = [
    { key: 'actions', items: row.actions },
    { key: 'unique_actions', items: row.unique_actions },
  ];

  for (const source of actionSources) {
    const resolved = resolveMetaInstagramFollowActionMetric(source.items);
    if (resolved.count === null) {
      continue;
    }

    return {
      count: resolved.count,
      metadata: {
        excludeFromAggregateTotal: true,
        conversionQualityTier: 'audience_join',
        matchedActionTypes: resolved.matchedActionTypes,
        metricSource: source.key,
        outcomeCategory: 'engagement_outcome',
        outcomeLabel: 'Instagram follows',
        rawActionType: resolved.rawActionType,
        sourceType: 'meta_platform_reported',
      },
    };
  }

  return null;
}

function isMetaConversionActionType(actionType: string): boolean {
  if (metaExplicitConversionActionTypes.has(actionType)) {
    return true;
  }

  return actionType.startsWith('offsite_conversion.')
    || actionType.startsWith('onsite_conversion.')
    || actionType.startsWith('app_custom_event.')
    || actionType.startsWith('omni_');
}

function normalizeMetaConversionLabel(actionType: string): string {
  const stripped = actionType
    .replace(/^offsite_conversion\./, '')
    .replace(/^onsite_conversion\./, '')
    .replace(/^app_custom_event\./, '')
    .replace(/^omni_/, '');

  if (!stripped || /^\d+$/.test(stripped)) {
    return actionType;
  }

  return humanizeMetricToken(stripped);
}

function parseMetaCustomConversionId(actionType: string): string | null {
  const match = actionType.match(/^offsite_conversion\.custom\.(\d+)$/);
  return match?.[1] || null;
}

function resolveMetaActionLabelAndSource(
  actionType: string,
  customConversionMap: Map<string, { name: string; customEventType: string | null }>,
) {
  const customConversionId = parseMetaCustomConversionId(actionType);
  if (customConversionId) {
    const customConversion = customConversionMap.get(customConversionId);
    const sourceLabel = customConversion?.customEventType
      ? humanizeMetricToken(customConversion.customEventType)
      : 'Meta Custom Conversion';

    return {
      conversionLabel: customConversion?.name || `Custom Conversion ${customConversionId}`,
      sourceLabel,
      metadata: {
        customConversionId,
        customEventType: customConversion?.customEventType || null,
        rawActionType: actionType,
      } as Record<string, unknown>,
    };
  }

  const prefixMappings: Array<{ prefix: string; sourceLabel: string | null }> = [
    { prefix: 'offsite_conversion.fb_pixel_', sourceLabel: 'Meta Pixel' },
    { prefix: 'app_custom_event.fb_mobile_', sourceLabel: 'App Event' },
    { prefix: 'onsite_web_', sourceLabel: 'Onsite Web' },
    { prefix: 'omni_', sourceLabel: 'Omni' },
  ];

  for (const mapping of prefixMappings) {
    if (actionType.startsWith(mapping.prefix)) {
      return {
        conversionLabel: humanizeMetricToken(actionType.slice(mapping.prefix.length)),
        sourceLabel: mapping.sourceLabel,
        metadata: {
          rawActionType: actionType,
        } as Record<string, unknown>,
      };
    }
  }

  return {
    conversionLabel: normalizeMetaConversionLabel(actionType),
    sourceLabel: null,
    metadata: {
      rawActionType: actionType,
    } as Record<string, unknown>,
  };
}

function collectMetaMetricByAction(items: unknown, keyFilter: (key: string) => boolean): Map<string, number> {
  if (!Array.isArray(items)) {
    return new Map();
  }

  return items.reduce((accumulator, item) => {
    const typedItem = item as { action_type?: string; value?: string };
    if (!typedItem.action_type || !keyFilter(typedItem.action_type)) {
      return accumulator;
    }

    const value = safeNumber(typedItem.value);
    if (value <= 0) {
      return accumulator;
    }

    accumulator.set(typedItem.action_type, round((accumulator.get(typedItem.action_type) || 0) + value));
    return accumulator;
  }, new Map<string, number>());
}

function sumMetaConversionMetric(items: unknown): number | null {
  const values = Array.from(collectMetaMetricByAction(items, isMetaConversionActionType).values());
  if (values.length === 0) {
    return null;
  }

  return round(values.reduce((sum, value) => sum + value, 0));
}

function buildStatusQualityFlags(status: string) {
  return status === 'UNKNOWN' ? ['unknown_provider_status'] : [];
}

function buildMetaConversionBreakdownRows(
  base: Pick<ConversionBreakdownRow, 'platform' | 'accountId' | 'accountName' | 'campaignId' | 'campaignName' | 'status'>,
  actions: unknown,
  actionValues: unknown,
  customConversionMap: Map<string, { name: string; customEventType: string | null }> = new Map(),
): ConversionBreakdownRow[] {
  const countsByAction = collectMetaMetricByAction(actions, isMetaConversionActionType);
  const valuesByAction = collectMetaMetricByAction(actionValues, isMetaConversionActionType);

  return Array.from(countsByAction.entries())
    .map(([actionType, count]) => {
      const labelInfo = resolveMetaActionLabelAndSource(actionType, customConversionMap);

      return {
        ...base,
        conversionKey: actionType,
        conversionLabel: labelInfo.conversionLabel,
        sourceLabel: labelInfo.sourceLabel && labelInfo.sourceLabel !== labelInfo.conversionLabel ? labelInfo.sourceLabel : null,
        count,
        value: valuesByAction.get(actionType) ?? null,
        availability: 'partial' as const,
        metadata: labelInfo.metadata,
        dataQualityFlags: buildStatusQualityFlags(base.status),
      } satisfies ConversionBreakdownRow;
    })
    .sort((left, right) => right.count - left.count || left.conversionLabel.localeCompare(right.conversionLabel));
}

function buildMetaInstagramFollowBreakdownRow(
  account: ProviderAdAccount,
  row: Record<string, unknown>,
  status = 'UNKNOWN',
): ConversionBreakdownRow | null {
  const resolvedMetric = resolveMetaInstagramFollowMetric(row);
  if (!resolvedMetric || resolvedMetric.count === null || resolvedMetric.count <= 0) {
    return null;
  }

  const hasAd = Boolean(String(row.ad_id || '').trim());
  const hasAdSet = Boolean(String(row.adset_id || '').trim());
  const entityLevel = hasAd ? 'ad' : hasAdSet ? 'adset' : 'campaign';

  return {
    platform: 'meta',
    accountId: normalizePlatformAccountId('meta', String(row.account_id || account.accountId)),
    accountName: String(row.account_name || account.accountName),
    campaignId: String(row.campaign_id || ''),
    campaignName: String(row.campaign_name || 'Untitled campaign'),
    entityLevel,
    entityId: entityLevel === 'campaign'
      ? String(row.campaign_id || '')
      : entityLevel === 'adset'
        ? String(row.adset_id || '')
        : String(row.ad_id || ''),
    entityName: entityLevel === 'campaign'
      ? String(row.campaign_name || 'Untitled campaign')
      : entityLevel === 'adset'
        ? String(row.adset_name || 'Untitled ad set')
        : String(row.ad_name || 'Untitled ad'),
    adSetId: hasAdSet ? String(row.adset_id || '') : null,
    adSetName: hasAdSet ? String(row.adset_name || 'Untitled ad set') : null,
    status,
    conversionKey: metaInstagramFollowMetricKey,
    conversionLabel: 'Instagram Follows',
    sourceLabel: 'Meta platform metric',
    count: resolvedMetric.count,
    value: null,
    availability: 'partial',
    metadata: resolvedMetric.metadata,
    dataQualityFlags: buildStatusQualityFlags(status),
  } satisfies ConversionBreakdownRow;
}

function sumMetaInstagramFollowBreakdownCounts(rows: ConversionBreakdownRow[]) {
  return round(rows.reduce((sum, row) => sum + row.count, 0));
}

function hasCompleteMetaInstagramFollowAdsetBreakdownCoverage(
  campaignRows: ConversionBreakdownRow[],
  adsetRows: ConversionBreakdownRow[],
) {
  if (adsetRows.length === 0) {
    return false;
  }

  if (campaignRows.length === 0) {
    return true;
  }

  return sumMetaInstagramFollowBreakdownCounts(adsetRows) === sumMetaInstagramFollowBreakdownCounts(campaignRows);
}

function hasCompleteMetaInstagramFollowAdBreakdownCoverage(
  campaignRows: ConversionBreakdownRow[],
  adsetRows: ConversionBreakdownRow[],
  adRows: ConversionBreakdownRow[],
) {
  if (adRows.length === 0) {
    return false;
  }

  if (adsetRows.length > 0) {
    const adCountByAdSet = adRows.reduce((accumulator, row) => {
      if (!row.adSetId) {
        return accumulator;
      }

      accumulator.set(row.adSetId, round((accumulator.get(row.adSetId) || 0) + row.count));
      return accumulator;
    }, new Map<string, number>());

    return adRows.every((row) => Boolean(row.adSetId))
      && adsetRows.every((row) => round(adCountByAdSet.get(row.entityId || '') || 0) === row.count);
  }

  if (campaignRows.length === 0) {
    return true;
  }

  return sumMetaInstagramFollowBreakdownCounts(adRows) === sumMetaInstagramFollowBreakdownCounts(campaignRows);
}

function selectPreferredMetaInstagramFollowBreakdownRows(rows: ConversionBreakdownRow[]) {
  const rowsByCampaign = new Map<string, ConversionBreakdownRow[]>();

  rows.forEach((row) => {
    const key = `${row.platform}:${row.accountId}:${row.campaignId}`;
    const group = rowsByCampaign.get(key) || [];
    group.push(row);
    rowsByCampaign.set(key, group);
  });

  return Array.from(rowsByCampaign.values()).flatMap((group) => {
    const campaignRows = group.filter((row) => row.entityLevel === 'campaign');
    const adsetRows = group.filter((row) => row.entityLevel === 'adset' && row.entityId);
    const adRows = group.filter((row) => row.entityLevel === 'ad' && row.entityId);

    if (hasCompleteMetaInstagramFollowAdBreakdownCoverage(campaignRows, adsetRows, adRows)) {
      return adRows;
    }

    if (hasCompleteMetaInstagramFollowAdsetBreakdownCoverage(campaignRows, adsetRows)) {
      return adsetRows;
    }

    if (campaignRows.length > 0) {
      return campaignRows;
    }

    if (adsetRows.length > 0) {
      return adsetRows;
    }

    return adRows;
  });
}

function extractMetaInstagramFollowCount(row: Record<string, unknown>) {
  return resolveMetaInstagramFollowMetric(row)?.count ?? null;
}

function extractMetaInstagramProfileVisitCount(row: Record<string, unknown>) {
  for (const field of metaInstagramProfileVisitExplicitFieldCandidates) {
    if (!Object.prototype.hasOwnProperty.call(row, field)) {
      continue;
    }

    const explicitValue = safeNullable(row[field]);
    if (explicitValue === null) {
      continue;
    }

    return round(explicitValue);
  }

  return null;
}

function collectMetaInsightsResponseFields(rows: Array<Record<string, unknown>>) {
  const fields = new Set<string>();
  const actionTypes = new Set<string>();

  rows.forEach((row) => {
    Object.keys(row).forEach((key) => fields.add(key));

    ['actions', 'action_values', 'unique_actions'].forEach((key) => {
      const items = row[key];
      if (!Array.isArray(items)) {
        return;
      }

      items.forEach((item) => {
        const actionType = String((item as MetaActionMetricItem)?.action_type || '').trim();
        if (actionType) {
          actionTypes.add(actionType);
        }
      });
    });
  });

  return {
    fields: Array.from(fields).sort(),
    actionTypes: Array.from(actionTypes).sort(),
  };
}

function logMetaInsightsResponseFields(input: {
  accountId: string;
  params: Record<string, unknown>;
  rows: Array<Record<string, unknown>>;
  requestedOptionalFields: string[];
}) {
  const requestedFields = typeof input.params.fields === 'string'
    ? input.params.fields.split(',').map((field) => field.trim()).filter(Boolean)
    : [];
  const responseSummary = collectMetaInsightsResponseFields(input.rows);
  const returnedFieldSet = new Set(responseSummary.fields);
  const missingRequestedFields = requestedFields.filter((field) => !returnedFieldSet.has(field));

  logger.info('meta_insights_response_fields', {
    accountId: input.accountId,
    insightsLevel: typeof input.params.level === 'string' ? input.params.level : null,
    breakdowns: typeof input.params.breakdowns === 'string' ? input.params.breakdowns : null,
    timeIncrement: input.params.time_increment ?? null,
    rowCount: input.rows.length,
    requestedFields,
    returnedFields: responseSummary.fields,
    returnedRequestedFields: requestedFields.filter((field) => returnedFieldSet.has(field)),
    missingRequestedFields,
    requestedOptionalFields: input.requestedOptionalFields,
    returnedOptionalFields: input.requestedOptionalFields.filter((field) => returnedFieldSet.has(field)),
    missingOptionalFields: input.requestedOptionalFields.filter((field) => !returnedFieldSet.has(field)),
    returnedActionTypes: responseSummary.actionTypes,
  });
}

function buildMetaCampaignReportRow(
  account: ProviderAdAccount,
  row: Record<string, unknown>,
  status = 'UNKNOWN',
  metadata: Partial<CampaignMetadataFields> = {},
): CampaignReportRow {
  const spend = safeNumber(row.spend);
  const clicks = safeNumber(row.clicks);
  const impressions = Math.round(safeNumber(row.impressions));
  const conversions = sumMetaConversionMetric(row.actions);
  const revenue = sumMetaConversionMetric(row.action_values);
  const instagramFollows = extractMetaInstagramFollowCount(row);
  const instagramProfileVisits = extractMetaInstagramProfileVisitCount(row);

  return {
    platform: 'meta',
    accountId: normalizePlatformAccountId('meta', String(row.account_id || account.accountId)),
    accountName: String(row.account_name || account.accountName),
    campaignId: String(row.campaign_id || ''),
    campaignName: String(row.campaign_name || 'Untitled campaign'),
    status,
    ...metadata,
    spend: round(spend),
    impressions,
    clicks,
    ctr: round(safeNumber(row.ctr)),
    cpc: round(safeNumber(row.cpc)),
    cpm: round(safeNumber(row.cpm)),
    conversions,
    cpa: safeRate(spend, conversions),
    instagramFollows,
    costPerInstagramFollow: safeRate(spend, instagramFollows),
    instagramProfileVisits,
    costPerInstagramProfileVisit: safeRate(spend, instagramProfileVisits),
    revenue,
    roas: safeRate(revenue, spend),
    deltas: {},
    dataQualityFlags: buildStatusQualityFlags(status),
  } satisfies CampaignReportRow;
}

function buildMetaPerformanceMetricRow(
  account: ProviderAdAccount,
  row: Record<string, unknown>,
  entity: {
    entityLevel: PerformanceMetricRow['entityLevel'];
    entityId: string;
    entityName: string;
    entityType?: string | null;
    adSetId?: string | null;
    adSetName?: string | null;
  },
  status = 'UNKNOWN',
  metadata: Partial<CampaignMetadataFields> = {},
): PerformanceMetricRow {
  const spend = safeNumber(row.spend);
  const clicks = safeNumber(row.clicks);
  const impressions = Math.round(safeNumber(row.impressions));
  const conversions = sumMetaConversionMetric(row.actions);
  const revenue = sumMetaConversionMetric(row.action_values);
  const instagramFollows = extractMetaInstagramFollowCount(row);
  const instagramProfileVisits = extractMetaInstagramProfileVisitCount(row);

  return {
    platform: 'meta',
    accountId: normalizePlatformAccountId('meta', String(row.account_id || account.accountId)),
    accountName: String(row.account_name || account.accountName),
    entityLevel: entity.entityLevel,
    entityId: entity.entityId,
    entityName: entity.entityName,
    entityType: entity.entityType || null,
    adSetId: entity.adSetId || null,
    adSetName: entity.adSetName || null,
    campaignId: String(row.campaign_id || ''),
    campaignName: String(row.campaign_name || 'Untitled campaign'),
    status,
    ...metadata,
    spend: round(spend),
    impressions,
    clicks,
    ctr: round(safeNumber(row.ctr)),
    cpc: round(safeNumber(row.cpc)),
    cpm: round(safeNumber(row.cpm)),
    conversions,
    cpa: safeRate(spend, conversions),
    instagramFollows,
    costPerInstagramFollow: safeRate(spend, instagramFollows),
    instagramProfileVisits,
    costPerInstagramProfileVisit: safeRate(spend, instagramProfileVisits),
    revenue,
    roas: safeRate(revenue, spend),
    dataQualityFlags: buildStatusQualityFlags(status),
  } satisfies PerformanceMetricRow;
}

function sumMetaPerformanceInstagramFollows(rows: PerformanceMetricRow[]) {
  return round(rows.reduce((sum, row) => sum + (row.instagramFollows || 0), 0));
}

function sumMetaPerformanceInstagramProfileVisits(rows: PerformanceMetricRow[]) {
  return round(rows.reduce((sum, row) => sum + (row.instagramProfileVisits || 0), 0));
}

function clearMetaInstagramFollowMetrics(rows: PerformanceMetricRow[]) {
  return rows.map((row) => ({
    ...row,
    instagramFollows: null,
    costPerInstagramFollow: null,
  }));
}

function hasCompleteMetaPerformanceAdsetInstagramFollowCoverage(
  campaignRows: PerformanceMetricRow[],
  adsetRows: PerformanceMetricRow[],
) {
  if (adsetRows.length === 0) {
    return false;
  }

  if (campaignRows.length === 0) {
    return true;
  }

  return sumMetaPerformanceInstagramFollows(adsetRows) === sumMetaPerformanceInstagramFollows(campaignRows);
}

function hasCompleteMetaPerformanceAdInstagramFollowCoverage(
  campaignRows: PerformanceMetricRow[],
  adsetRows: PerformanceMetricRow[],
  adRows: PerformanceMetricRow[],
) {
  if (adRows.length === 0) {
    return false;
  }

  if (adsetRows.length > 0) {
    const adCountByAdSet = adRows.reduce((accumulator, row) => {
      if (!row.adSetId) {
        return accumulator;
      }

      accumulator.set(row.adSetId, round((accumulator.get(row.adSetId) || 0) + (row.instagramFollows || 0)));
      return accumulator;
    }, new Map<string, number>());

    return adRows.every((row) => Boolean(row.adSetId))
      && adsetRows.every((row) => round(adCountByAdSet.get(row.entityId) || 0) === (row.instagramFollows || 0));
  }

  if (campaignRows.length === 0) {
    return true;
  }

  return sumMetaPerformanceInstagramFollows(adRows) === sumMetaPerformanceInstagramFollows(campaignRows);
}

function selectPreferredMetaPerformanceRowsByInstagramFollow(group: PerformanceMetricRow[]) {
  const campaignRows = group.filter((row) => row.entityLevel === 'campaign' && row.instagramFollows !== null);
  const adsetRows = group.filter((row) => row.entityType === 'meta_ad_set');
  const adRows = group.filter((row) => row.entityType === 'meta_ad');
  const knownAdsetRows = adsetRows.filter((row) => row.instagramFollows !== null);
  const knownAdRows = adRows.filter((row) => row.instagramFollows !== null);

  if (
    adRows.length > 0
    && (
      hasCompleteMetaPerformanceAdInstagramFollowCoverage(campaignRows, knownAdsetRows, knownAdRows)
      || (knownAdsetRows.length === 0 && campaignRows.length === 0)
    )
  ) {
    return adRows;
  }

  if (adsetRows.length > 0) {
    return hasCompleteMetaPerformanceAdsetInstagramFollowCoverage(campaignRows, knownAdsetRows)
      || (campaignRows.length === 0 && knownAdsetRows.length > 0)
      ? adsetRows
      : clearMetaInstagramFollowMetrics(adsetRows);
  }

  if (adRows.length > 0) {
    return campaignRows.length === 0 ? adRows : clearMetaInstagramFollowMetrics(adRows);
  }

  return group.filter((row) => row.entityLevel === 'campaign');
}

function selectPreferredMetaPerformanceRows(rows: PerformanceMetricRow[]) {
  const rowsByCampaign = new Map<string, PerformanceMetricRow[]>();

  rows.forEach((row) => {
    const key = `${row.platform}:${row.accountId}:${row.campaignId}`;
    const group = rowsByCampaign.get(key) || [];
    group.push(row);
    rowsByCampaign.set(key, group);
  });

  return Array.from(rowsByCampaign.values()).flatMap((group) => {
    const selectedRows = selectPreferredMetaPerformanceRowsByInstagramFollow(group);
    const campaignRows = group.filter((row) => row.entityLevel === 'campaign');
    const campaignRowsWithProfileVisits = campaignRows.filter((row) => row.instagramProfileVisits !== null && row.instagramProfileVisits !== undefined);

    if (campaignRowsWithProfileVisits.length === 0 || selectedRows.every((row) => row.entityLevel === 'campaign')) {
      return selectedRows;
    }

    return sumMetaPerformanceInstagramProfileVisits(selectedRows) === sumMetaPerformanceInstagramProfileVisits(campaignRowsWithProfileVisits)
      ? selectedRows
      : campaignRows;
  });
}

export {
  appendCommaSeparatedFields,
  buildMetaCampaignReportRow,
  buildMetaConversionBreakdownRows,
  buildMetaInstagramFollowBreakdownRow,
  buildMetaPerformanceMetricRow,
  logMetaInsightsResponseFields,
  metaOptionalInsightsRequestedFields,
  parseMetaCustomConversionId,
  readMetaUnsupportedInsightsField,
  selectPreferredMetaInstagramFollowBreakdownRows,
  selectPreferredMetaPerformanceRows,
};
