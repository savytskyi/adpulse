import type { CampaignRow, ReportTrendPoint } from './types';
import { metricColors } from './dataTypePalette';
import { percentChange } from './percentChange';
import { getCampaignSelectionId } from './reportCampaignIdentity';

import { summarizeMetricInputs, type CoverageMetric } from '../../../api/src/modules/adPulse/reportMetricPolicy';

export type ReportMetricKey = 'spend' | 'revenue' | 'impressions' | 'clicks' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'ctr' | 'cpc' | 'cpm' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit' | 'roas';

export type ReportMetricKind = 'currency' | 'number' | 'percent';

export interface ReportMetricSummary {
  partialMetrics?: CoverageMetric[];
  spend: number;
  revenue: number | null;
  impressions: number;
  clicks: number;
  conversions: number | null;
  instagramFollows?: number | null;
  instagramProfileVisits?: number | null;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  cpa: number | null;
  costPerInstagramFollow?: number | null;
  costPerInstagramProfileVisit?: number | null;
  roas: number | null;
  providerConversionValue?: number | null;
}

export type ReportMetricSummaryInput = ReportTrendPoint['summary'] | ReportMetricSummary;

export const reportMetricMeta: Record<ReportMetricKey, { label: string; kind: ReportMetricKind; color: string }> = {
  spend: { label: 'Spend', kind: 'currency', color: metricColors.spend },
  revenue: { label: 'Attributed revenue', kind: 'currency', color: metricColors.revenue },
  impressions: { label: 'Impressions', kind: 'number', color: metricColors.impressions },
  clicks: { label: 'Clicks', kind: 'number', color: metricColors.clicks },
  conversions: { label: 'Conversions', kind: 'number', color: metricColors.conversions },
  instagramFollows: { label: 'Instagram follows', kind: 'number', color: metricColors.instagramFollows },
  instagramProfileVisits: { label: 'Profile visits', kind: 'number', color: metricColors.instagramProfileVisits },
  ctr: { label: 'CTR', kind: 'percent', color: metricColors.ctr },
  cpc: { label: 'CPC', kind: 'currency', color: metricColors.cpc },
  cpm: { label: 'CPM', kind: 'currency', color: metricColors.cpm },
  cpa: { label: 'CPA', kind: 'currency', color: metricColors.cpa },
  costPerInstagramFollow: { label: 'Cost per Instagram follow', kind: 'currency', color: metricColors.costPerInstagramFollow },
  costPerInstagramProfileVisit: { label: 'Cost per profile visit', kind: 'currency', color: metricColors.costPerInstagramProfileVisit },
  roas: { label: 'Attributed ROAS', kind: 'number', color: metricColors.roas },
};

export const comparisonNarrativeThresholds = {
  roas: {
    nearZeroBaseline: 0.5,
    lowCurrent: 1,
    tinyAbsoluteChange: 0.3,
  },
  conversions: {
    nearZeroBaseline: 2,
    lowCurrent: 3,
    tinyAbsoluteChange: 2,
  },
} as const;

export function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function shouldSuppressPercentDelta(metric: ReportMetricKey, current: number | null, previous: number | null) {
  if (current === null || previous === null) {
    return false;
  }

  if (previous === 0) {
    return current !== 0;
  }

  if (metric === 'roas') {
    return previous <= comparisonNarrativeThresholds.roas.nearZeroBaseline
      || Math.abs(current - previous) < comparisonNarrativeThresholds.roas.tinyAbsoluteChange;
  }

  if (metric === 'conversions' || metric === 'instagramFollows' || metric === 'instagramProfileVisits') {
    return previous <= comparisonNarrativeThresholds.conversions.nearZeroBaseline
      || Math.abs(current - previous) < comparisonNarrativeThresholds.conversions.tinyAbsoluteChange;
  }

  return false;
}

export function percentDelta(current: number | null, previous: number | null, metric: ReportMetricKey) {
  if (current === null || previous === null) {
    return undefined;
  }

  if (shouldSuppressPercentDelta(metric, current, previous)) {
    return current === previous ? 0 : undefined;
  }

  return percentChange(current, previous);
}

export function getReportMetricValue(source: ReportMetricSummary | CampaignRow, metric: ReportMetricKey) {
  return source[metric] ?? null;
}

export function summarizeCampaignRows(rows: CampaignRow[]): ReportMetricSummary {
  return summarizeMetricInputs(rows);
}

