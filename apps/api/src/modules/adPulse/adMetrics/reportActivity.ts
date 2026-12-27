type ActivityRow = {
  spend: number | null | undefined;
  impressions: number | null | undefined;
  clicks: number | null | undefined;
  conversions: number | null | undefined;
  instagramFollows?: number | null | undefined;
  instagramProfileVisits?: number | null | undefined;
  revenue?: number | null | undefined;
  partialMetrics?: readonly string[];
};

function hasPositiveMetric(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

// Keep rows in scope when delivery, conversions, follows or attributed revenue carry activity.
// Revenue counts alone: a sale can arrive after its campaign stopped delivering.
export function hasActivityInRange(row: ActivityRow) {
  return hasPositiveMetric(row.spend)
    || hasPositiveMetric(row.impressions)
    || hasPositiveMetric(row.clicks)
    || hasPositiveMetric(row.conversions)
    || hasPositiveMetric(row.instagramFollows)
    || hasPositiveMetric(row.instagramProfileVisits)
    || (row.partialMetrics?.includes('revenue') ?? false)
    || (typeof row.revenue === 'number' && Number.isFinite(row.revenue) && row.revenue !== 0);
}

export function filterRowsWithActivityInRange<T extends ActivityRow>(rows: T[]) {
  return rows.filter((row) => hasActivityInRange(row));
}
