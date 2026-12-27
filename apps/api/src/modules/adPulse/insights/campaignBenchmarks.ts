import type { EvaluatedEntity } from './types';

export interface CampaignBenchmarks {
  averageSpend: number;
  materialSpend: number;
  medianCpa: number | null;
  medianPositiveConversions: number | null;
  medianRoas: number | null;
  positiveCampaignCount: number;
  maxRoas: number | null;
  minCpa: number | null;
}

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function getMedian(values: number[]) {
  if (values.length === 0) {
    return null;
  }

  const sortedValues = [...values].sort((left, right) => left - right);
  const middleIndex = Math.floor(sortedValues.length / 2);

  if (sortedValues.length % 2 === 0) {
    return round((sortedValues[middleIndex - 1] + sortedValues[middleIndex]) / 2);
  }

  return round(sortedValues[middleIndex]);
}

export function buildCampaignBenchmarks(campaigns: EvaluatedEntity[]): CampaignBenchmarks {
  const activeCampaigns = campaigns.filter((entity) => {
    const metrics = entity.windows.current.metrics;
    return metrics.spend > 0 || metrics.clicks > 0 || metrics.impressions > 0;
  });
  const spendValues = activeCampaigns.map((entity) => entity.windows.current.metrics.spend).filter((value) => value > 0);
  const totalSpend = spendValues.reduce((sum, value) => sum + value, 0);
  const averageSpend = spendValues.length > 0 ? round(totalSpend / spendValues.length) : 0;
  const medianSpend = getMedian(spendValues) || 0;
  const cpaValues = activeCampaigns
    .map((entity) => entity.windows.current.metrics.cpa)
    .filter((value): value is number => value !== null && value > 0);
  const roasValues = activeCampaigns
    .map((entity) => entity.windows.current.metrics.roas)
    .filter((value): value is number => value !== null && value > 0);
  const conversionsValues = activeCampaigns
    .map((entity) => entity.windows.current.metrics.conversions)
    .filter((value): value is number => value !== null && value > 0);

  return {
    averageSpend,
    materialSpend: spendValues.length > 0 ? round(Math.max(medianSpend * 0.75, averageSpend * 0.6)) : 0,
    medianCpa: getMedian(cpaValues),
    medianPositiveConversions: getMedian(conversionsValues),
    medianRoas: getMedian(roasValues),
    positiveCampaignCount: conversionsValues.length,
    maxRoas: roasValues.length > 0 ? Math.max(...roasValues) : null,
    minCpa: cpaValues.length > 0 ? Math.min(...cpaValues) : null,
  };
}
