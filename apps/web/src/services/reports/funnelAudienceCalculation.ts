import { hasCompleteAudienceMovement } from '../../../../api/src/modules/adPulse/audienceMovementPolicy';
import type { AudienceCalculationMode, FunnelImpactResponse } from './funnelImpactModels';
import { safeDivide } from './funnelMetricNormalizer';

type AudienceMovementMetric = 'newAudience' | 'audienceLoss' | 'netAudienceChange';

export function readAudienceMovement(
  row: Partial<Record<AudienceMovementMetric, number | null>> & Pick<FunnelImpactResponse['totals'], 'movementStatus'>,
  metric: AudienceMovementMetric,
) {
  return row.movementStatus && !hasCompleteAudienceMovement(row.movementStatus) ? null : row[metric] ?? null;
}

export const defaultAudienceCalculationMode: AudienceCalculationMode = 'new_audience';

export function isAudienceCalculationMode(value: string | null | undefined): value is AudienceCalculationMode {
  return value === 'new_audience' || value === 'net_growth';
}

export function getAudienceCalculationCopy(mode: AudienceCalculationMode) {
  if (mode === 'net_growth') {
    return {
      audienceLabel: 'Net audience change',
      chartLabel: 'Net audience change',
      costLabel: 'Cost per unit of net audience growth',
      helper: 'Net growth uses follows/joins minus unfollows/leaves.',
      modeLabel: 'Net growth',
      paymentsLabel: 'Payments per 100 units of net audience growth',
      revenueLabel: 'Revenue per 100 units of net audience growth',
      viewCopy: 'Ratios use the net change after subtracting unfollows or leaves.',
    };
  }

  return {
    audienceLabel: 'New audience',
    chartLabel: 'New audience',
    costLabel: 'Cost per new audience member',
    helper: 'New audience uses follows/joins before subtracting unfollows/leaves.',
    modeLabel: 'New audience',
    paymentsLabel: 'Payments per 100 new audience members',
    revenueLabel: 'Revenue per 100 new audience members',
    viewCopy: 'This view focuses on acquisition. It measures how much audience entered the funnel before subtracting unfollows or leaves.',
  };
}

export function getAudienceDenominator(totals: FunnelImpactResponse['totals'], mode: AudienceCalculationMode) {
  return mode === 'new_audience' ? totals.newAudience : totals.netAudienceChange;
}

export function getAudienceUnavailableDetail(totals: FunnelImpactResponse['totals'], mode: AudienceCalculationMode) {
  if (totals.movementStatus && !hasCompleteAudienceMovement(totals.movementStatus)) {
    return 'Audience movement coverage is incomplete for this period.';
  }
  if (mode === 'net_growth') {
    return totals.netAudienceChange < 0
      ? 'Net audience change is negative in this period, so net-growth ratios are hidden.'
      : 'Net audience change is not positive in this period, so net-growth ratios are hidden.';
  }

  return 'No new audience was recorded in this period, so acquisition ratios are hidden.';
}

export function buildAudienceCalculationMetrics(totals: FunnelImpactResponse['totals'], mode: AudienceCalculationMode) {
  const audienceDenominator = getAudienceDenominator(totals, mode);
  const hasUsableAudienceDenominator = audienceDenominator > 0 && (!totals.movementStatus || hasCompleteAudienceMovement(totals.movementStatus));
  const canJoinCash = hasUsableAudienceDenominator && totals.cashMatchesAudience !== false && (!totals.cashAvailability || totals.cashAvailability.data === 'available');
  const costPerAudienceMember = hasUsableAudienceDenominator && totals.spendMatchesAudience !== false && totals.spend !== null && !totals.isSpendPartial && totals.spend >= 0
    ? safeDivide(totals.spend, audienceDenominator)
    : null;

  return {
    audienceDenominator,
    costPerAudienceMember,
    paymentsPer100Audience: canJoinCash
      ? safeDivide(totals.paymentsCount * 100, audienceDenominator)
      : null,
    revenuePer100Audience: canJoinCash
      ? safeDivide(totals.netRevenue * 100, audienceDenominator)
      : null,
  };
}
