import { hasCompleteAudienceMovement, sumAudienceMovement, type AudienceMovementStatus } from '../../../../../api/src/modules/adPulse/audienceMovementPolicy';
import { percentChange } from '../../../lib/percentChange';
import type { ReactNode } from 'react';
import { PlatformIcon } from '../../PlatformIcon';
import { ReportSectionState as SectionState } from '../ReportSectionState';
import { endSentence, formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import { getPlatformLabel } from '../../../lib/reportTable';
import { formatReportDateLabel } from '../../../lib/reportDateRange';
import type { AudienceGrowthVsSpendResponse, OrganicSocialMetricRow, OrganicSocialReportResponse } from '../../../lib/types';
import type { ReportsPageData } from './ReportsPageContent.types';
import { readAudienceSeriesMovement } from '../../../services/reports/funnelMetricNormalizer';
import { getFiniteMetric } from './AudienceReportData';
import { AudienceLineSkeleton, AudienceMetricSkeletonGrid } from './AudienceSkeletons';
import { AudienceMetricPair } from './AudienceSharedComponents';
import { BusinessMiniSparkline, type BusinessMetricTone } from './BusinessMetricCards';

export type AudiencePanelProps = Pick<ReportsPageData,
  | 'comparisonModeLabel'
  | 'funnelImpactComparisonSignalsResponse'
  | 'funnelImpactSignalsResponse'
  | 'mobileAttributionError'
  | 'mobileAttributionLoading'
  | 'mobileAttributionResponse'
  | 'organicSocialComparisonResponse'
  | 'organicSocialError'
  | 'organicSocialLoading'
  | 'organicSocialResponse'
  | 'reportCurrency'
  | 'telegramTrackingError'
  | 'telegramTrackingLoading'
  | 'telegramTrackingResponse'
>;

type AudienceChannelMetricKey =
  | 'newAudience'
  | 'netAudienceChange'
  | 'audienceSize'
  | 'postsPublished'
  | 'repliesSent'
  | 'repliesReceived'
  | 'followerDelta'
  | 'followerCount'
  | 'impressions'
  | 'views'
  | 'profileViews'
  | 'reach'
  | 'engagements';

type AudienceChannelSummary = {
  provider: string;
  sourceId: string;
  providerLabel: string;
  sourceName: string;
  sourceUsername: string | null;
  newAudience: number | null;
  movementStatus: AudienceMovementStatus;
  netAudienceChange: number;
  audienceSize: number | null;
  latestAudienceSizeDate: string | null;
  postsPublished: number;
  repliesSent: number;
  repliesReceived: number;
  followerDelta: number;
  impressions: number;
  views: number;
  profileViews: number | null;
  reach: number;
  engagements: number;
  followerCount: number | null;
  latestFollowerDate: string | null;
  dailyMetrics: Map<AudienceChannelMetricKey, Map<string, number>>;
};

type AudienceGrowthMetricSource = {
  audienceSize: number | null;
  dailyMetrics: Map<AudienceChannelMetricKey, Map<string, number>>;
  engagements: number;
  followerCount: number | null;
  followerDelta: number;
  impressions: number;
  netAudienceChange: number;
  postsPublished: number;
  repliesReceived: number;
  views: number;
};

type AudienceGrowthScoreMetrics = Omit<AudienceGrowthMetricSource, 'dailyMetrics'> & {
  hasNetAudienceChange: boolean;
};

type AudienceNetworkGrowthSummary = AudienceGrowthMetricSource & {
  provider: string;
  providerLabel: string;
  sourceCount: number;
};

type AudienceChannelDerivedMetricDefinition = {
  label: string;
  getValue: (row: AudienceChannelSummary) => AudienceChannelDerivedMetricResult;
  formatValue: (value: AudienceChannelDerivedMetricResult | null | undefined) => string;
};

type AudienceChannelDerivedMetricResult = {
  unavailableLabel?: string;
  value: number | null;
};

type AudienceGrowthScoreComponentKey = 'attention' | 'engagementQuality' | 'audienceConversion' | 'conversationQuality' | 'retention';

type AudienceGrowthScoreResult = {
  attentionLabel: 'impressions' | 'views';
  attentionVolume: number;
  componentScores: Record<AudienceGrowthScoreComponentKey, number | null>;
  engagementRate: number | null;
  netAudienceChange: number;
  score: number;
};

const audienceGrowthScoreWeights: Record<AudienceGrowthScoreComponentKey, number> = {
  attention: 0.35,
  engagementQuality: 0.25,
  audienceConversion: 0.2,
  conversationQuality: 0.1,
  retention: 0.1,
};

const audienceGrowthScoreBenchmarks = {
  audienceConversionRate: 0.01,
  engagementRate: 0.05,
  impressionsOrViewsPerPost: 2500,
  repliesReceivedPerPost: 3,
  retentionRate: 0.02,
};

const audienceChannelMetricDefinitions: Array<{
  key: AudienceChannelMetricKey;
  label: string;
  shortLabel: string;
  tone: BusinessMetricTone;
  format?: (value: number | null | undefined) => string;
}> = [
  { key: 'newAudience', label: 'New audience', shortLabel: 'New audience', tone: 'green' },
  { key: 'netAudienceChange', label: 'Net audience change', shortLabel: 'Net audience', tone: 'green', format: formatSignedCount },
  { key: 'followerDelta', label: 'Follower change', shortLabel: 'Followers', tone: 'green', format: formatSignedCount },
  { key: 'postsPublished', label: 'Posts', shortLabel: 'Posts', tone: 'blue' },
  { key: 'impressions', label: 'Impressions', shortLabel: 'Impressions', tone: 'purple' },
  { key: 'repliesReceived', label: 'Replies received', shortLabel: 'Replies', tone: 'orange' },
  { key: 'repliesSent', label: 'Replies sent', shortLabel: 'Sent replies', tone: 'orange' },
  { key: 'reach', label: 'Reach', shortLabel: 'Reach', tone: 'purple' },
  { key: 'profileViews', label: 'Profile views', shortLabel: 'Profile views', tone: 'pink' },
  { key: 'engagements', label: 'Engagements', shortLabel: 'Engagements', tone: 'pink' },
];

const audienceChannelDerivedMetricDefinitions: AudienceChannelDerivedMetricDefinition[] = [
  { label: 'Impressions per post', getValue: getAudienceChannelImpressionsPerPost, formatValue: formatAudienceChannelDerivedCompactMetric },
  { label: 'Posts per net follower', getValue: getAudienceChannelPostsPerNetFollower, formatValue: formatAudienceChannelNetGrowthRatioMetric },
  { label: 'Replies sent per net follower', getValue: getAudienceChannelRepliesSentPerNetFollower, formatValue: formatAudienceChannelNetGrowthRatioMetric },
];

function formatSignedCount(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return formatCount(value ?? null, 0);
  }

  return value > 0 ? `+${formatCount(value, 0)}` : formatCount(value, 0);
}

