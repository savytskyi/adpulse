import { metricRatio } from '../reportMetricPolicy';
import {
  formatPrimaryResultCount,
  resolveAccountInterpretation,
  type AccountInterpretationConfig,
  type AccountInterpretationSummary,
  type ResolvedAccountInterpretation,
} from './accountInterpretation';
import { formatOutcomeLabel } from './conversionOutcomeInterpretation';
import type {
  AudienceGrowthMetricFamily,
  AudienceGrowthMetricKind,
  AudienceGrowthMetricSummary,
  CampaignReportRow,
  ConversionBreakdownSummary,
} from '../types';

export interface ResolvedAudienceGrowthMetric extends AudienceGrowthMetricSummary {
  selectedConversionKeys: string[];
}

type InterpretationInput = AccountInterpretationConfig | AccountInterpretationSummary | ResolvedAccountInterpretation | null | undefined;

type BreakdownRowLike = {
  platform: CampaignReportRow['platform'];
  accountId?: string;
  campaignId?: string;
  conversionKey: string;
  conversionLabel: string;
  sourceLabel: string | null;
  count: number;
  metadata?: Record<string, unknown> | null;
};

type AudienceGrowthCandidate = {
  family: AudienceGrowthMetricFamily;
  kind: AudienceGrowthMetricKind;
  priority: number;
  isAggregateMetric: boolean;
  key: string;
  label: string;
  count: number;
};

const familyBasePriority: Record<AudienceGrowthMetricFamily, number> = {
  followers: 500,
  pageLikes: 440,
  messagingConversations: 400,
  engagedUsers: 360,
  engagement: 320,
};

const followerPatterns = [
  /\bfollow(?:s|er|ers|ing)?\b/,
  /\bprofile follow(?:er|ers|ing)?\b/,
  /\bpage follow(?:er|ers|ing)?\b/,
  /\bnew follower(?:s)?\b/,
];

const pageLikePatterns = [
  /\bpage like(?:s)?\b/,
  /\blike page\b/,
  /\bpage_like\b/,
];

const messagingPatterns = [
  /\bmessaging conversation(?:s)?\b/,
  /\bconversation(?:s)?\b/,
  /\bmessage(?:s|d|ing)?\b/,
  /\bchat(?:s)?\b/,
  /\bwhatsapp\b/,
  /\bdm\b/,
];

const engagedUserPatterns = [
  /\bengaged user(?:s)?\b/,
  /\bpost engagement\b/,
  /\bpage engagement\b/,
  /\bprofile engagement\b/,
  /\bengagement\b/,
];

const engagementPatterns = [
  /\bpost save(?:s)?\b/,
  /\bsave(?:s|d)?\b/,
  /\bcomment(?:s|ed)?\b/,
  /\bshare(?:s|d)?\b/,
  /\breaction(?:s)?\b/,
  /\blike(?:s|d)?\b/,
];

function normalizeText(value: string | null | undefined) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function readMetadataString(metadata: Record<string, unknown> | null | undefined, key: string) {
  const value = metadata && typeof metadata[key] === 'string'
    ? String(metadata[key]).trim()
    : '';

  return value || null;
}

function isAudienceGrowthPrimaryMetric(interpretation: ResolvedAccountInterpretation) {
  return interpretation.audienceBuildingMode
    || ['costPerFollower', 'audienceGrowth', 'engagement', 'messagingConversation'].includes(interpretation.primaryKpi);
}

function resolvePriorityBoost(
  interpretation: ResolvedAccountInterpretation,
  family: AudienceGrowthMetricFamily,
  kind: AudienceGrowthMetricKind,
) {
  let boost = kind === 'exact' ? 60 : 0;

  switch (interpretation.primaryKpi) {
    case 'costPerFollower':
      if (family === 'followers') {
        boost += 200;
      } else if (family === 'pageLikes') {
        boost += 120;
      }
      break;
    case 'messagingConversation':
      if (family === 'messagingConversations') {
        boost += 220;
      }
      break;
    case 'engagement':
      if (family === 'engagedUsers') {
        boost += 180;
      } else if (family === 'engagement') {
        boost += 150;
      }
      break;
    case 'audienceGrowth':
      if (family === 'followers') {
        boost += 160;
      } else if (family === 'pageLikes') {
        boost += 130;
      } else if (family === 'messagingConversations') {
        boost += 100;
      } else if (family === 'engagedUsers') {
        boost += 80;
      }
      break;
    default:
      break;
  }

  if (interpretation.audienceBuildingMode) {
    if (family === 'followers') {
      boost += 40;
    } else if (family === 'pageLikes' || family === 'messagingConversations') {
      boost += 20;
    }
  }

  return boost;
}

