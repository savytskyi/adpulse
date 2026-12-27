import { readAudienceMovement } from './funnelAudienceCalculation';
import type { FunnelDailyRow, FunnelLagResult, FunnelMetricSource, FunnelMetricTarget } from './funnelImpactModels';

export const funnelLagDays = [0, 1, 3, 7, 14] as const;
const minimumReliableLagSampleSize = 14;
const minimumReliablePositiveCorrelation = 0.3;
const minimumReliableNonZeroDays = 5;

function getSourceMetricValue(row: FunnelDailyRow, metric: FunnelMetricSource) {
  return metric === 'spend' ? row.spend : readAudienceMovement(row, 'netAudienceChange');
}

function getTargetMetricValue(row: FunnelDailyRow, metric: FunnelMetricTarget) {
  if (row.cashMeasured === false) return null;
  return metric === 'paymentsCount' ? row.paymentsCount : row.netRevenue;
}

function calculatePearsonCorrelation(pairs: Array<{ x: number; y: number }>) {
  if (pairs.length < 3) {
    return null;
  }

  const pointCount = pairs.length;
  const sumX = pairs.reduce((sum, pair) => sum + pair.x, 0);
  const sumY = pairs.reduce((sum, pair) => sum + pair.y, 0);
  const meanX = sumX / pointCount;
  const meanY = sumY / pointCount;

  let numerator = 0;
  let varianceX = 0;
  let varianceY = 0;

  pairs.forEach((pair) => {
    const deltaX = pair.x - meanX;
    const deltaY = pair.y - meanY;
    numerator += deltaX * deltaY;
    varianceX += deltaX * deltaX;
    varianceY += deltaY * deltaY;
  });

  if (varianceX === 0 || varianceY === 0) {
    return null;
  }

  return numerator / Math.sqrt(varianceX * varianceY);
}

function resolveLagConfidence(sampleSize: number, correlation: number | null): FunnelLagResult['confidence'] {
  const strength = Math.abs(correlation || 0);

  if (sampleSize < 7 || correlation === null || strength < 0.25) {
    return 'low';
  }

  if (sampleSize >= 21 && strength >= 0.55) {
    return 'high';
  }

  if (sampleSize >= minimumReliableLagSampleSize && strength >= minimumReliablePositiveCorrelation) {
    return 'medium';
  }

  return 'low';
}

function buildLagPairs(rows: FunnelDailyRow[], sourceMetric: FunnelMetricSource, targetMetric: FunnelMetricTarget, lagDays: number) {
  const pairs: Array<{ x: number; y: number }> = [];

  for (let index = 0; index + lagDays < rows.length; index += 1) {
    const sourceValue = getSourceMetricValue(rows[index], sourceMetric);
    const targetValue = getTargetMetricValue(rows[index + lagDays], targetMetric);

    if (sourceValue === null || !Number.isFinite(sourceValue) || targetValue === null || !Number.isFinite(targetValue)) {
      continue;
    }

    pairs.push({ x: sourceValue, y: targetValue });
  }

  return pairs;
}

function countNonZeroMetricDays(pairs: Array<{ x: number; y: number }>, axis: 'x' | 'y') {
  return pairs.filter((pair) => pair[axis] !== 0).length;
}

export function buildFunnelLagAnalysis(rows: FunnelDailyRow[]): FunnelLagResult[] {
  const sourceMetrics: FunnelMetricSource[] = ['spend', 'netAudienceChange'];
  const targetMetrics: FunnelMetricTarget[] = ['paymentsCount', 'netRevenue'];

  return sourceMetrics.flatMap((sourceMetric) => targetMetrics.flatMap((targetMetric) => funnelLagDays.map((lagDays) => {
    const pairs = buildLagPairs(rows, sourceMetric, targetMetric, lagDays);
    const correlation = calculatePearsonCorrelation(pairs);

    return {
      sourceMetric,
      targetMetric,
      lagDays,
      correlation,
      sampleSize: pairs.length,
      sourceNonZeroDays: countNonZeroMetricDays(pairs, 'x'),
      targetNonZeroDays: countNonZeroMetricDays(pairs, 'y'),
      confidence: resolveLagConfidence(pairs.length, correlation),
    } satisfies FunnelLagResult;
  })));
}

export function selectBestLagResult(results: FunnelLagResult[]) {
  const rankedResults = results
    .filter((result) => result.correlation !== null
      && (result.correlation || 0) > minimumReliablePositiveCorrelation
      && result.sampleSize >= minimumReliableLagSampleSize
      && result.sourceNonZeroDays >= minimumReliableNonZeroDays
      && result.targetNonZeroDays >= minimumReliableNonZeroDays
      && (result.confidence === 'medium' || result.confidence === 'high'))
    .sort((left, right) => {
      const strengthDifference = (right.correlation || 0) - (left.correlation || 0);
      if (strengthDifference !== 0) {
        return strengthDifference;
      }

      const sampleDifference = right.sampleSize - left.sampleSize;
      if (sampleDifference !== 0) {
        return sampleDifference;
      }

      return left.lagDays - right.lagDays;
    });

  const bestResult = rankedResults[0];
  if (!bestResult) {
    return undefined;
  }

  return bestResult;
}
