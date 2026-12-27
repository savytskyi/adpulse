import { hasCompleteAudienceMovement, summarizeAudienceMovementStatus } from '../../../../api/src/modules/adPulse/audienceMovementPolicy';
import type { AudienceGrowthVsSpendResponse, PaymentsReportResponse } from '../../lib/types';
import { buildFunnelLagAnalysis, selectBestLagResult } from './funnelLagService';
import type { FunnelImpactResponse } from './funnelImpactModels';
import { buildFunnelDailyRows, countOverlappingFunnelDays, safeDivide } from './funnelMetricNormalizer';

function getIncludedAudienceSources(signalsResponse: AudienceGrowthVsSpendResponse | null) {
  return signalsResponse?.sources?.selectedAudience
    ?? signalsResponse?.sources?.audience.filter((source) => source.isSelected)
    ?? [];
}

function resolveOverallConfidence(
  overlappingDays: number,
  hasSpend: boolean,
  hasAudience: boolean,
  hasPayments: boolean,
  bestLag: FunnelImpactResponse['bestLag'],
): FunnelImpactResponse['dataQuality']['confidence'] {
  if (!hasSpend || !hasAudience || !hasPayments || overlappingDays < 7) {
    return 'low';
  }

  if (bestLag?.confidence === 'high') {
    return 'high';
  }

  if (bestLag?.confidence === 'medium' || overlappingDays >= 14) {
    return 'medium';
  }

  return 'low';
}

function resolveAttributionConfidence(
  signalsResponse: AudienceGrowthVsSpendResponse | null,
  hasAudience: boolean,
  hasPayments: boolean,
): FunnelImpactResponse['dataQuality']['attributionConfidence'] {
  const crossFunnelConfidence = signalsResponse?.crossFunnel?.attributionConfidence || signalsResponse?.crossFunnel?.confidence;
  if (crossFunnelConfidence) {
    return crossFunnelConfidence;
  }

  return hasAudience && hasPayments ? 'directional' : 'unknown';
}

export const noSpendNote = 'No ad spend was recorded in this period.';
export const unreadSpendNote = 'Ad spend could not be read for this period, so spend and spend ratios are not available.';
export const partialSpendNote = 'Ad spend is missing for some accounts, so spend ratios are not available.';

export const mixedPopulationsNote = 'A filter covers only one side of some cost ratios, so those ratios are not available.';

type FunnelImpactFilters = Partial<Record<'adAccountIds' | 'audienceProviders' | 'audienceSourceIds' | 'campaignIds' | 'paymentProviders' | 'spendProviders', string[]>>;