function formatAudienceChannelCount(value: number | null | undefined) {
  return formatCount(value ?? null, 0);
}

function formatAudienceChannelCompactMetric(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'n/a';
  }

  const magnitude = Math.abs(value);
  const maximumFractionDigits = magnitude > 0 && magnitude < 1
    ? 2
    : magnitude >= 1000
      ? 1
      : Number.isInteger(value)
        ? 0
        : 1;

  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits,
    notation: magnitude >= 1000 ? 'compact' : 'standard',
  }).format(value).replace(/[KMBT]/g, (suffix) => suffix.toLowerCase());
}

function formatAudienceChannelDerivedCompactMetric(result: AudienceChannelDerivedMetricResult | null | undefined) {
  return formatAudienceChannelCompactMetric(result?.value);
}

function formatAudienceChannelNetGrowthRatioMetric(result: AudienceChannelDerivedMetricResult | null | undefined) {
  if (typeof result?.value !== 'number' || !Number.isFinite(result.value)) {
    return result?.unavailableLabel || 'No net growth';
  }

  return formatAudienceChannelCompactMetric(result.value);
}

function buildAudienceChannelKey(provider: string, sourceId: string) {
  return `${provider}\u0001${sourceId}`;
}

function getChannelMetricValue(row: AudienceChannelSummary, key: AudienceChannelMetricKey) {
  return row[key];
}

function formatHandle(username: string | null | undefined) {
  const normalized = username?.trim();
  if (!normalized) {
    return null;
  }

  if (/^[ru]\//i.test(normalized)) {
    return normalized;
  }

  return `@${normalized.replace(/^@+/, '')}`;
}

function getAudienceChannelSourceLabel(row: AudienceChannelSummary, networkLabel: string) {
  if (row.sourceUsername) {
    return row.sourceUsername;
  }

  const sourceName = row.sourceName.trim();
  const normalizedSourceName = sourceName.toLowerCase();
  return sourceName && normalizedSourceName !== row.sourceId.trim().toLowerCase() && normalizedSourceName !== networkLabel.trim().toLowerCase() ? sourceName : null;
}

function supportsProfileViews(provider: string) {
  return provider === 'facebook_page' || provider === 'instagram';
}

