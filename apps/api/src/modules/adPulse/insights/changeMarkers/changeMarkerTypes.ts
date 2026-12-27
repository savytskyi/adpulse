import type { AdPlatform, ChangeMarkerType } from '../../../../generated/prisma/client';
import { platformDbToSlug, platformSlugToDb, type AdPlatformSlug, type ReportSummary } from '../../types';

export const changeMarkerNoteMaxLength = 160;
export const globalChangeMarkerAccountId = '__global__';

export const changeMarkerTypeSlugValues = [
  'changed_landing_page',
  'updated_creative',
  'changed_targeting',
  'increased_budget',
  'decreased_budget',
  'paused_campaign',
  'resumed_campaign',
  'changed_bidding',
  'changed_offer',
  'other',
] as const;

export type ChangeMarkerTypeSlug = (typeof changeMarkerTypeSlugValues)[number];

export const changeMarkerCategoryValues = [
  'marketing',
  'product',
  'sales',
  'audience',
  'operations',
  'lifestyle',
  'team',
  'experiment',
  'other',
] as const;

export type ChangeMarkerCategorySlug = (typeof changeMarkerCategoryValues)[number];
export type ChangeMarkerEvaluationStatus = 'improved' | 'worsened' | 'neutral' | 'inconclusive' | 'too_early' | 'insufficient_data';
export type ChangeMarkerMetricKey = 'conversions' | 'conversionRate' | 'revenue' | 'roas' | 'cpa' | 'ctr' | 'cpc' | 'clicks' | 'spend' | 'instagramFollows' | 'costPerInstagramFollow' | 'instagramProfileVisits' | 'costPerInstagramProfileVisit' | 'newAudience' | 'costPerNewAudience' | 'audienceLoss' | 'audienceLeakRate' | 'audiencePaybackRatio';

export type ChangeExperimentState =
  | 'active_waiting_for_data'
  | 'promising'
  | 'likely_helped'
  | 'likely_hurt'
  | 'failed_to_move_metric'
  | 'inconclusive'
  | 'not_enough_data';

export interface ChangeEvaluationReadiness {
  readiness:
    | 'ready'
    | 'too_early'
    | 'needs_more_active_days'
    | 'needs_more_volume'
    | 'window_too_sparse';
  estimatedReadyInDays: number | null;
  needed: {
    activeDays?: number;
    clicks?: number;
    conversions?: number;
    spendMinor?: number;
    profileVisits?: number;
    audienceEvents?: number;
  };
  explanation: string;
}

export interface ChangeMarkerPlatformCoverage {
  platform: AdPlatformSlug;
  activityDaysAfterChange: number;
  isMarkerScope: boolean;
  latestActivityDate: string | null;
}

type MetricPrioritySet = {
  primary: ChangeMarkerMetricKey[];
  secondary: ChangeMarkerMetricKey[];
};

export interface ChangeMarkerEvaluation {
  markerId: string;
  status: ChangeMarkerEvaluationStatus;
  experimentState?: ChangeExperimentState;
  summary: string;
  action?: string | null;
  baselineSummary?: string | null;
  readinessSummary?: string | null;
  readiness?: ChangeEvaluationReadiness;
  beforeMetrics: ReportSummary | null;
  afterMetrics: ReportSummary | null;
  platformCoverage?: ChangeMarkerPlatformCoverage[];
  windowDays: number | null;
  beforeDays?: number | null;
  afterDays?: number | null;
  usesPartialData?: boolean;
  overlappingMarkerCount?: number;
  confidence: number;
}

export interface ChangeMarkerInput {
  accountId?: string | null;
  platform?: AdPlatformSlug | null;
  campaignId?: string | null;
  subcampaignId?: string | null;
  date: string;
  type: ChangeMarkerTypeSlug;
  category?: ChangeMarkerCategorySlug | null;
  note?: string | null;
}

export interface ChangeMarkerUpdateInput {
  accountId?: string | null;
  platform?: AdPlatformSlug | null;
  campaignId?: string | null;
  subcampaignId?: string | null;
  date?: string;
  type?: ChangeMarkerTypeSlug;
  category?: ChangeMarkerCategorySlug | null;
  note?: string | null;
}

export interface ChangeMarkerListInput {
  allowReadMaintenance?: boolean;
  startDate?: string;
  endDate?: string;
  platform?: AdPlatformSlug;
  accountId?: string;
  campaignId?: string;
  includeEvaluation?: boolean;
}

