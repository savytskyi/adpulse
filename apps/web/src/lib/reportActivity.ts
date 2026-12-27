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

function hasDeliveryActivity(row: ActivityRow) {
  return hasPositiveMetric(row.spend)
    || hasPositiveMetric(row.impressions)
    || hasPositiveMetric(row.clicks)
    || hasPositiveMetric(row.conversions)
    || hasPositiveMetric(row.instagramFollows)
    || hasPositiveMetric(row.instagramProfileVisits);
}

// Apply this after any audience-growth remapping so follow-only rows can stay visible.
// Keep rows in scope when either standard conversion metrics or first-class Meta profile metrics carry activity.
// A delayed conversion can credit revenue on a day without delivery. Dropping that row would lose the revenue.
export function hasActivityInRange(row: ActivityRow) {
  return hasDeliveryActivity(row)
    || (row.partialMetrics?.includes('revenue') ?? false)
    || (typeof row.revenue === 'number' && Number.isFinite(row.revenue) && row.revenue !== 0);
}