function readFiniteMetric(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function getImpressionsOrViews(row: Pick<OrganicSocialMetricRow, 'impressions' | 'views'>) {
  const impressions = readFiniteMetric(row.impressions);
  return impressions ?? readFiniteMetric(row.views) ?? 0;
}

function safeAudienceChannelRatio(numerator: number | null | undefined, denominator: number | null | undefined) {
  if (typeof numerator !== 'number' || typeof denominator !== 'number' || !Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }

  return numerator / denominator;
}

function hasAudienceChannelNetAudienceMetric(row: AudienceChannelSummary) {
  return row.netAudienceChange !== 0 || row.dailyMetrics.has('netAudienceChange');
}

function hasAudienceChannelFollowerDeltaMetric(row: AudienceChannelSummary) {
  return row.followerDelta !== 0 || row.dailyMetrics.has('followerDelta');
}

function isOrganicOnlyAudienceProvider(provider: string) {
  return provider === 'x' || provider === 'threads' || provider === 'reddit';
}

function shouldUseFollowerDeltaAsNetAudience(row: AudienceChannelSummary) {
  return hasAudienceChannelFollowerDeltaMetric(row)
    && (isOrganicOnlyAudienceProvider(row.provider) || row.movementStatus === 'unavailable');
}

function getAudienceChannelNetAudienceValue(row: AudienceChannelSummary) {
  if (shouldUseFollowerDeltaAsNetAudience(row)) {
    return row.followerDelta;
  }

  return hasCompleteAudienceMovement(row.movementStatus) && hasAudienceChannelNetAudienceMetric(row) ? row.netAudienceChange : null;
}

function buildAudienceChannelRatioResult(numerator: number | null | undefined, denominator: number | null | undefined): AudienceChannelDerivedMetricResult {
  if (typeof denominator !== 'number' || !Number.isFinite(denominator)) {
    return { value: null, unavailableLabel: 'No growth data' };
  }

  if (denominator < 0) {
    return { value: null, unavailableLabel: 'Negative growth' };
  }

  if (denominator === 0) {
    return { value: null, unavailableLabel: 'No net growth' };
  }

  return { value: safeAudienceChannelRatio(numerator, denominator) };
}

function getAudienceChannelImpressionsPerPost(row: AudienceChannelSummary) {
  return { value: safeAudienceChannelRatio(row.impressions, row.postsPublished) };
}

function getAudienceChannelPostsPerNetFollower(row: AudienceChannelSummary) {
  return buildAudienceChannelRatioResult(row.postsPublished, getAudienceChannelNetAudienceValue(row));
}

function getAudienceChannelRepliesSentPerNetFollower(row: AudienceChannelSummary) {
  return buildAudienceChannelRatioResult(row.repliesSent, getAudienceChannelNetAudienceValue(row));
}

function clampAudienceGrowthScore(value: number) {
  return Math.max(0, Math.min(100, value));
}

function normalizeAudienceGrowthComponent(value: number | null, target: number) {
  if (value === null || !Number.isFinite(value) || target <= 0) {
    return null;
  }

  return clampAudienceGrowthScore((value / target) * 100);
}

function getAudienceAttentionVolume(metrics: Pick<AudienceGrowthScoreMetrics, 'impressions' | 'views'>) {
  return Math.max(metrics.impressions || 0, metrics.views || 0);
}

function getAudienceAttentionLabel(metrics: Pick<AudienceGrowthScoreMetrics, 'impressions' | 'views'>): 'impressions' | 'views' {
  return metrics.views > metrics.impressions ? 'views' : 'impressions';
}

function getAudienceFollowerBase(metrics: Pick<AudienceGrowthScoreMetrics, 'audienceSize' | 'followerCount'>) {
  return metrics.followerCount ?? metrics.audienceSize ?? 0;
}

function getAudienceNetChange(metrics: Pick<AudienceGrowthScoreMetrics, 'followerDelta' | 'hasNetAudienceChange' | 'netAudienceChange'>) {
  return metrics.hasNetAudienceChange ? metrics.netAudienceChange : metrics.followerDelta;
}

function buildAudienceGrowthScore(metrics: AudienceGrowthScoreMetrics): AudienceGrowthScoreResult {
  const attentionVolume = getAudienceAttentionVolume(metrics);
  const netAudienceChange = getAudienceNetChange(metrics);
  const followerBase = getAudienceFollowerBase(metrics);
  const engagementRate = attentionVolume > 0 ? metrics.engagements / attentionVolume : null;
  const componentScores: Record<AudienceGrowthScoreComponentKey, number | null> = {
    attention: metrics.postsPublished > 0 && attentionVolume > 0
      ? normalizeAudienceGrowthComponent(attentionVolume / metrics.postsPublished, audienceGrowthScoreBenchmarks.impressionsOrViewsPerPost)
      : null,
    engagementQuality: attentionVolume > 0
      ? normalizeAudienceGrowthComponent(engagementRate, audienceGrowthScoreBenchmarks.engagementRate)
      : null,
    audienceConversion: attentionVolume > 0
      ? normalizeAudienceGrowthComponent(netAudienceChange / attentionVolume, audienceGrowthScoreBenchmarks.audienceConversionRate)
      : null,
    conversationQuality: metrics.postsPublished > 0
      ? normalizeAudienceGrowthComponent(metrics.repliesReceived / metrics.postsPublished, audienceGrowthScoreBenchmarks.repliesReceivedPerPost)
      : null,
    retention: followerBase > 0
      ? normalizeAudienceGrowthComponent(netAudienceChange / followerBase, audienceGrowthScoreBenchmarks.retentionRate)
      : null,
  };
  const weightedScore = (Object.keys(componentScores) as AudienceGrowthScoreComponentKey[]).reduce((state, key) => {
    const componentScore = componentScores[key];
    if (componentScore === null) {
      return state;
    }

    return {
      total: state.total + componentScore * audienceGrowthScoreWeights[key],
      weight: state.weight + audienceGrowthScoreWeights[key],
    };
  }, { total: 0, weight: 0 });
  const rawScore = weightedScore.weight > 0 ? weightedScore.total / weightedScore.weight : 0;
  const conversionSignalScore = Math.max(componentScores.audienceConversion ?? 0, componentScores.retention ?? 0);
  const engagementSignalScore = componentScores.engagementQuality ?? 0;
  let adjustedScore = rawScore;

  if (attentionVolume <= 0 && netAudienceChange <= 0) {
    adjustedScore = Math.min(adjustedScore, metrics.postsPublished > 0 || metrics.repliesReceived > 0 ? 29 : 0);
  }

  if (netAudienceChange < 0 || metrics.followerDelta < 0) {
    adjustedScore = Math.min(adjustedScore, 29);
  } else if (attentionVolume > 0 && conversionSignalScore < 15) {
    adjustedScore = Math.min(adjustedScore, 49);
  }

  if (engagementSignalScore < 10 && conversionSignalScore < 25) {
    adjustedScore = Math.min(adjustedScore, 49);
  }

  return {
    attentionLabel: getAudienceAttentionLabel(metrics),
    attentionVolume,
    componentScores,
    engagementRate,
    netAudienceChange,
    score: Math.round(clampAudienceGrowthScore(adjustedScore)),
  };
}

function getAudienceGrowthScoreStatus(score: number) {
  if (score >= 75) {
    return 'Growing well';
  }

  if (score >= 50) {
    return 'Healthy attention';
  }

  if (score >= 30) {
    return 'Weak conversion';
  }

  if (score >= 1) {
    return 'Low growth';
  }

  return 'No signal';
}

function getAudienceGrowthScoreTone(score: number): BusinessMetricTone {
  if (score >= 75) {
    return 'green';
  }

  if (score >= 50) {
    return 'blue';
  }

  if (score >= 30) {
    return 'orange';
  }

  if (score >= 1) {
    return 'purple';
  }

  return 'pink';
}

function getAudienceGrowthSubtitle(result: AudienceGrowthScoreResult) {
  const attentionScore = result.componentScores.attention ?? 0;
  const engagementScore = result.componentScores.engagementQuality ?? 0;
  const conversionScore = Math.max(result.componentScores.audienceConversion ?? 0, result.componentScores.retention ?? 0);

  if (result.score === 0) {
    return 'No meaningful growth signal yet';
  }

  if (result.netAudienceChange < 0) {
    return 'Audience declined despite activity';
  }

  if (attentionScore >= 70 && conversionScore < 35) {
    return 'High reach, weak follower conversion';
  }

  if (attentionScore < 40 && engagementScore >= 45) {
    return 'Small reach, better engagement';
  }

  if (conversionScore < 25) {
    return 'Audience activity needs stronger conversion';
  }

  if (result.score >= 75) {
    return 'Reach and conversion are moving together';
  }

  return 'Audience growth signal is building';
}

function formatCompactCount(value: number) {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Math.abs(value) >= 1000 ? 1 : 0,
    notation: Math.abs(value) >= 1000 ? 'compact' : 'standard',
  }).format(value);
}