export interface ChangeMarkerDto {
  id: string;
  accountId: string | null;
  platform: AdPlatformSlug | null;
  campaignId: string | null;
  subcampaignId: string | null;
  date: string;
  type: ChangeMarkerTypeSlug;
  typeLabel: string;
  category: ChangeMarkerCategorySlug | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  evaluation: ChangeMarkerEvaluation | null;
}

export interface ChangeMarkerCampaignOptionDto {
  platform: AdPlatformSlug;
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  status: string;
}

export const changeMarkerTypeSlugToDb: Record<ChangeMarkerTypeSlug, ChangeMarkerType> = {
  changed_landing_page: 'CHANGED_LANDING_PAGE',
  updated_creative: 'UPDATED_CREATIVE',
  changed_targeting: 'CHANGED_TARGETING',
  increased_budget: 'INCREASED_BUDGET',
  decreased_budget: 'DECREASED_BUDGET',
  paused_campaign: 'PAUSED_CAMPAIGN',
  resumed_campaign: 'RESUMED_CAMPAIGN',
  changed_bidding: 'CHANGED_BIDDING',
  changed_offer: 'CHANGED_OFFER',
  other: 'OTHER',
};

export const changeMarkerTypeDbToSlug: Record<ChangeMarkerType, ChangeMarkerTypeSlug> = {
  CHANGED_LANDING_PAGE: 'changed_landing_page',
  UPDATED_CREATIVE: 'updated_creative',
  CHANGED_TARGETING: 'changed_targeting',
  INCREASED_BUDGET: 'increased_budget',
  DECREASED_BUDGET: 'decreased_budget',
  PAUSED_CAMPAIGN: 'paused_campaign',
  RESUMED_CAMPAIGN: 'resumed_campaign',
  CHANGED_BIDDING: 'changed_bidding',
  CHANGED_OFFER: 'changed_offer',
  OTHER: 'other',
};

export const changeMarkerTypeLabels: Record<ChangeMarkerTypeSlug, string> = {
  changed_landing_page: 'Changed landing page',
  updated_creative: 'Updated creative',
  changed_targeting: 'Changed targeting',
  increased_budget: 'Increased budget',
  decreased_budget: 'Decreased budget',
  paused_campaign: 'Paused campaign',
  resumed_campaign: 'Resumed campaign',
  changed_bidding: 'Changed bidding',
  changed_offer: 'Changed offer',
  other: 'Other',
};

const changeMarkerMetricPriorityMap: Record<ChangeMarkerTypeSlug, MetricPrioritySet> = {
  changed_landing_page: {
    primary: ['conversionRate', 'cpa', 'roas', 'revenue'],
    secondary: ['conversions', 'clicks', 'cpc'],
  },
  updated_creative: {
    primary: ['ctr', 'cpc'],
    secondary: ['cpa', 'roas', 'clicks', 'conversions'],
  },
  changed_targeting: {
    primary: ['cpa', 'conversions', 'costPerNewAudience', 'newAudience', 'audienceLoss', 'costPerInstagramFollow', 'instagramFollows'],
    secondary: ['roas', 'ctr', 'cpc', 'clicks', 'audienceLeakRate', 'audiencePaybackRatio', 'costPerInstagramProfileVisit', 'instagramProfileVisits'],
  },
  increased_budget: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  decreased_budget: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  paused_campaign: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  resumed_campaign: {
    primary: ['conversions', 'cpa', 'roas', 'spend'],
    secondary: ['revenue', 'conversionRate', 'clicks', 'ctr', 'cpc'],
  },
  changed_bidding: {
    primary: ['cpa', 'roas', 'cpc'],
    secondary: ['conversionRate', 'clicks', 'conversions', 'spend'],
  },
  changed_offer: {
    primary: ['conversionRate', 'revenue', 'roas', 'cpa'],
    secondary: ['conversions', 'clicks', 'ctr', 'cpc'],
  },
  other: {
    primary: ['conversions', 'conversionRate', 'roas', 'cpa'],
    secondary: ['revenue', 'clicks', 'ctr', 'cpc'],
  },
};

const broadBusinessMetrics: ChangeMarkerMetricKey[] = ['revenue', 'conversionRate', 'conversions', 'roas', 'cpa', 'newAudience', 'instagramFollows'];

