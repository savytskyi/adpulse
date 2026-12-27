// Shared by API reporting and browser-filtered reports. Inputs are in one reporting currency.
const optionalMetrics = [
  'conversions', 'instagramFollows', 'instagramProfileVisits', 'revenue', 'providerConversionValue',
] as const;

export type CoverageMetric = typeof optionalMetrics[number];

export function readPartialMetrics(values: string[] | undefined): CoverageMetric[] {
  return optionalMetrics.filter((metric) => values?.includes(metric));
}

export type MetricInputs = {
  spend: number;
  impressions: number;
  clicks: number;
  partialMetrics?: readonly string[];
} & Partial<Record<CoverageMetric, number | null>>;

export type MetricAccumulator = ReturnType<typeof createMetricAccumulator>;

export function createMetricAccumulator() {
  return {
    spend: 0,
    impressions: 0,
    clicks: 0,
    measured: new Set<CoverageMetric>(),
    missing: new Set<CoverageMetric>(),
    totals: {
      conversions: 0,
      instagramFollows: 0,
      instagramProfileVisits: 0,
      revenue: 0,
      providerConversionValue: 0,
    },
  };
}

export function accumulateMetricValues(accumulator: MetricAccumulator, row: MetricInputs) {
  accumulator.spend += row.spend;
  accumulator.impressions += row.impressions;
  accumulator.clicks += row.clicks;

  for (const metric of optionalMetrics) {
    const value = row[metric];
    if (row.partialMetrics?.includes(metric)) {
      accumulator.measured.add(metric);
      accumulator.missing.add(metric);
    } else if (value == null) {
      // Revenue-only rows and empty trend buckets contribute no ad exposure or cost.
      // An absent ad outcome on those rows cannot make an observed ratio incomplete.
      if (metric === 'revenue' || row.spend !== 0 || row.clicks !== 0 || row.impressions !== 0) {
        accumulator.missing.add(metric);
      }
    } else {
      accumulator.measured.add(metric);
      accumulator.totals[metric] += value;
    }
  }
}

export function mergeMetricAccumulators(target: MetricAccumulator, source: MetricAccumulator) {
  target.spend += source.spend;
  target.impressions += source.impressions;
  target.clicks += source.clicks;
  for (const metric of optionalMetrics) {
    target.totals[metric] += source.totals[metric];
    if (source.measured.has(metric)) target.measured.add(metric);
    if (source.missing.has(metric)) target.missing.add(metric);
  }
}

export function scaleMetricAccumulator(source: MetricAccumulator, factor: number): MetricAccumulator {
  const target = createMetricAccumulator();
  mergeMetricAccumulators(target, source);
  target.spend *= factor;
  target.impressions *= factor;
  target.clicks *= factor;
  for (const metric of optionalMetrics) target.totals[metric] *= factor;
  return target;
}

export function metricRatio(numerator: number | null, denominator: number | null, scale = 1): number | null {
  return numerator !== null && denominator !== null && denominator > 0 ? numerator / denominator * scale : null;
}

export function calculateAdRatios(row: MetricInputs) {
  return {
    ctr: metricRatio(row.clicks, row.impressions, 100),
    cpc: metricRatio(row.spend, row.clicks),
    cpm: metricRatio(row.spend, row.impressions, 1000),
    conversionRate: metricRatio(row.conversions ?? null, row.clicks, 100),
    cpa: metricRatio(row.spend, row.conversions ?? null),
    costPerInstagramFollow: metricRatio(row.spend, row.instagramFollows ?? null),
    costPerInstagramProfileVisit: metricRatio(row.spend, row.instagramProfileVisits ?? null),
    roas: metricRatio(row.revenue ?? null, row.spend),
  };
}

export function finalizeMoneyMetrics(accumulator: MetricAccumulator) {
  const available = (metric: CoverageMetric) => accumulator.measured.has(metric) && !accumulator.missing.has(metric)
    ? accumulator.totals[metric]
    : null;
  const partialMetrics = optionalMetrics.filter((metric) => accumulator.measured.has(metric) && accumulator.missing.has(metric));
  const providerConversionValue = available('providerConversionValue');
  const metrics = {
    spend: accumulator.spend,
    impressions: accumulator.impressions,
    clicks: accumulator.clicks,
    conversions: available('conversions'),
    instagramFollows: available('instagramFollows'),
    instagramProfileVisits: available('instagramProfileVisits'),
    revenue: available('revenue'),
    ...(providerConversionValue !== null || partialMetrics.includes('providerConversionValue') ? { providerConversionValue } : {}),
    ...(partialMetrics.length ? { partialMetrics } : {}),
  };
  return { ...metrics, ...calculateAdRatios(metrics) };
}

export function summarizeMetricInputs(rows: readonly MetricInputs[]) {
  const accumulator = createMetricAccumulator();
  for (const row of rows) accumulateMetricValues(accumulator, row);
  return finalizeMoneyMetrics(accumulator);
}