function formatAudienceGrowthRate(value: number | null) {
  if (value === null || !Number.isFinite(value)) {
    return '0%';
  }

  const percentage = value * 100;
  return `${formatNumber(percentage, Math.abs(percentage) < 1 ? 2 : 1)}%`;
}

function formatAudienceGrowthSupportingMetrics(result: AudienceGrowthScoreResult) {
  return `${formatCompactCount(result.attentionVolume)} ${result.attentionLabel} · ${formatAudienceGrowthRate(result.engagementRate)} engagement · ${formatSignedCount(result.netAudienceChange)} followers`;
}

function getOrCreateAudienceChannelSummary(
  sources: Map<string, AudienceChannelSummary>,
  provider: string,
  sourceId: string,
  providerLabel?: string | null,
  sourceName?: string | null,
  sourceUsername?: string | null,
) {
  const key = buildAudienceChannelKey(provider, sourceId);
  const current = sources.get(key);

  if (current) {
    current.providerLabel = providerLabel || current.providerLabel;
    current.sourceName = sourceName || current.sourceName;
    current.sourceUsername = formatHandle(sourceUsername) || current.sourceUsername;
    return current;
  }

  const next: AudienceChannelSummary = {
    provider,
    sourceId,
    providerLabel: providerLabel || getPlatformLabel(provider),
    sourceName: sourceName || sourceId,
    sourceUsername: formatHandle(sourceUsername),
    newAudience: null,
    movementStatus: 'unavailable',
    netAudienceChange: 0,
    audienceSize: null,
    latestAudienceSizeDate: null,
    postsPublished: 0,
    repliesSent: 0,
    repliesReceived: 0,
    followerDelta: 0,
    impressions: 0,
    views: 0,
    profileViews: null,
    reach: 0,
    engagements: 0,
    followerCount: null,
    latestFollowerDate: null,
    dailyMetrics: new Map(),
  };
  sources.set(key, next);
  return next;
}

function addDailyChannelMetric(row: AudienceChannelSummary, key: AudienceChannelMetricKey, date: string, value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return;
  }

  const valuesByDate = row.dailyMetrics.get(key) || new Map<string, number>();
  valuesByDate.set(date, (valuesByDate.get(date) || 0) + value);
  row.dailyMetrics.set(key, valuesByDate);
}

function getDailyChannelValues(row: AudienceChannelSummary, key: AudienceChannelMetricKey) {
  const valuesByDate = row.dailyMetrics.get(key);
  if (!valuesByDate) {
    return [];
  }

  return Array.from(valuesByDate.entries())
    .sort(([leftDate], [rightDate]) => leftDate.localeCompare(rightDate))
    .map(([, value]) => value);
}

function addOrganicSocialMetrics(summary: AudienceChannelSummary, row: OrganicSocialMetricRow) {
  const metrics: Array<keyof Pick<OrganicSocialMetricRow, 'postsPublished' | 'repliesSent' | 'repliesReceived' | 'followerDelta' | 'reach' | 'engagements'>> = [
    'postsPublished',
    'repliesSent',
    'repliesReceived',
    'followerDelta',
    'reach',
    'engagements',
  ];

  metrics.forEach((metricKey) => {
    const value = row[metricKey] || 0;
    summary[metricKey] += value;
    addDailyChannelMetric(summary, metricKey, row.date, row[metricKey]);
  });

  const impressions = getImpressionsOrViews(row);
  summary.impressions += impressions;
  addDailyChannelMetric(summary, 'impressions', row.date, impressions);

  if (supportsProfileViews(row.provider) && typeof row.profileViews === 'number' && Number.isFinite(row.profileViews)) {
    summary.profileViews = (summary.profileViews ?? 0) + row.profileViews;
    addDailyChannelMetric(summary, 'profileViews', row.date, row.profileViews);
  }

  if (row.followerCount !== null && row.followerCount !== undefined && (!summary.latestFollowerDate || row.date >= summary.latestFollowerDate)) {
    summary.followerCount = row.followerCount;
    summary.latestFollowerDate = row.date;
    addDailyChannelMetric(summary, 'followerCount', row.date, row.followerCount);
  }
}

