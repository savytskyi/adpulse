import prisma from '../../../lib/database';
import { SocialAudienceService } from '../socialAudience/socialAudienceService';
import { TelegramTrackingService } from '../telegram/telegramTrackingService';
import { buildAudienceMovementDays, audienceMovementSourceKey, toAudienceMovementObservation, summarizeAudienceMovementStatus } from '../audienceMovementPolicy';
import type { AudienceChannelDeliveryMetrics, AudienceChannelDeliveryRow } from './deliveryFormatting';
import { organicSocialMetricsService } from '../organicSocial/metricsService';
import type { OrganicSocialMetricRow, OrganicSocialReportResponse } from '../organicSocial/organicSocialTypes';
import {
  getAudienceProviderLabel,
  listDateRangeDays,
  shiftDateString,
  type DailyAudienceRow,
} from '../socialAudienceTypes';
import type { DateRange } from '../types';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type AudienceChannelSummary = AudienceChannelDeliveryRow & {
  latestFollowerDate: string | null;
};

function createEmptyMetrics(): AudienceChannelDeliveryMetrics {
  return {
    audienceLoss: 0,
    audienceSize: null,
    engagements: 0,
    followerCount: null,
    followerDelta: 0,
    impressions: 0,
    netAudienceChange: 0,
    newAudience: 0,
    postsPublished: 0,
    profileViews: null,
    reach: 0,
    repliesReceived: 0,
    repliesSent: 0,
  };
}

function buildAudienceChannelKey(provider: string, sourceId: string) {
  return `${provider}\u0001${sourceId}`;
}