export function summarizeReportMetricSummaries(summaries: ReportMetricSummaryInput[]): ReportMetricSummary {
  return summarizeMetricInputs(summaries);
}

export function aggregateCampaignRows(rows: CampaignRow[]): CampaignRow[] {
  const grouped = new Map<string, CampaignRow[]>();

  rows.forEach((row) => {
    const rowId = getCampaignSelectionId(row);
    grouped.set(rowId, [...(grouped.get(rowId) || []), row]);
  });

  return Array.from(grouped.values()).map((groupRows) => {
    const representativeRow = groupRows[groupRows.length - 1];
    const summary = summarizeCampaignRows(groupRows);

    return {
      ...representativeRow,
      partialMetrics: summary.partialMetrics,
      spend: summary.spend,
      revenue: summary.revenue,
      impressions: summary.impressions,
      clicks: summary.clicks,
      conversions: summary.conversions,
      ctr: summary.ctr,
      cpc: summary.cpc,
      cpm: summary.cpm,
      cpa: summary.cpa,
      instagramFollows: summary.instagramFollows,
      costPerInstagramFollow: summary.costPerInstagramFollow,
      instagramProfileVisits: summary.instagramProfileVisits,
      costPerInstagramProfileVisit: summary.costPerInstagramProfileVisit,
      roas: summary.roas,
      ...(summary.providerConversionValue === undefined ? {} : { providerConversionValue: summary.providerConversionValue }),
      deltas: representativeRow.deltas,
    } satisfies CampaignRow;
  }).sort((left, right) => right.spend - left.spend);
}

export function aggregateTrendRows(points: ReportTrendPoint[]) {
  return aggregateCampaignRows(points.flatMap((point) => point.rows));
}

export function buildMetricDeltas(currentSummary: ReportMetricSummary, previousSummary: ReportMetricSummary | null) {
  if (!previousSummary) {
    return {
      spend: undefined,
      revenue: undefined,
      roas: undefined,
      conversions: undefined,
      instagramFollows: undefined,
      instagramProfileVisits: undefined,
      cpa: undefined,
      costPerInstagramFollow: undefined,
      costPerInstagramProfileVisit: undefined,
      cpc: undefined,
      cpm: undefined,
      ctr: undefined,
      impressions: undefined,
      clicks: undefined,
    } satisfies Record<'spend' | 'revenue' | 'roas' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit' | 'cpc' | 'cpm' | 'ctr' | 'impressions' | 'clicks', number | undefined>;
  }

  return {
    spend: percentDelta(currentSummary.spend, previousSummary.spend, 'spend'),
    revenue: percentDelta(currentSummary.revenue, previousSummary.revenue, 'revenue'),
    roas: percentDelta(currentSummary.roas, previousSummary.roas, 'roas'),
    conversions: percentDelta(currentSummary.conversions, previousSummary.conversions, 'conversions'),
    instagramFollows: percentDelta(currentSummary.instagramFollows ?? null, previousSummary.instagramFollows ?? null, 'instagramFollows'),
    instagramProfileVisits: percentDelta(currentSummary.instagramProfileVisits ?? null, previousSummary.instagramProfileVisits ?? null, 'instagramProfileVisits'),
    cpa: percentDelta(currentSummary.cpa, previousSummary.cpa, 'cpa'),
    costPerInstagramFollow: percentDelta(currentSummary.costPerInstagramFollow ?? null, previousSummary.costPerInstagramFollow ?? null, 'costPerInstagramFollow'),
    costPerInstagramProfileVisit: percentDelta(
      currentSummary.costPerInstagramProfileVisit ?? null,
      previousSummary.costPerInstagramProfileVisit ?? null,
      'costPerInstagramProfileVisit',
    ),
    cpc: percentDelta(currentSummary.cpc, previousSummary.cpc, 'cpc'),
    cpm: percentDelta(currentSummary.cpm, previousSummary.cpm, 'cpm'),
    ctr: percentDelta(currentSummary.ctr, previousSummary.ctr, 'ctr'),
    impressions: percentDelta(currentSummary.impressions, previousSummary.impressions, 'impressions'),
    clicks: percentDelta(currentSummary.clicks, previousSummary.clicks, 'clicks'),
  } satisfies Record<'spend' | 'revenue' | 'roas' | 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit' | 'cpc' | 'cpm' | 'ctr' | 'impressions' | 'clicks', number | undefined>;
}