function classifyAudienceGrowthRow(
  row: BreakdownRowLike,
  interpretation: ResolvedAccountInterpretation,
): AudienceGrowthCandidate | null {
  if (row.count <= 0) {
    return null;
  }

  const metadata = row.metadata || null;
  const combined = [
    row.conversionLabel,
    row.sourceLabel,
    row.conversionKey,
    readMetadataString(metadata, 'rawActionType'),
    readMetadataString(metadata, 'customEventType'),
    readMetadataString(metadata, 'conversionType'),
    readMetadataString(metadata, 'outcomeLabel'),
  ].map(normalizeText).filter(Boolean).join(' ');

  const label = formatOutcomeLabel(row.conversionLabel || row.conversionKey, 'Audience-growth event');
  let family: AudienceGrowthMetricFamily | null = null;
  let kind: AudienceGrowthMetricKind = 'proxy';
  let isAggregateMetric = false;

  if (followerPatterns.some((pattern) => pattern.test(combined))) {
    family = 'followers';
    kind = 'exact';
    isAggregateMetric = true;
  } else if (pageLikePatterns.some((pattern) => pattern.test(combined))) {
    family = 'pageLikes';
    isAggregateMetric = true;
  } else if (messagingPatterns.some((pattern) => pattern.test(combined))) {
    family = 'messagingConversations';
    isAggregateMetric = true;
  } else if (engagedUserPatterns.some((pattern) => pattern.test(combined))) {
    family = 'engagedUsers';
    isAggregateMetric = /\bengaged user(?:s)?\b|\bpost engagement\b|\bpage engagement\b|\bprofile engagement\b/.test(combined);
  } else if (engagementPatterns.some((pattern) => pattern.test(combined))) {
    family = 'engagement';
  }

  if (!family) {
    return null;
  }

  return {
    family,
    kind,
    priority: familyBasePriority[family] + resolvePriorityBoost(interpretation, family, kind),
    isAggregateMetric,
    key: row.conversionKey,
    label,
    count: row.count,
  };
}

function buildFamilyLabels(family: AudienceGrowthMetricFamily) {
  switch (family) {
    case 'followers':
      return { singular: 'follower', plural: 'followers' };
    case 'pageLikes':
      return { singular: 'page like', plural: 'page likes' };
    case 'messagingConversations':
      return { singular: 'conversation', plural: 'conversations' };
    case 'engagedUsers':
      return { singular: 'engaged user', plural: 'engaged users' };
    default:
      return { singular: 'engagement result', plural: 'engagement results' };
  }
}

function buildCostMetricLabel(
  interpretation: ResolvedAccountInterpretation,
  family: AudienceGrowthMetricFamily,
  kind: AudienceGrowthMetricKind,
) {
  if (kind === 'exact') {
    return interpretation.costMetricLabel;
  }

  if (interpretation.primaryKpi === 'costPerFollower') {
    return 'cost per follower (proxy)';
  }

  if (interpretation.primaryKpi === 'messagingConversation' || family === 'messagingConversations') {
    return 'cost per conversation (proxy)';
  }

  if (interpretation.primaryKpi === 'engagement') {
    return family === 'engagedUsers'
      ? 'cost per engaged user (proxy)'
      : 'cost per engagement result (proxy)';
  }

  if (family === 'engagedUsers') {
    return 'cost per engaged user (proxy)';
  }

  if (family === 'engagement') {
    return 'cost per engagement result (proxy)';
  }

  return 'cost per audience-growth result (proxy)';
}

function selectFamilyCandidates(candidates: AudienceGrowthCandidate[], family: AudienceGrowthMetricFamily) {
  const familyCandidates = candidates.filter((candidate) => candidate.family === family);

  if (family === 'followers' || family === 'pageLikes' || family === 'messagingConversations') {
    return familyCandidates;
  }

  const aggregateCandidates = familyCandidates.filter((candidate) => candidate.isAggregateMetric);
  if (aggregateCandidates.length > 0) {
    return aggregateCandidates;
  }

  const topCandidate = [...familyCandidates].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label))[0];
  return topCandidate ? [topCandidate] : [];
}

function toPublicAudienceGrowthMetric(metric: ResolvedAudienceGrowthMetric): AudienceGrowthMetricSummary {
  const { selectedConversionKeys: _selectedConversionKeys, ...publicMetric } = metric;
  return publicMetric;
}

export function usesAudienceGrowthMetric(interpretationInput?: InterpretationInput) {
  return isAudienceGrowthPrimaryMetric(resolveAccountInterpretation(interpretationInput));
}