function addAudienceGrowthSeries(sources: Map<string, AudienceChannelSummary>, signalsResponse: AudienceGrowthVsSpendResponse | null | undefined) {
  (signalsResponse?.series || []).forEach((series) => {
    if (series?.type !== 'audience_growth' || !series.provider || !series.sourceId) {
      return;
    }

    const summary = getOrCreateAudienceChannelSummary(
      sources,
      series.provider,
      series.sourceId,
      getPlatformLabel(series.provider),
      series.sourceName || series.label,
      series.sourceUsername,
    );

    const points = (series.data ?? []).map((point) => ({
      date: point.date,
      audienceSize: readFiniteMetric(point.audienceSize),
      movement: readAudienceSeriesMovement(point),
    }));
    const total = sumAudienceMovement(points.map(({ movement }) => movement));
    summary.movementStatus = total.status;
    if (hasCompleteAudienceMovement(total.status)) {
      summary.newAudience = total.newAudience;
      summary.netAudienceChange = total.netAudienceChange ?? 0;
    }

    points.forEach(({ date, audienceSize, movement }) => {
      if (hasCompleteAudienceMovement(total.status)) {
        addDailyChannelMetric(summary, 'newAudience', date, movement.newAudience);
        addDailyChannelMetric(summary, 'netAudienceChange', date, movement.netAudienceChange);
      }

      if (audienceSize !== null) {
        if ((!signalsResponse?.dateTo || date === signalsResponse.dateTo) && (!summary.latestAudienceSizeDate || date >= summary.latestAudienceSizeDate)) {
          summary.audienceSize = audienceSize;
          summary.latestAudienceSizeDate = date;
        }
        addDailyChannelMetric(summary, 'audienceSize', date, audienceSize);
      }
    });
  });
}

function buildAudienceChannelSummaries(response: OrganicSocialReportResponse | null | undefined, signalsResponse?: AudienceGrowthVsSpendResponse | null) {
  const sources = new Map<string, AudienceChannelSummary>();

  (response?.rows || []).forEach((row) => {
    const summary = getOrCreateAudienceChannelSummary(
      sources,
      row.provider,
      row.externalAccountId,
      row.providerLabel,
      row.sourceName || row.externalAccountId,
      row.sourceUsername,
    );
    addOrganicSocialMetrics(summary, row);
  });
  addAudienceGrowthSeries(sources, signalsResponse);

  return Array.from(sources.values())
    .sort((left, right) => {
      const leftActivity = (left.newAudience ?? 0) + left.postsPublished + left.impressions + left.views + left.engagements + Math.abs(left.followerDelta);
      const rightActivity = (right.newAudience ?? 0) + right.postsPublished + right.impressions + right.views + right.engagements + Math.abs(right.followerDelta);
      return rightActivity - leftActivity || left.providerLabel.localeCompare(right.providerLabel) || left.sourceName.localeCompare(right.sourceName);
    });
}

function buildAudienceChannelComparisonMap(response: OrganicSocialReportResponse | null | undefined, signalsResponse?: AudienceGrowthVsSpendResponse | null) {
  return new Map(buildAudienceChannelSummaries(response, signalsResponse).map((row) => [buildAudienceChannelKey(row.provider, row.sourceId), row]));
}

function getOrCreateAudienceNetworkGrowthSummary(networks: Map<string, AudienceNetworkGrowthSummary>, row: AudienceChannelSummary) {
  const current = networks.get(row.provider);
  if (current) {
    current.providerLabel = row.providerLabel || current.providerLabel;
    return current;
  }

  const next: AudienceNetworkGrowthSummary = {
    audienceSize: null,
    dailyMetrics: new Map(),
    engagements: 0,
    followerCount: null,
    followerDelta: 0,
    impressions: 0,
    netAudienceChange: 0,
    postsPublished: 0,
    provider: row.provider,
    providerLabel: row.providerLabel || getPlatformLabel(row.provider),
    repliesReceived: 0,
    sourceCount: 0,
    views: 0,
  };
  networks.set(row.provider, next);
  return next;
}

function addAudienceGrowthDailyMetric(target: AudienceNetworkGrowthSummary, key: AudienceChannelMetricKey, date: string, value: number) {
  const valuesByDate = target.dailyMetrics.get(key) || new Map<string, number>();
  valuesByDate.set(date, (valuesByDate.get(date) || 0) + value);
  target.dailyMetrics.set(key, valuesByDate);
}

function addAudienceGrowthMetricMap(target: AudienceNetworkGrowthSummary, key: AudienceChannelMetricKey, valuesByDate: Map<string, number> | undefined) {
  if (!valuesByDate) {
    return;
  }

  valuesByDate.forEach((value, date) => {
    addAudienceGrowthDailyMetric(target, key, date, value);
  });
}

function buildAudienceNetworkGrowthSummaries(rows: AudienceChannelSummary[]) {
  const networks = new Map<string, AudienceNetworkGrowthSummary>();

  rows.forEach((row) => {
    const network = getOrCreateAudienceNetworkGrowthSummary(networks, row);
    network.sourceCount += 1;
    network.engagements += row.engagements;
    network.followerDelta += row.followerDelta;
    network.impressions += row.impressions;
    network.netAudienceChange += row.netAudienceChange;
    network.postsPublished += row.postsPublished;
    network.repliesReceived += row.repliesReceived;
    network.views += row.views;

    if (row.followerCount !== null) {
      network.followerCount = (network.followerCount ?? 0) + row.followerCount;
    }

    if (row.audienceSize !== null) {
      network.audienceSize = (network.audienceSize ?? 0) + row.audienceSize;
    }

    row.dailyMetrics.forEach((valuesByDate, key) => {
      addAudienceGrowthMetricMap(network, key, valuesByDate);
    });
  });

  return Array.from(networks.values()).sort((left, right) => {
    const leftActivity = left.netAudienceChange + left.postsPublished + left.impressions + left.views + left.engagements + Math.abs(left.followerDelta);
    const rightActivity = right.netAudienceChange + right.postsPublished + right.impressions + right.views + right.engagements + Math.abs(right.followerDelta);
    return rightActivity - leftActivity || left.providerLabel.localeCompare(right.providerLabel);
  });
}

