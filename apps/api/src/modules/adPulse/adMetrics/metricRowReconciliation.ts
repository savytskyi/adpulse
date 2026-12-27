import { linkedInCampaignMetricEntityType } from './metricRowSemantics';
import { buildCampaignScopeKey } from './scopeKeys';
import type { PerformanceMetricRow } from '../types';

// The figures that a detail row contributes to a total, and the ratio that goes with each.
const optionalFigures = [
  ['conversions', 'cpa'],
  ['instagramFollows', 'costPerInstagramFollow'],
  ['instagramProfileVisits', 'costPerInstagramProfileVisit'],
  ['revenue', 'roas'],
] as const;

/** Provider and FX amounts carry fractions of a cent, and each row may be rounded on its own. */
function sameAmount(rows: number[], saved: number) {
  return Math.abs(rows.reduce((sum, value) => sum + value, 0) - saved) <= 0.005 * (rows.length + 1);
}

/** Returns the detail rows of one campaign as they may be stored, or null when they disagree with the saved figures. */
function matchSavedCampaign(saved: PerformanceMetricRow, detail: PerformanceMetricRow[]): PerformanceMetricRow[] | null {
  // A campaign-level answer adds no detail to the saved row. LinkedIn reports nothing below the campaign.
  const addsDetail = detail.every((row) => row.entityLevel === 'subcampaign' || row.entityType === linkedInCampaignMetricEntityType);
  if (!detail.length || !addsDetail) return null;

  if (!sameAmount(detail.map((row) => row.spend), saved.spend)
    || !sameAmount(detail.map((row) => row.impressions), saved.impressions)
    || !sameAmount(detail.map((row) => row.clicks), saved.clicks)) return null;

  let rows = detail;
  for (const [figure, ratio] of optionalFigures) {
    // What the saved report did not know stays unknown.
    if (saved[figure] === null || saved[figure] === undefined) {
      rows = rows.map((row) => ({ ...row, [figure]: null, [ratio]: null }));
      continue;
    }
    const values = rows.map((row) => row[figure]);
    if (!values.every((value): value is number => typeof value === 'number') || !sameAmount(values, saved[figure])) return null;
  }
  return rows;
}

/**
 * A saved report keeps what it said. Refetched rows only break a saved campaign down further, so a campaign whose
 * rows no longer add up to its saved figures keeps the saved row. Campaigns that the report did not list are dropped.
 */
export function reconcileWithSavedCampaigns(saved: PerformanceMetricRow[], refetched: PerformanceMetricRow[]): PerformanceMetricRow[] {
  const refetchedByCampaign = new Map<string, PerformanceMetricRow[]>();
  refetched.forEach((row) => {
    const key = buildCampaignScopeKey(row);
    refetchedByCampaign.set(key, [...(refetchedByCampaign.get(key) || []), row]);
  });

  return saved.flatMap((row) => matchSavedCampaign(row, refetchedByCampaign.get(buildCampaignScopeKey(row)) || []) || [row]);
}