export function resolveAudienceGrowthMetric(
  rows: BreakdownRowLike[],
  spend: number | null | undefined,
  interpretationInput?: InterpretationInput,
): ResolvedAudienceGrowthMetric | null {
  const interpretation = resolveAccountInterpretation(interpretationInput);
  if (!isAudienceGrowthPrimaryMetric(interpretation)) {
    return null;
  }

  const candidates = rows
    .map((row) => classifyAudienceGrowthRow(row, interpretation))
    .filter((candidate): candidate is AudienceGrowthCandidate => Boolean(candidate));

  if (candidates.length === 0) {
    return null;
  }

  const familyScores = new Map<AudienceGrowthMetricFamily, { priority: number; count: number }>();
  candidates.forEach((candidate) => {
    const current = familyScores.get(candidate.family) || { priority: candidate.priority, count: 0 };
    current.priority = Math.max(current.priority, candidate.priority);
    current.count = current.count + candidate.count;
    familyScores.set(candidate.family, current);
  });

  const selectedFamily = Array.from(familyScores.entries())
    .sort((left, right) => right[1].priority - left[1].priority || right[1].count - left[1].count)[0]?.[0] || null;

  if (!selectedFamily) {
    return null;
  }

  const selectedCandidates = selectFamilyCandidates(candidates, selectedFamily);
  if (selectedCandidates.length === 0) {
    return null;
  }

  const count = selectedCandidates.reduce((sum, candidate) => sum + candidate.count, 0);
  if (count <= 0) {
    return null;
  }

  const kind: AudienceGrowthMetricKind = selectedCandidates.every((candidate) => candidate.kind === 'exact') ? 'exact' : 'proxy';
  const labels = buildFamilyLabels(selectedFamily);
  const selectedEventLabels = Array.from(new Set(selectedCandidates.map((candidate) => candidate.label)));
  const selectedEventSummary = selectedEventLabels.join(', ');
  const scopeLabel = interpretation.primaryKpi === 'engagement'
    ? 'engagement'
    : 'audience-growth';

  return {
    kind,
    family: selectedFamily,
    resultSingular: labels.singular,
    resultPlural: labels.plural,
    costMetricLabel: buildCostMetricLabel(interpretation, selectedFamily, kind),
    sourceSummary: kind === 'exact'
      ? `Exact metric from ${selectedEventSummary}`
      : `Proxy metric from ${selectedEventSummary}`,
    explanation: kind === 'exact'
      ? `Using exact ${labels.plural} reported by ${selectedEventSummary}.`
      : `Using ${selectedEventSummary} as the closest ${scopeLabel} proxy because exact follower data is unavailable in this source.`,
    selectedEventLabels,
    selectedConversionKeys: Array.from(new Set(selectedCandidates.map((candidate) => candidate.key))),
    count,
    costPerResult: metricRatio(spend ?? null, count),
  };
}

export function formatAudienceGrowthPrimaryResults(
  interpretationInput: InterpretationInput,
  count: number | null,
  formattedCount: string,
  audienceGrowthMetric?: AudienceGrowthMetricSummary | null,
) {
  if (count === null) {
    return formatPrimaryResultCount(resolveAccountInterpretation(interpretationInput), count, formattedCount);
  }

  if (!audienceGrowthMetric) {
    return formatPrimaryResultCount(resolveAccountInterpretation(interpretationInput), count, formattedCount);
  }

  const label = count === 1 ? audienceGrowthMetric.resultSingular : audienceGrowthMetric.resultPlural;
  return audienceGrowthMetric.kind === 'proxy'
    ? `${formattedCount} ${label} (proxy)`
    : `${formattedCount} ${label}`;
}

export function resolveAudienceGrowthCostMetricLabel(
  interpretationInput: InterpretationInput,
  audienceGrowthMetric?: AudienceGrowthMetricSummary | null,
) {
  return audienceGrowthMetric?.costMetricLabel || resolveAccountInterpretation(interpretationInput).costMetricLabel;
}

export function attachAudienceGrowthMetricToBreakdownSummary(
  summary: ConversionBreakdownSummary | null | undefined,
  spend: number | null | undefined,
  interpretationInput?: InterpretationInput,
): ConversionBreakdownSummary | null | undefined {
  if (!summary) {
    return summary;
  }

  if (!usesAudienceGrowthMetric(interpretationInput)) {
    return {
      ...summary,
      audienceGrowthMetric: null,
    };
  }

  const metric = resolveAudienceGrowthMetric(summary.rows, spend, interpretationInput);
  return {
    ...summary,
    audienceGrowthMetric: metric ? toPublicAudienceGrowthMetric(metric) : null,
  };
}

