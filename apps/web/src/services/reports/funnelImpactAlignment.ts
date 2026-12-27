import { metricRatio } from '../../../../api/src/modules/adPulse/reportMetricPolicy';
import { percentChange } from '../../lib/percentChange';
import type { ReportMetricKey } from '../../lib/reportsDashboard';
import type { CoreFunnelDashboardResponse, CoreFunnelStage, CoreFunnelStageKey, CoreFunnelTimeseriesPoint } from '../../lib/types';
import { buildFunnelLagAnalysis, selectBestLagResult } from './funnelLagService';
import { noSpendNote, partialSpendNote, unreadSpendNote } from './funnelImpactService';
import type { FunnelDailyRow, FunnelImpactResponse, FunnelImpactTotals } from './funnelImpactModels';

/** Cash deltas have their own keys so they can never stand in for attributed revenue or attributed ROAS. */
export type BusinessMetricDeltas = Partial<Record<ReportMetricKey | 'netCash' | 'cashToSpend', number | undefined>>;
type DisplayMetricDeltas = BusinessMetricDeltas;

function getCoreStage(response: CoreFunnelDashboardResponse | null | undefined, stageKey: CoreFunnelStageKey) {
  return response?.stages.find((stage) => stage.key === stageKey) || null;
}

function getFiniteStageValue(stage: CoreFunnelStage | null) {
  return typeof stage?.value === 'number' && Number.isFinite(stage.value) ? stage.value : null;
}

function getFinitePreviousStageValue(stage: CoreFunnelStage | null) {
  return typeof stage?.previousValue === 'number' && Number.isFinite(stage.previousValue) ? stage.previousValue : null;
}

/** A stage that is present but has no value is unavailable. Another source must not fill it. */
function resolveStageValue(stage: CoreFunnelStage | null, fallback: number | null) {
  return stage ? getFiniteStageValue(stage) : fallback;
}

/** False when some accounts returned no data, so a value may be shown but not used in a ratio. */
export function isStageWhole(stage: CoreFunnelStage | null | undefined) {
  return Boolean(stage) && stage?.value !== null && stage?.status !== 'partial' && stage?.status !== 'unavailable';
}

/** The API sends null when a filter covers only spend or only cash. That must stay unavailable. */
export function getCashToSpend(response: CoreFunnelDashboardResponse) {
  return response.ratios.cashToSpend ?? null;
}

function hasWholePreviousSpend(response: CoreFunnelDashboardResponse) {
  const adStatus = response.adData?.comparison;
  return adStatus === undefined || adStatus === null || adStatus === 'complete';
}

export function getPreviousCashToSpend(response: CoreFunnelDashboardResponse | null | undefined) {
  if (!response || !hasWholePreviousSpend(response) || !canUsePaymentRatios(response.cashAvailability?.comparison ?? undefined)) return null;
  return response.comparisonRatios?.cashToSpend ?? null;
}

export function isAdDataIncomplete(response: CoreFunnelDashboardResponse | null | undefined) {
  return response?.adData?.current === 'partial' || response?.adData?.current === 'unavailable';
}

export function getCashToSpendUnavailableReason(response: CoreFunnelDashboardResponse | null | undefined) {
  if (response?.cashAvailability && response.cashAvailability.current.data !== 'available') return 'Cash-to-spend requires verified cash coverage.';
  return isAdDataIncomplete(response)
    ? 'Not available, because ad spend is missing for some accounts.'
    : 'Not available with this filter, because spend and cash cover different parts of the workspace.';
}

function hasMatchingDateRange(response: FunnelImpactResponse, coreFunnelResponse: CoreFunnelDashboardResponse) {
  return response.dateRange.start === coreFunnelResponse.dateRange.start
    && response.dateRange.end === coreFunnelResponse.dateRange.end;
}