export function buildFunnelImpactResponse({
  endDate,
  fallbackCurrency,
  filters,
  paymentsResponse,
  signalsResponse,
  startDate,
}: {
  endDate: string;
  fallbackCurrency?: string | null;
  /** The filters of both requests. Ratios across a filtered and an unfiltered side are left out. */
  filters?: FunnelImpactFilters;
  paymentsResponse: PaymentsReportResponse | null;
  signalsResponse: AudienceGrowthVsSpendResponse | null;
  startDate: string;
}): FunnelImpactResponse {
  const daily = buildFunnelDailyRows({
    startDate,
    endDate,
    signalsResponse,
    paymentsResponse,
    fallbackCurrency,
  });
  const currency = paymentsResponse?.currency ?? signalsResponse?.currency ?? fallbackCurrency ?? undefined;
  const currenciesDiffer = Boolean(paymentsResponse?.currency && signalsResponse?.currency && paymentsResponse.currency !== signalsResponse.currency);
  const isSpendUnavailable = daily.every((row) => row.spend === null);
  const isSpendPartial = !isSpendUnavailable && (signalsResponse?.spendStatus === 'partial' || daily.some((row) => row.spend === null));
  const totalSpend = isSpendUnavailable ? null : daily.reduce((sum, row) => sum + (row.spend ?? 0), 0);
  // Ratios need the whole spend.
  const ratioSpend = isSpendPartial ? null : totalSpend;
  const isSpendFiltered = Boolean(filters?.adAccountIds?.length || filters?.campaignIds?.length || filters?.spendProviders?.length);
  const isSpendCashMixed = isSpendFiltered || Boolean(filters?.paymentProviders?.length);
  const selectedAudienceSources = getIncludedAudienceSources(signalsResponse);
  const isAudienceFiltered = Boolean(filters?.audienceProviders?.length || filters?.audienceSourceIds?.length)
    || selectedAudienceSources.length !== (signalsResponse?.sources?.audience.filter((source) => source.isSelected).length ?? 0);
  const isSpendAudienceMixed = isSpendFiltered || isAudienceFiltered;
  const totalNewAudience = daily.reduce((sum, row) => sum + row.newAudience, 0);
  const totalAudienceLoss = daily.reduce((sum, row) => sum + row.audienceLoss, 0);
  const totalNetAudienceChange = daily.reduce((sum, row) => sum + row.netAudienceChange, 0);
  const latestAudienceTotal = daily[daily.length - 1]?.audienceTotal;
  const movementStatus = summarizeAudienceMovementStatus(daily.map((row) => row.movementStatus ?? 'unavailable'));
  const cashAvailability = paymentsResponse?.availability;
  const paymentSummary = cashAvailability?.data === 'unavailable' ? null : paymentsResponse?.summary;
  const canJoinCash = cashAvailability ? cashAvailability.data === 'available' : Boolean(paymentSummary);
  const knownCash = Boolean(paymentSummary);
  const paymentsCount = paymentSummary?.paymentCount ?? daily.reduce((sum, row) => sum + row.paymentsCount, 0);
  const uniquePayers = paymentSummary?.unidentifiedPaymentCount === 0 ? paymentSummary.uniquePayerCount : undefined;
  const grossRevenue = paymentSummary?.grossReceived ?? daily.reduce((sum, row) => sum + row.grossRevenue, 0);
  const refunds = paymentSummary?.refunds ?? daily.reduce((sum, row) => sum + row.refunds, 0);
  const netRevenue = paymentSummary?.netReceived ?? daily.reduce((sum, row) => sum + row.netRevenue, 0);
  const hasIncludedAudienceSources = selectedAudienceSources.length > 0;
  const hasSpend = totalSpend !== null && totalSpend > 0;
  const hasAudience = hasCompleteAudienceMovement(movementStatus);
  const hasPayments = knownCash;
  const overlappingDays = countOverlappingFunnelDays({
    signalsResponse,
    paymentsResponse,
  });
  const lagAnalysis = canJoinCash && hasAudience && !isSpendCashMixed && !isSpendAudienceMixed ? buildFunnelLagAnalysis(isSpendPartial ? daily.map((row) => ({ ...row, spend: null })) : daily) : [];
  const bestLag = selectBestLagResult(lagAnalysis);
  const attributionConfidence = resolveAttributionConfidence(signalsResponse, hasAudience, hasPayments);
  const notes: string[] = [];

  if (movementStatus === 'inferred') notes.push('Acquisition and loss figures include estimates from net movement.');
  if (movementStatus === 'partial') notes.push('Audience movement coverage is incomplete. Period movement totals and ratios are unavailable.');
  if (movementStatus === 'unavailable') {
    if ((signalsResponse?.sources?.audience.length || 0) > 0 && !hasIncludedAudienceSources) {
      notes.push('No audience sources are included in this comparison. Adjust Audience scope or select sources to compare audience signals against spend.');
    } else {
      notes.push('Audience data is not available for this period. Connect Audience or wait for daily syncs.');
    }
  }

  const cashNote = paymentsResponse?.insights.find(({ type }) => type === 'payment_coverage')?.description;
  if (cashNote) notes.push(cashNote);
  else if (!knownCash) notes.push('Payment data is unavailable for this period.');
  else if (!paymentsCount && !refunds && !grossRevenue) notes.push('No payments were recorded in this period.');

  if (isSpendUnavailable || isSpendPartial) {
    notes.push(currenciesDiffer ? 'Spend and cash responses use different reporting currencies. Spend and ratios are unavailable here until they agree.' : isSpendUnavailable ? unreadSpendNote : partialSpendNote);
  } else if (!hasSpend) {
    notes.push(noSpendNote);
  }

  if (hasSpend && (isSpendCashMixed && hasPayments || isSpendAudienceMixed && hasAudience)) {
    notes.push(mixedPopulationsNote);
  }

  if (hasSpend && hasAudience && paymentsResponse && overlappingDays < 7) {
    notes.push('At least 7 days of overlapping spend, audience, and payment data is recommended for useful funnel analysis.');
  }

  if (paymentSummary && uniquePayers === undefined && paymentSummary.paymentCount > 0) {
    notes.push('Cost per payer requires a complete count of distinct identified payers.');
  }

  if (hasAudience && totalNewAudience <= 0) {
    notes.push('No new audience was recorded in this period, so acquisition ratios are hidden.');
  }

  if (attributionConfidence === 'directional' && hasAudience && hasPayments) {
    notes.push('No person-level audience/payment identity match is available, so payback uses blended directional aggregates.');
  }

  return {
    currency,
    dateRange: {
      start: startDate,
      end: endDate,
    },
    totals: {
      spend: totalSpend,
      ...(isSpendPartial ? { isSpendPartial } : {}),
      ...(cashAvailability ? { cashAvailability } : {}),
      movementStatus,
      cashMatchesAudience: knownCash && !filters?.paymentProviders?.length && !isAudienceFiltered,
      spendMatchesAudience: !isSpendAudienceMixed,
      newAudience: totalNewAudience,
      audienceLoss: totalAudienceLoss,
      netAudienceChange: totalNetAudienceChange,
      audienceTotal: latestAudienceTotal,
      paymentsCount,
      uniquePayers,
      grossRevenue,
      refunds,
      netRevenue,
      cashToSpend: !canJoinCash || ratioSpend === null || isSpendCashMixed ? null : safeDivide(netRevenue, ratioSpend),
      costPerAudienceMember: hasAudience && totalNewAudience > 0 && ratioSpend !== null && !isSpendAudienceMixed ? safeDivide(ratioSpend, totalNewAudience) : null,
      costPerPayer: !canJoinCash || ratioSpend === null || isSpendCashMixed ? null : safeDivide(ratioSpend, uniquePayers),
    },
    ...(signalsResponse?.crossFunnel ? { crossFunnel: signalsResponse.crossFunnel } : {}),
    ...(signalsResponse?.paybackSignal && !currenciesDiffer ? { paybackSignal: signalsResponse.paybackSignal } : {}),
    daily,
    lagAnalysis,
    ...(bestLag ? { bestLag } : {}),
    dataQuality: {
      hasSpend,
      hasAudience,
      hasPayments,
      overlappingDays,
      confidence: resolveOverallConfidence(overlappingDays, hasSpend, hasAudience, hasPayments, bestLag),
      attributionConfidence,
      ...(isSpendCashMixed ? { isSpendCashMixed } : {}),
      ...(isSpendAudienceMixed ? { isSpendAudienceMixed } : {}),
      notes,
    },
  };
}