function getAudienceGrowthScoreMetrics(row: AudienceGrowthMetricSource): AudienceGrowthScoreMetrics {
  return {
    audienceSize: row.audienceSize,
    engagements: row.engagements,
    followerCount: row.followerCount,
    followerDelta: row.followerDelta,
    hasNetAudienceChange: row.netAudienceChange !== 0 || row.dailyMetrics.has('netAudienceChange'),
    impressions: row.impressions,
    netAudienceChange: row.netAudienceChange,
    postsPublished: row.postsPublished,
    repliesReceived: row.repliesReceived,
    views: row.views,
  };
}

function getDailyAudienceGrowthMetric(row: AudienceGrowthMetricSource, key: AudienceChannelMetricKey, date: string) {
  return row.dailyMetrics.get(key)?.get(date) ?? 0;
}

function getDailyOptionalAudienceGrowthMetric(row: AudienceGrowthMetricSource, key: AudienceChannelMetricKey, date: string) {
  return row.dailyMetrics.get(key)?.get(date) ?? null;
}

function getAudienceGrowthMetricDates(row: AudienceGrowthMetricSource) {
  const dates = new Set<string>();
  row.dailyMetrics.forEach((valuesByDate) => {
    valuesByDate.forEach((_, date) => dates.add(date));
  });
  return Array.from(dates).sort((left, right) => left.localeCompare(right));
}

function getAudienceGrowthScoreHistory(row: AudienceGrowthMetricSource) {
  return getAudienceGrowthMetricDates(row).map((date) => buildAudienceGrowthScore({
    audienceSize: getDailyOptionalAudienceGrowthMetric(row, 'audienceSize', date),
    engagements: getDailyAudienceGrowthMetric(row, 'engagements', date),
    followerCount: getDailyOptionalAudienceGrowthMetric(row, 'followerCount', date),
    followerDelta: getDailyAudienceGrowthMetric(row, 'followerDelta', date),
    hasNetAudienceChange: row.dailyMetrics.get('netAudienceChange')?.has(date) ?? false,
    impressions: getDailyAudienceGrowthMetric(row, 'impressions', date),
    netAudienceChange: getDailyAudienceGrowthMetric(row, 'netAudienceChange', date),
    postsPublished: getDailyAudienceGrowthMetric(row, 'postsPublished', date),
    repliesReceived: getDailyAudienceGrowthMetric(row, 'repliesReceived', date),
    views: getDailyAudienceGrowthMetric(row, 'views', date),
  }).score);
}

function hasChannelMetric(row: AudienceChannelSummary, key: AudienceChannelMetricKey) {
  const value = getChannelMetricValue(row, key);
  if (typeof value === 'number') {
    return value !== 0 || getDailyChannelValues(row, key).some((point) => point !== 0);
  }

  return value !== null && value !== undefined;
}

function getPrimaryChannelMetric(row: AudienceChannelSummary) {
  return audienceChannelMetricDefinitions.find((metric) => hasChannelMetric(row, metric.key)) || audienceChannelMetricDefinitions[0];
}

function formatAudienceChannelDelta(delta: number) {
  return `${delta > 0 ? '+' : ''}${formatNumber(delta)}%`;
}

function getAudienceChannelDeltaTone(delta: number) {
  if (delta === 0) {
    return 'neutral';
  }

  return delta > 0 ? 'good' : 'bad';
}

function renderAudienceChannelMetricCell({
  comparisonLabel,
  current,
  formatValue,
  label,
  previous,
}: {
  comparisonLabel: string;
  current: number | null | undefined;
  formatValue: (value: number | null | undefined) => string;
  label: string;
  previous: number | null | undefined;
}) {
  const delta = percentChange(current, previous);
  const formattedDelta = typeof delta === 'number' ? formatAudienceChannelDelta(delta) : null;
  const deltaTone = typeof delta === 'number' ? getAudienceChannelDeltaTone(delta) : null;

  return (
    <span className="adpulse-campaign-metric-cell">
      <strong>{formatValue(current)}</strong>
      {formattedDelta ? (
        <span
          aria-label={`${label} change ${formattedDelta} vs ${comparisonLabel}`}
          className={`trend-pill trend-pill--${deltaTone}`}
          title={`${formattedDelta} vs ${comparisonLabel}`}
        >
          {formattedDelta}
        </span>
      ) : null}
    </span>
  );
}

function renderAudienceChannelDerivedMetricCell({
  comparisonLabel,
  current,
  formatValue,
  label,
  previous,
}: {
  comparisonLabel: string;
  current: AudienceChannelDerivedMetricResult;
  formatValue: (value: AudienceChannelDerivedMetricResult | null | undefined) => string;
  label: string;
  previous: AudienceChannelDerivedMetricResult | null | undefined;
}) {
  return renderAudienceChannelMetricCell({
    comparisonLabel,
    current: current.value,
    formatValue: () => formatValue(current),
    label,
    previous: previous?.value,
  });
}

function AudienceChannelGrowthCards({ rows }: { rows: AudienceChannelSummary[] }) {
  const cards = buildAudienceNetworkGrowthSummaries(rows).map((row) => {
    const scoreResult = buildAudienceGrowthScore(getAudienceGrowthScoreMetrics(row));
    return {
      id: row.provider,
      row,
      scoreResult,
      scoreHistory: getAudienceGrowthScoreHistory(row),
      tone: getAudienceGrowthScoreTone(scoreResult.score),
    };
  });

  if (cards.length === 0) {
    return null;
  }

  return (
    <div className="audience-channel-card-grid">
      {cards.map((card) => (
        <article className={`business-metric-card business-metric-card--secondary business-metric-card--${card.tone} audience-channel-trend-card audience-channel-growth-card`} key={card.id}>
          <div className="business-metric-card__heading">
            <span aria-hidden="true" className="business-metric-card__icon"><PlatformIcon platform={card.row.provider} size={16} /></span>
            <span className="business-metric-card__label">{card.row.providerLabel} Audience Growth</span>
          </div>
          <div className="audience-channel-growth-card__score-row">
            <strong>{card.scoreResult.score}/100</strong>
            <span className={`audience-channel-growth-card__status audience-channel-growth-card__status--${card.tone}`}>{getAudienceGrowthScoreStatus(card.scoreResult.score)}</span>
          </div>
          <p>{getAudienceGrowthSubtitle(card.scoreResult)}</p>
          <span className="audience-channel-growth-card__supporting">{formatAudienceGrowthSupportingMetrics(card.scoreResult)}</span>
          <BusinessMiniSparkline fullBleed tone={card.tone} values={card.scoreHistory} />
        </article>
      ))}
    </div>
  );
}