function hasMatchingComparisonDateRange(response: FunnelImpactResponse, coreFunnelResponse: CoreFunnelDashboardResponse) {
  return response.comparison?.dateRange.start === coreFunnelResponse.comparisonRange?.start
    && response.comparison?.dateRange.end === coreFunnelResponse.comparisonRange?.end;
}

/** Spend can be set against payers or audience only if no filter covers just one of them, in either response. */
function readPopulations(response: FunnelImpactResponse, coreFunnelResponse: CoreFunnelDashboardResponse) {
  return {
    spendMatchesCash: coreFunnelResponse.populations?.adsMatchCash !== false && !response.dataQuality.isSpendCashMixed,
    spendMatchesAudience: coreFunnelResponse.populations?.adsMatchAudience !== false && response.totals.spendMatchesAudience !== false && !response.dataQuality.isSpendAudienceMixed,
  };
}

function canUsePaymentRatios(coverage: FunnelImpactTotals['cashAvailability']) {
  return coverage === undefined || coverage.data === 'available';
}

function alignComparisonTotalsWithCoreFunnel(totals: FunnelImpactTotals, coreFunnelResponse: CoreFunnelDashboardResponse, populations: ReturnType<typeof readPopulations>): FunnelImpactTotals {
  const spendStage = getCoreStage(coreFunnelResponse, 'spend');
  const spend = spendStage ? getFinitePreviousStageValue(spendStage) : totals.spend;
  const coreCoverage = coreFunnelResponse.cashAvailability?.comparison ?? undefined;
  const cashAvailability = !canUsePaymentRatios(totals.cashAvailability) ? totals.cashAvailability : coreCoverage ?? totals.cashAvailability;
  const ratioSpend = hasWholePreviousSpend(coreFunnelResponse) && !totals.isSpendPartial ? spend : null;
  const canJoinCash = populations.spendMatchesCash && canUsePaymentRatios(cashAvailability);

  return {
    ...totals,
    spend,
    ...(cashAvailability ? { cashAvailability } : {}),
    cashToSpend: canJoinCash ? coreFunnelResponse.comparisonRatios?.cashToSpend ?? null : null,
    costPerAudienceMember: totals.costPerAudienceMember !== null && populations.spendMatchesAudience ? metricRatio(ratioSpend, totals.newAudience) : null,
    spendMatchesAudience: populations.spendMatchesAudience,
    costPerPayer: canJoinCash ? metricRatio(ratioSpend, totals.uniquePayers ?? null) : null,
  };
}

function alignDailyRowsWithCoreFunnel(daily: FunnelDailyRow[], timeseries: CoreFunnelTimeseriesPoint[]) {
  const corePointsByDate = new Map(timeseries.map((point) => [point.date, point]));

  return daily.map((row) => {
    const corePoint = corePointsByDate.get(row.date);
    if (!corePoint) {
      return row;
    }

    return {
      ...row,
      spend: corePoint.spend,
      // Audience movement fields are coupled and may come from selected audience sources,
      // so do not overwrite only the net value from the broader core funnel timeseries.
    };
  });
}

/**
 * Gives both reports the same spend and cash. New, lost and net audience stay together, because the person can pick
 * audience sources here that the core funnel does not know.
 */
