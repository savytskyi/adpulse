import type { CampaignRow } from './types';
import type { ReportNarrativeTone } from './reportNarrativeText';
import { reportMetricMeta } from './reportMetrics';
import { buildCampaignLabelMap, getCampaignLabel } from './reportCampaignDistribution';
import { getCampaignSelectionId } from './reportCampaignIdentity';

export type ReportScatterYAxis = 'roas' | 'cpa' | 'costPerInstagramFollow' | 'costPerInstagramProfileVisit';

export type ReportBubbleMetric = 'conversions' | 'instagramFollows' | 'instagramProfileVisits' | 'revenue';

export interface ReportScatterPoint {
  id: string;
  label: string;
  platform: CampaignRow['platform'];
  spend: number;
  impressions?: number;
  clicks?: number;
  ctr?: number | null;
  cpc?: number | null;
  cpm?: number | null;
  y: number | null;
  size: number;
  revenue: number | null;
  conversions: number | null;
  cpa?: number | null;
  instagramFollows?: number | null;
  costPerInstagramFollow?: number | null;
  instagramProfileVisits?: number | null;
  costPerInstagramProfileVisit?: number | null;
  roas?: number | null;
}

export type ReportScatterActionKey = 'scale' | 'monitor' | 'fix' | 'cut';

export interface ReportScatterQuadrant {
  id: ReportScatterActionKey;
  label: string;
  tone: ReportNarrativeTone;
  description: string;
  pointCount: number;
}

export interface ReportScatterGuide {
  spendPivot: number;
  performancePivot: number;
  quadrants: ReportScatterQuadrant[];
}

function getMedian(values: number[]) {
  if (values.length === 0) {
    return 0;
  }

  const sortedValues = [...values].sort((left, right) => left - right);
  const middleIndex = Math.floor(sortedValues.length / 2);

  if (sortedValues.length % 2 === 0) {
    return (sortedValues[middleIndex - 1] + sortedValues[middleIndex]) / 2;
  }

  return sortedValues[middleIndex];
}

function getScatterAction(point: ReportScatterPoint, spendPivot: number, performancePivot: number, yAxis: ReportScatterYAxis): ReportScatterActionKey {
  const isHighSpend = point.spend > spendPivot;
  const isFavorable = yAxis === 'roas'
    ? (point.y ?? Number.NEGATIVE_INFINITY) >= performancePivot
    : (point.y ?? Number.POSITIVE_INFINITY) <= performancePivot;

  if (isHighSpend && isFavorable) {
    return 'scale';
  }

  if (!isHighSpend && isFavorable) {
    return 'monitor';
  }

  if (isHighSpend && !isFavorable) {
    return 'cut';
  }

  return 'fix';
}

function buildScatterQuadrants(yAxis: ReportScatterYAxis, counts: Record<ReportScatterActionKey, number>): ReportScatterQuadrant[] {
  const descriptions = yAxis === 'roas'
    ? {
        scale: 'Higher spend and above-median return among the visible campaigns.',
        monitor: 'Lower spend and above-median return among the visible campaigns.',
        fix: 'Lower spend and below-median return among the visible campaigns.',
        cut: 'Higher spend and below-median return among the visible campaigns.',
      }
    : {
        scale: `Higher spend and below-median ${reportMetricMeta[yAxis].label.toLowerCase()} among the visible campaigns.`,
        monitor: `Lower spend and below-median ${reportMetricMeta[yAxis].label.toLowerCase()} among the visible campaigns.`,
        fix: `Lower spend and above-median ${reportMetricMeta[yAxis].label.toLowerCase()} among the visible campaigns.`,
        cut: `Higher spend and above-median ${reportMetricMeta[yAxis].label.toLowerCase()} among the visible campaigns.`,
      };

  return [
    { id: 'scale', label: 'Leader', tone: 'grow', description: descriptions.scale, pointCount: counts.scale },
    { id: 'monitor', label: 'Monitor', tone: 'watch', description: descriptions.monitor, pointCount: counts.monitor },
    { id: 'fix', label: 'Fix', tone: 'fix', description: descriptions.fix, pointCount: counts.fix },
    { id: 'cut', label: 'Cut', tone: 'urgent', description: descriptions.cut, pointCount: counts.cut },
  ];
}