export function AudienceMobileAttributionPanel({ collapsed = false, headerAction = null, props }: { collapsed?: boolean; headerAction?: ReactNode; props: AudiencePanelProps }) {
  const response = props.mobileAttributionResponse;
  const currency = response?.currency || props.reportCurrency;

  return (
    <article className="audience-impact-panel audience-attribution-card">
      <div className="audience-subsection-header">
        <div>
          <h3>Mobile Attribution</h3>
          <p>Review installs, device revenue, and campaign attribution after AppsFlyer normalization and spend reaching.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : props.mobileAttributionError ? <p className="muted-text">Mobile attribution unavailable: {endSentence(props.mobileAttributionError)}</p> : null}
      {collapsed ? null : props.mobileAttributionLoading ? (
        <>
          <AudienceMetricSkeletonGrid count={5} mobile />
          <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
        </>
      ) : response ? (
        <>
          <div className="audience-attribution-metrics audience-attribution-metrics--mobile">
            <AudienceMetricPair label="Installs" value={formatCount(response.summary.installs, 0)} />
            <AudienceMetricPair label="Device revenue" value={response.summary.appRevenue > 0 ? formatMoney(response.summary.appRevenue, currency) : 'n/a'} />
            <AudienceMetricPair label="App revenue" value={formatMoney(response.summary.appRevenue, currency)} />
            <AudienceMetricPair label="Installs to purchase" value={response.summary.installToPurchaseRate === null ? 'n/a' : `${formatNumber(response.summary.installToPurchaseRate * 100, 1)}%`} />
            <AudienceMetricPair label="ROAS" value={response.summary.roas === null ? 'n/a' : `${formatNumber(response.summary.roas, 2)}x`} />
          </div>
          <p className="muted-text">{response.campaigns.length > 0 ? `${formatCount(response.campaigns.length, 0)} mobile attribution campaign rows are available.` : 'No mobile attribution events were recorded in this range yet.'}</p>
        </>
      ) : <SectionState message="Select a valid date range to inspect mobile attribution." />}
    </article>
  );
}

export function AudienceTelegramPanel({ collapsed = false, headerAction = null, props }: { collapsed?: boolean; headerAction?: ReactNode; props: AudiencePanelProps }) {
  const response = props.telegramTrackingResponse;
  const currency = response?.currency || props.reportCurrency;
  const adSpend = response?.points?.reduce((sum, point) => sum + getFiniteMetric(point.spend), 0) ?? 0;
  const latestPoint = response?.points?.[response.points.length - 1] || null;

  return (
    <article className="audience-impact-panel audience-attribution-card audience-telegram-card">
      <div className="audience-subsection-header">
        <div>
          <h3>Telegram acquisition</h3>
          <p>Compare daily ad spend against total new Telegram users and separate new bot users from channel subscribers.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : props.telegramTrackingError ? <p className="muted-text">Telegram reporting unavailable: {endSentence(props.telegramTrackingError)}</p> : null}
      {collapsed ? null : props.telegramTrackingLoading ? (
        <>
          <div className="audience-telegram-flags">
            <AudienceLineSkeleton className="loading-skeleton--pill" />
            <AudienceLineSkeleton className="loading-skeleton--pill" />
            <AudienceLineSkeleton className="loading-skeleton--pill" />
          </div>
          <AudienceMetricSkeletonGrid count={5} />
          <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
        </>
      ) : response ? (
        <>
          <div className="audience-telegram-flags">
            <span>Telegram attribution</span>
            <span>Source available</span>
            <span>No platform service</span>
          </div>
          <div className="audience-attribution-metrics">
            <AudienceMetricPair label="Ad spend" value={formatMoney(adSpend, currency || undefined)} />
            <AudienceMetricPair label="New Telegram users" value={formatCount(response.summary.newUsers, 0)} />
            <AudienceMetricPair label="New bot users" value={formatCount(response.summary.newBotUsers, 0)} />
            <AudienceMetricPair label="New channel subscribers" value={formatCount(response.summary.newChannelSubscribers, 0)} />
            <AudienceMetricPair label="Member count delta" value={formatCount(response.summary.memberCountDelta, 0)} />
          </div>
          {latestPoint ? (
            <div className="audience-telegram-latest">
              <span>{formatReportDateLabel(latestPoint.date)}</span>
              <span>Ad spend {formatMoney(latestPoint.spend, currency || undefined)}</span>
              <span>New Telegram users {formatCount(latestPoint.newUsers, 0)}</span>
              <span>New bot users {formatCount(latestPoint.newBotUsers, 0)}</span>
            </div>
          ) : <p className="muted-text">No Telegram acquisition data for the selected range yet.</p>}
        </>
      ) : <SectionState message="Select a valid date range to compare Telegram acquisition against spend." />}
    </article>
  );
}