export function applyAudienceGrowthMetricToCampaignRows<T extends Pick<CampaignReportRow, 'platform' | 'accountId' | 'campaignId' | 'spend' | 'conversions' | 'cpa' | 'revenue' | 'roas'>>(
  rows: T[],
  breakdownSummary: Pick<ConversionBreakdownSummary, 'rows'> | null | undefined,
  interpretationInput?: InterpretationInput,
) {
  const metric = resolveAudienceGrowthMetric(breakdownSummary?.rows || [], null, interpretationInput);
  if (!metric) {
    return rows;
  }

  const countsByCampaign = new Map<string, number>();
  const selectedKeySet = new Set(metric.selectedConversionKeys);
  (breakdownSummary?.rows || []).forEach((row) => {
    if (!selectedKeySet.has(row.conversionKey)) {
      return;
    }

    const campaignKey = `${row.platform}:${row.accountId}:${row.campaignId}`;
    countsByCampaign.set(campaignKey, (countsByCampaign.get(campaignKey) || 0) + row.count);
  });

  return rows.map((row) => {
    const count = countsByCampaign.get(`${row.platform}:${row.accountId}:${row.campaignId}`) ?? null;
    return {
      ...row,
      conversions: count,
      cpa: metricRatio(row.spend, count),
      revenue: null,
      roas: null,
    };
  });
}

function buildAudienceGrowthCountMaps(
  rows: Pick<ConversionBreakdownSummary, 'rows'>['rows'],
  selectedKeySet: Set<string>,
) {
  const countsByCampaign = new Map<string, number>();
  const countsByEntity = new Map<string, number>();
  const countsByAdSet = new Map<string, number>();

  rows.forEach((row) => {
    if (!selectedKeySet.has(row.conversionKey)) {
      return;
    }

    const campaignKey = `${row.platform}:${row.accountId}:${row.campaignId}`;
    countsByCampaign.set(campaignKey, (countsByCampaign.get(campaignKey) || 0) + row.count);

    if (row.entityLevel === 'adset' && row.entityId) {
      countsByEntity.set(`adset:${campaignKey}:${row.entityId}`, (countsByEntity.get(`adset:${campaignKey}:${row.entityId}`) || 0) + row.count);
      return;
    }

    if (row.entityLevel === 'ad' && row.entityId) {
      countsByEntity.set(`ad:${campaignKey}:${row.entityId}`, (countsByEntity.get(`ad:${campaignKey}:${row.entityId}`) || 0) + row.count);
      if (row.adSetId) {
        countsByAdSet.set(`${campaignKey}:${row.adSetId}`, (countsByAdSet.get(`${campaignKey}:${row.adSetId}`) || 0) + row.count);
      }
    }
  });

  return {
    countsByCampaign,
    countsByEntity,
    countsByAdSet,
  };
}

export function applyAudienceGrowthMetricToPerformanceRows<T extends Pick<CampaignReportRow, 'platform' | 'accountId' | 'campaignId' | 'spend' | 'conversions' | 'cpa' | 'revenue' | 'roas'> & { entityLevel?: string | null; entityId?: string | null; entityType?: string | null; adSetId?: string | null }>(
  rows: T[],
  breakdownSummary: Pick<ConversionBreakdownSummary, 'rows'> | null | undefined,
  interpretationInput?: InterpretationInput,
) {
  const metric = resolveAudienceGrowthMetric(breakdownSummary?.rows || [], null, interpretationInput);
  if (!metric) {
    return rows;
  }

  const selectedKeySet = new Set(metric.selectedConversionKeys);
  const { countsByCampaign, countsByEntity, countsByAdSet } = buildAudienceGrowthCountMaps(breakdownSummary?.rows || [], selectedKeySet);

  return rows.map((row) => {
    const isCampaignLevel = !row.entityLevel || row.entityLevel === 'campaign' || row.entityLevel === 'CAMPAIGN';
    if (!isCampaignLevel) {
      const campaignKey = `${row.platform}:${row.accountId}:${row.campaignId}`;
      const entityKey = `${row.entityType === 'meta_ad' ? 'ad' : 'adset'}:${campaignKey}:${row.entityId || ''}`;
      const adSetCount = row.adSetId ? countsByAdSet.get(`${campaignKey}:${row.adSetId}`) : countsByAdSet.get(`${campaignKey}:${row.entityId || ''}`);
      const count = countsByEntity.get(entityKey) ?? (row.entityType === 'meta_ad' ? undefined : adSetCount);

      if (count === undefined) {
        return {
          ...row,
          conversions: null,
          cpa: null,
          revenue: null,
          roas: null,
        };
      }

      return {
        ...row,
        conversions: count,
        cpa: metricRatio(row.spend, count),
        revenue: null,
        roas: null,
      };
    }

    const count = countsByCampaign.get(`${row.platform}:${row.accountId}:${row.campaignId}`) ?? null;
    return {
      ...row,
      conversions: count,
      cpa: metricRatio(row.spend, count),
      revenue: null,
      roas: null,
    };
  });
}