export function resolveScatterYAxisSelection(rows: CampaignRow[], requestedYAxis: ReportScatterYAxis) {
  const hasNonZeroScatterRoas = rows.some((row) => row.spend > 0 && row.roas !== null && row.roas !== 0);
  const hasScatterCpa = rows.some((row) => row.spend > 0 && row.cpa !== null);
  const hasScatterCostPerInstagramFollow = rows.some((row) => row.spend > 0 && row.costPerInstagramFollow !== null && row.costPerInstagramFollow !== undefined);
  const hasScatterCostPerInstagramProfileVisit = rows.some((row) => row.spend > 0 && row.costPerInstagramProfileVisit !== null && row.costPerInstagramProfileVisit !== undefined);
  const availableAxes: Record<ReportScatterYAxis, boolean> = {
    roas: hasNonZeroScatterRoas,
    cpa: hasScatterCpa,
    costPerInstagramFollow: hasScatterCostPerInstagramFollow,
    costPerInstagramProfileVisit: hasScatterCostPerInstagramProfileVisit,
  };
  const resolvedYAxis = ([requestedYAxis, 'roas', 'cpa', 'costPerInstagramFollow', 'costPerInstagramProfileVisit'] as ReportScatterYAxis[])
    .find((axis) => availableAxes[axis]) || requestedYAxis;

  return { availableAxes, resolvedYAxis };
}

export function buildScatterPoints(rows: CampaignRow[], yAxis: ReportScatterYAxis, bubbleMetric: ReportBubbleMetric): ReportScatterPoint[] {
  const campaignLabels = buildCampaignLabelMap(rows);

  return rows
    .filter((row) => row.spend > 0)
    .map((row) => ({
      id: getCampaignSelectionId(row),
      label: getCampaignLabel(row, campaignLabels),
      platform: row.platform,
      spend: row.spend,
      impressions: row.impressions,
      clicks: row.clicks,
      ctr: row.ctr,
      cpc: row.cpc,
      cpm: row.cpm,
      y: yAxis === 'roas'
        ? row.roas
        : yAxis === 'costPerInstagramFollow'
          ? row.costPerInstagramFollow ?? null
          : yAxis === 'costPerInstagramProfileVisit'
            ? row.costPerInstagramProfileVisit ?? null
          : row.cpa,
      size: Math.max(0, (row[bubbleMetric] || 0) as number),
      revenue: row.revenue,
      conversions: row.conversions,
      cpa: row.cpa,
      instagramFollows: row.instagramFollows,
      costPerInstagramFollow: row.costPerInstagramFollow,
      instagramProfileVisits: row.instagramProfileVisits,
      costPerInstagramProfileVisit: row.costPerInstagramProfileVisit,
      roas: row.roas,
    }))
    .filter((point) => point.y !== null);
}

export function buildScatterGuide(points: ReportScatterPoint[], yAxis: ReportScatterYAxis): ReportScatterGuide | null {
  if (points.length < 3) {
    return null;
  }

  const uniqueSpendValues = new Set(points.map((point) => point.spend));
  const uniquePerformanceValues = new Set(points.map((point) => point.y));

  if (uniqueSpendValues.size < 2 || uniquePerformanceValues.size < 2) {
    return null;
  }

  const spendPivot = getMedian(points.map((point) => point.spend));
  const performancePivot = getMedian(points.map((point) => point.y ?? 0));
  const counts: Record<ReportScatterActionKey, number> = {
    scale: 0,
    monitor: 0,
    fix: 0,
    cut: 0,
  };

  points.forEach((point) => {
    counts[getScatterAction(point, spendPivot, performancePivot, yAxis)] += 1;
  });

  return {
    spendPivot,
    performancePivot,
    quadrants: buildScatterQuadrants(yAxis, counts),
  };
}