export function AudienceChannelsPanel({ collapsed = false, headerAction = null, props }: { collapsed?: boolean; headerAction?: ReactNode; props: AudiencePanelProps }) {
  const response = props.organicSocialResponse;
  const sourceRows = buildAudienceChannelSummaries(response, props.funnelImpactSignalsResponse);
  const comparisonRowsBySource = buildAudienceChannelComparisonMap(props.organicSocialComparisonResponse, props.funnelImpactComparisonSignalsResponse);
  const comparisonLabel = props.comparisonModeLabel || 'previous period';
  const showProfileViewsColumn = sourceRows.some((row) => supportsProfileViews(row.provider));

  return (
    <article className="audience-impact-panel audience-attribution-card audience-channel-panel">
      <div className="audience-subsection-header">
        <div>
          <h3>Audience channels</h3>
          <p>Review each connected audience channel across audience movement, posts, replies, follower snapshots, and available platform insights.</p>
        </div>
        {headerAction}
      </div>
      {collapsed ? null : props.organicSocialError ? <p className="muted-text">Audience channel reporting unavailable: {endSentence(props.organicSocialError)}</p> : null}
      {collapsed ? null : props.organicSocialLoading ? (
        <>
          <AudienceMetricSkeletonGrid count={6} />
          <AudienceLineSkeleton className="loading-skeleton--line loading-skeleton--line-medium" />
        </>
      ) : response || props.funnelImpactSignalsResponse ? (
        <>
          {sourceRows.length > 0 ? (
            <>
              <AudienceChannelGrowthCards rows={sourceRows} />
              <div className="table-shell table-shell--report audience-channel-table-shell">
                <table aria-label="Audience channel metrics" className="campaign-table campaign-table--reports audience-channel-table">
                  <thead>
                    <tr>
                      <th>Audience channel</th>
                      <th>Trend</th>
                      <th>New audience</th>
                      <th>Net audience</th>
                      <th>Followers</th>
                      <th>Follower change</th>
                      <th>Posts</th>
                      <th>Replies sent</th>
                      <th>Replies received</th>
                      <th>Impressions</th>
                      {showProfileViewsColumn ? <th>Profile views</th> : null}
                      <th>Reach</th>
                      <th>Engagements</th>
                      {audienceChannelDerivedMetricDefinitions.map((metric) => <th key={metric.label}>{metric.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {sourceRows.map((row) => {
                      const primaryMetric = getPrimaryChannelMetric(row);
                      const comparisonRow = comparisonRowsBySource.get(buildAudienceChannelKey(row.provider, row.sourceId));
                      const networkLabel = row.providerLabel || getPlatformLabel(row.provider);
                      const sourceLabel = getAudienceChannelSourceLabel(row, networkLabel);
                      return (
                        <tr key={`${row.provider}:${row.sourceId}`}>
                          <td className="audience-channel-table__source-cell">
                            <span aria-label={`${networkLabel} channel`} className="ads-campaign-table__platform" role="img" title={networkLabel}>
                              <PlatformIcon platform={row.provider} size={16} />
                            </span>
                            <span className="audience-channel-table__source-copy">
                              <span className="audience-channel-table__network-name">{networkLabel}</span>
                              {sourceLabel ? <span className="table-secondary audience-channel-table__handle-line">{sourceLabel}</span> : null}
                            </span>
                          </td>
                          <td className="audience-channel-table__trend-cell">
                            <span className="table-secondary">{primaryMetric.shortLabel}</span>
                            <BusinessMiniSparkline tone={primaryMetric.tone} values={getDailyChannelValues(row, primaryMetric.key)} />
                          </td>
                          <td>
                            {renderAudienceChannelMetricCell({ comparisonLabel, current: row.newAudience, formatValue: formatAudienceChannelCount, label: 'New audience', previous: comparisonRow?.newAudience })}
                            {row.movementStatus === 'inferred' ? <span className="table-secondary">Includes estimates</span> : null}
                          </td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: getAudienceChannelNetAudienceValue(row), formatValue: formatSignedCount, label: 'Net audience', previous: comparisonRow ? getAudienceChannelNetAudienceValue(comparisonRow) : null })}</td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.followerCount ?? row.audienceSize, formatValue: formatAudienceChannelCount, label: 'Followers', previous: comparisonRow ? comparisonRow.followerCount ?? comparisonRow.audienceSize : null })}</td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.followerDelta, formatValue: formatSignedCount, label: 'Follower change', previous: comparisonRow?.followerDelta })}</td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.postsPublished, formatValue: formatAudienceChannelCount, label: 'Posts', previous: comparisonRow?.postsPublished })}</td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.repliesSent, formatValue: formatAudienceChannelCount, label: 'Replies sent', previous: comparisonRow?.repliesSent })}</td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.repliesReceived, formatValue: formatAudienceChannelCount, label: 'Replies received', previous: comparisonRow?.repliesReceived })}</td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.impressions, formatValue: formatAudienceChannelCount, label: 'Impressions', previous: comparisonRow?.impressions })}</td>
                          {showProfileViewsColumn ? <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.profileViews, formatValue: formatAudienceChannelCount, label: 'Profile views', previous: comparisonRow?.profileViews })}</td> : null}
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.reach, formatValue: formatAudienceChannelCount, label: 'Reach', previous: comparisonRow?.reach })}</td>
                          <td>{renderAudienceChannelMetricCell({ comparisonLabel, current: row.engagements, formatValue: formatAudienceChannelCount, label: 'Engagements', previous: comparisonRow?.engagements })}</td>
                          {audienceChannelDerivedMetricDefinitions.map((metric) => (
                            <td key={metric.label}>{renderAudienceChannelDerivedMetricCell({
                              comparisonLabel,
                              current: metric.getValue(row),
                              formatValue: metric.formatValue,
                              label: metric.label,
                              previous: comparisonRow ? metric.getValue(comparisonRow) : null,
                            })}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : <p className="muted-text">No audience channel metrics were synced for this range yet.</p>}
        </>
      ) : <SectionState message="Select a valid date range to inspect audience channel metrics." />}
    </article>
  );
}