function readFiniteMetric(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function supportsProfileViews(provider: string) {
  return provider === 'facebook_page' || provider === 'instagram';
}

function getImpressionsOrViews(row: Pick<OrganicSocialMetricRow, 'impressions' | 'views'>) {
  return readFiniteMetric(row.impressions) ?? readFiniteMetric(row.views) ?? 0;
}

function getOrCreateSummary(
  summaries: Map<string, AudienceChannelSummary>,
  provider: string,
  sourceId: string,
  providerLabel: string,
  sourceName: string,
) {
  const key = buildAudienceChannelKey(provider, sourceId);
  const existing = summaries.get(key);
  if (existing) {
    existing.providerLabel = providerLabel || existing.providerLabel;
    existing.sourceName = sourceName || existing.sourceName;
    return existing;
  }

  const next: AudienceChannelSummary = {
    latestFollowerDate: null,
    metrics: createEmptyMetrics(),
    provider,
    providerLabel,
    sourceId,
    sourceName,
  };
  summaries.set(key, next);
  return next;
}

function addOrganicSocialMetrics(summary: AudienceChannelSummary, row: OrganicSocialMetricRow) {
  const metrics = summary.metrics;
  metrics.postsPublished += row.postsPublished || 0;
  metrics.repliesSent += row.repliesSent || 0;
  metrics.repliesReceived += row.repliesReceived || 0;
  metrics.followerDelta += row.followerDelta || 0;
  metrics.reach += row.reach || 0;
  metrics.engagements += row.engagements || 0;
  metrics.impressions += getImpressionsOrViews(row);

  if (supportsProfileViews(row.provider) && typeof row.profileViews === 'number' && Number.isFinite(row.profileViews)) {
    metrics.profileViews = (metrics.profileViews ?? 0) + row.profileViews;
  }

  if (row.followerCount !== null && row.followerCount !== undefined && (!summary.latestFollowerDate || row.date >= summary.latestFollowerDate)) {
    metrics.followerCount = row.followerCount;
    summary.latestFollowerDate = row.date;
  }
}

function addAudienceRows(summaries: Map<string, AudienceChannelSummary>, rows: DailyAudienceRow[], range: DateRange) {
  const sources = new Map(rows.map((row) => [audienceMovementSourceKey(row), row]));
  const days = buildAudienceMovementDays(rows.map(toAudienceMovementObservation), listDateRangeDays(range),
    new Map([...sources].map(([key, row]) => [key, row.provider])));
  for (const [key, row] of sources) {
    const summary = getOrCreateSummary(summaries, row.provider, row.sourceId, getAudienceProviderLabel(row.provider), row.sourceName);
    const daily = days.flatMap((day) => day.rows.filter((point) => point.key === key));
    for (const point of daily) {
      summary.metrics.newAudience += point.newAudience ?? 0;
      summary.metrics.audienceLoss += point.audienceLoss ?? 0;
      summary.metrics.netAudienceChange += point.netAudienceChange ?? 0;
    }
    summary.metrics.movementStatus = summarizeAudienceMovementStatus(daily.map((point) => point.status));
    summary.metrics.audienceSize = daily.at(-1)?.ending ?? null;
  }
}

function addOrganicSocialReport(summaries: Map<string, AudienceChannelSummary>, report: OrganicSocialReportResponse | null) {
  (report?.rows || []).forEach((row) => {
    const summary = getOrCreateSummary(
      summaries,
      row.provider,
      row.externalAccountId,
      row.providerLabel,
      row.sourceName || row.externalAccountId,
    );
    addOrganicSocialMetrics(summary, row);
  });
}

function hasChannelActivity(row: AudienceChannelSummary) {
  const metrics = row.metrics;
  return metrics.newAudience !== 0
    || metrics.audienceLoss !== 0
    || metrics.netAudienceChange !== 0
    || metrics.audienceSize !== null
    || metrics.postsPublished !== 0
    || metrics.repliesSent !== 0
    || metrics.repliesReceived !== 0
    || metrics.followerDelta !== 0
    || metrics.followerCount !== null
    || metrics.impressions !== 0
    || metrics.profileViews !== null
    || metrics.reach !== 0
    || metrics.engagements !== 0;
}

function activityScore(row: AudienceChannelSummary) {
  const metrics = row.metrics;
  return metrics.newAudience
    + metrics.postsPublished
    + metrics.impressions
    + metrics.engagements
    + Math.abs(metrics.followerDelta)
    + Math.abs(metrics.netAudienceChange);
}

function toDeliveryRows(
  currentSummaries: Map<string, AudienceChannelSummary>,
  comparisonSummaries: Map<string, AudienceChannelSummary>,
): AudienceChannelDeliveryRow[] {
  return Array.from(currentSummaries.values())
    .filter(hasChannelActivity)
    .sort((left, right) => activityScore(right) - activityScore(left)
      || left.providerLabel.localeCompare(right.providerLabel)
      || left.sourceName.localeCompare(right.sourceName))
    .map((row) => ({
      comparisonMetrics: comparisonSummaries.get(buildAudienceChannelKey(row.provider, row.sourceId))?.metrics || null,
      metrics: row.metrics,
      provider: row.provider,
      providerLabel: row.providerLabel,
      sourceId: row.sourceId,
      sourceName: row.sourceName,
    }));
}

async function loadStoredAudienceRows(scope: AdPulseTenantScope, range: DateRange): Promise<DailyAudienceRow[]> {
  const dates = { dateFrom: shiftDateString(range.start, -1), dateTo: range.end };
  const [socialRows, telegramRows] = await Promise.all([
    new SocialAudienceService().getDailyAudienceRows(scope, { ...dates, allowReadMaintenance: false }),
    new TelegramTrackingService().getDailyAudienceRows(scope, dates),
  ]);
  return [...socialRows, ...telegramRows];
}

async function loadOrganicSocialReport(scope: AdPulseTenantScope, range: DateRange): Promise<OrganicSocialReportResponse | null> {
  if (typeof prisma.$queryRaw !== 'function') {
    return null;
  }

  return organicSocialMetricsService.getReport(scope, { dateFrom: range.start, dateTo: range.end });
}

async function buildSummariesForRange(scope: AdPulseTenantScope, range: DateRange) {
  const [organicSocialReport, audienceRows] = await Promise.all([
    loadOrganicSocialReport(scope, range),
    loadStoredAudienceRows(scope, range),
  ]);
  const summaries = new Map<string, AudienceChannelSummary>();

  addOrganicSocialReport(summaries, organicSocialReport);
  addAudienceRows(summaries, audienceRows, range);
  return summaries;
}

export async function loadAudienceChannelDeliveryRows(
  scope: AdPulseTenantScope,
  range: DateRange,
  comparisonRange?: DateRange | null,
): Promise<AudienceChannelDeliveryRow[]> {
  const [currentSummaries, comparisonSummaries] = await Promise.all([
    buildSummariesForRange(scope, range),
    comparisonRange ? buildSummariesForRange(scope, comparisonRange) : Promise.resolve(new Map<string, AudienceChannelSummary>()),
  ]);

  return toDeliveryRows(currentSummaries, comparisonSummaries);
}