export function alignFunnelImpactResponseWithCoreFunnel(
  response: FunnelImpactResponse | null,
  coreFunnelResponse: CoreFunnelDashboardResponse | null | undefined,
  trendCoreFunnelResponse: CoreFunnelDashboardResponse | null | undefined = coreFunnelResponse,
) {
  if (!response || !coreFunnelResponse || !hasMatchingDateRange(response, coreFunnelResponse)
    || (response.currency && response.currency !== coreFunnelResponse.currency)) {
    return response;
  }

  const spendStage = getCoreStage(coreFunnelResponse, 'spend');
  const spend = resolveStageValue(spendStage, response.totals.spend);
  const isSpendPartial = spendStage ? spend !== null && !isStageWhole(spendStage) : Boolean(response.totals.isSpendPartial);
  const ratioSpend = isSpendPartial ? null : spend;
  const spendNote = spend === null ? unreadSpendNote : isSpendPartial ? partialSpendNote : null;
  const otherNotes = response.dataQuality.notes.filter((note) => ![noSpendNote, unreadSpendNote, partialSpendNote].includes(note));
  const populations = readPopulations(response, coreFunnelResponse);
  const cashAvailability = !canUsePaymentRatios(response.totals.cashAvailability)
    ? response.totals.cashAvailability : coreFunnelResponse.cashAvailability?.current ?? response.totals.cashAvailability;
  const canJoinCash = populations.spendMatchesCash && canUsePaymentRatios(cashAvailability);
  const cashToSpend = canJoinCash ? getCashToSpend(coreFunnelResponse) : null;
  const daily = alignDailyRowsWithCoreFunnel(response.daily, coreFunnelResponse.timeseries);
  const trendDaily = response.trendDaily
    ? alignDailyRowsWithCoreFunnel(response.trendDaily, trendCoreFunnelResponse?.currency === coreFunnelResponse.currency
      ? [...(trendCoreFunnelResponse.comparisonTimeseries ?? []), ...trendCoreFunnelResponse.timeseries]
      : coreFunnelResponse.timeseries)
    : undefined;
  const cashIncomplete = !canUsePaymentRatios(cashAvailability);
  const lagAnalysis = cashIncomplete || !response.dataQuality.hasAudience || !populations.spendMatchesCash || !populations.spendMatchesAudience ? [] : buildFunnelLagAnalysis(isSpendPartial ? daily.map((row) => ({ ...row, spend: null })) : daily);
  const bestLag = selectBestLagResult(lagAnalysis);
  const comparison = response.comparison && hasMatchingComparisonDateRange(response, coreFunnelResponse)
    ? {
        ...response.comparison,
        totals: alignComparisonTotalsWithCoreFunnel(response.comparison.totals, coreFunnelResponse, populations),
      }
    : response.comparison;

  return {
    ...response,
    totals: {
      ...response.totals,
      spend,
      ...(cashAvailability ? { cashAvailability } : {}),
      cashToSpend,
      isSpendPartial,
      spendMatchesAudience: populations.spendMatchesAudience,
      costPerAudienceMember: populations.spendMatchesAudience && response.dataQuality.hasAudience ? metricRatio(ratioSpend, response.totals.newAudience) : null,
      costPerPayer: canJoinCash ? metricRatio(ratioSpend, response.totals.uniquePayers ?? null) : null,
    },
    ...(comparison ? { comparison } : {}),
    daily,
    ...(trendDaily ? { trendDaily } : {}),
    lagAnalysis,
    bestLag,
    ...(spendNote ? { dataQuality: { ...response.dataQuality, hasSpend: spend !== null && spend > 0, notes: [...otherNotes, spendNote] } } : {}),
  };
}

export function alignBusinessMetricDeltasWithCoreFunnel(
  displayMetricDeltas: DisplayMetricDeltas | null | undefined,
  coreFunnelResponse: CoreFunnelDashboardResponse | null | undefined,
): DisplayMetricDeltas {
  if (!coreFunnelResponse) {
    return displayMetricDeltas || {};
  }

  const spendStage = getCoreStage(coreFunnelResponse, 'spend');
  const paymentsStage = getCoreStage(coreFunnelResponse, 'payments');
  const currentCashToSpend = getCashToSpend(coreFunnelResponse);
  const previousCashToSpend = getPreviousCashToSpend(coreFunnelResponse);

  return {
    ...(displayMetricDeltas || {}),
    ...(spendStage ? { spend: spendStage.changePercent ?? undefined } : {}),
    ...(paymentsStage ? { netCash: paymentsStage.changePercent ?? undefined } : {}),
    ...(currentCashToSpend !== null ? { cashToSpend: percentChange(currentCashToSpend, previousCashToSpend) } : {}),
  };
}