const changeMarkerCategoryMetricPriorityMap: Record<ChangeMarkerCategorySlug, MetricPrioritySet> = {
  marketing: {
    primary: ['cpa', 'roas', 'revenue', 'ctr', 'cpc', 'conversions'],
    secondary: ['conversionRate', 'clicks', 'spend', 'newAudience', 'costPerNewAudience'],
  },
  product: {
    primary: ['conversionRate', 'revenue', 'conversions'],
    secondary: ['roas', 'cpa', 'newAudience', 'instagramFollows', 'clicks'],
  },
  sales: {
    primary: ['revenue', 'conversions', 'conversionRate'],
    secondary: ['roas', 'cpa', 'clicks'],
  },
  audience: {
    primary: ['newAudience', 'instagramFollows', 'instagramProfileVisits', 'costPerNewAudience', 'costPerInstagramFollow', 'costPerInstagramProfileVisit'],
    secondary: ['audienceLoss', 'audienceLeakRate', 'audiencePaybackRatio', 'conversionRate', 'revenue'],
  },
  operations: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
  lifestyle: {
    primary: ['revenue', 'newAudience', 'instagramFollows', 'conversions', 'conversionRate', 'roas'],
    secondary: ['cpa', 'instagramProfileVisits', 'costPerNewAudience', 'audienceLoss', 'ctr', 'cpc'],
  },
  team: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
  experiment: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
  other: {
    primary: broadBusinessMetrics,
    secondary: ['costPerNewAudience', 'costPerInstagramFollow', 'instagramProfileVisits', 'ctr', 'cpc', 'clicks'],
  },
};

function mergeMetricPriority(category: ChangeMarkerCategorySlug, categoryPriority: MetricPrioritySet, typePriority: MetricPrioritySet): MetricPrioritySet {
  const broadCategory = category !== 'marketing';
  const primary = broadCategory
    ? categoryPriority.primary
    : Array.from(new Set([...categoryPriority.primary, ...typePriority.primary]));
  const secondary = Array.from(new Set([...categoryPriority.secondary, ...typePriority.primary, ...typePriority.secondary]))
    .filter((metricKey) => !primary.includes(metricKey));

  return { primary, secondary };
}

export function getChangeMarkerTypeLabel(type: ChangeMarkerTypeSlug) {
  return changeMarkerTypeLabels[type];
}

export function getChangeMarkerMetricPriority(type: ChangeMarkerTypeSlug, category?: ChangeMarkerCategorySlug | null): MetricPrioritySet {
  const typePriority = changeMarkerMetricPriorityMap[type];
  return category ? mergeMetricPriority(category, changeMarkerCategoryMetricPriorityMap[category], typePriority) : typePriority;
}

export function platformToChangeMarkerDb(platform?: AdPlatformSlug | null): AdPlatform | null {
  return platform ? platformSlugToDb[platform] : null;
}

export function platformToChangeMarkerSlug(platform?: AdPlatform | null): AdPlatformSlug | null {
  return platform ? platformDbToSlug[platform] : null;
}

export function normalizeChangeMarkerNote(note: string | null | undefined) {
  const normalized = note?.trim() || '';
  return normalized ? normalized.slice(0, changeMarkerNoteMaxLength) : null;
}

export function normalizeChangeMarkerCategory(category: string | null | undefined): ChangeMarkerCategorySlug | null {
  const normalized = category?.trim() || '';
  return changeMarkerCategoryValues.includes(normalized as ChangeMarkerCategorySlug)
    ? normalized as ChangeMarkerCategorySlug
    : null;
}

export function mapChangeMarkerDto(record: {
  id: string;
  accountId: string;
  platform: AdPlatform | null;
  campaignId: string | null;
  subcampaignId: string | null;
  date: Date;
  type: ChangeMarkerType;
  category: string | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}, evaluation: ChangeMarkerEvaluation | null = null): ChangeMarkerDto {
  const type = changeMarkerTypeDbToSlug[record.type];
  const isGlobalMarker = record.accountId === globalChangeMarkerAccountId
    && !record.platform
    && !record.campaignId
    && !record.subcampaignId;

  return {
    id: record.id,
    accountId: isGlobalMarker ? null : record.accountId,
    platform: platformToChangeMarkerSlug(record.platform),
    campaignId: record.campaignId,
    subcampaignId: record.subcampaignId,
    date: record.date.toISOString().slice(0, 10),
    type,
    typeLabel: getChangeMarkerTypeLabel(type),
    category: normalizeChangeMarkerCategory(record.category),
    note: record.note,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    evaluation,
  };
}
