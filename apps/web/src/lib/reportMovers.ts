import type { CampaignRow } from './types';
import { comparisonNarrativeThresholds, percentDelta, round } from './reportMetrics';
import { buildCampaignLabelMap, getCampaignLabel } from './reportCampaignDistribution';
import { getCampaignSelectionId } from './reportCampaignIdentity';
import { buildComparisonNarrative, buildSpendComparisonNarrative, type ComparisonNarrative } from './reportNarrativeText';
import { formatMoney, formatNumber } from './formatters';

export interface ReportMover {
  id: string;
  campaignName: string;
  platform: CampaignRow['platform'];
  metric: 'roas' | 'spend';
  delta: number;
  currentValue: number | null;
  previousValue: number | null;
  currentConversions: number | null;
  comparisonState: 'existing' | 'newlyActive' | 'inactiveNow';
  currentSpend: number;
  previousSpend: number;
}

function hasActiveSpend(value: number | null | undefined) {
  return (value ?? 0) > 0;
}

function resolveMoverComparisonState(currentRow: CampaignRow | undefined, previousRow: CampaignRow | undefined) {
  const currentActive = hasActiveSpend(currentRow?.spend);
  const previousActive = hasActiveSpend(previousRow?.spend);

  if (currentActive && !previousActive) {
    return 'newlyActive' as const;
  }

  if (!currentActive && previousActive) {
    return 'inactiveNow' as const;
  }

  return 'existing' as const;
}

export function hasMeaningfulMoverSignal(mover: ReportMover | null) {
  if (!mover) {
    return false;
  }

  if (mover.comparisonState === 'newlyActive') {
    return mover.currentSpend >= 20;
  }

  if (mover.comparisonState === 'inactiveNow') {
    return mover.previousSpend >= 20;
  }

  if (mover.metric === 'spend') {
    return Math.abs((mover.currentValue ?? 0) - (mover.previousValue ?? 0)) >= 20;
  }

  const currentValue = mover.currentValue ?? 0;
  const previousValue = mover.previousValue ?? 0;
  const conversions = mover.currentConversions ?? 0;
  const absoluteChange = Math.abs(currentValue - previousValue);

  if (absoluteChange < 0.5) {
    return false;
  }

  if (currentValue < 1 && previousValue < 1) {
    return absoluteChange >= 0.75 && conversions >= 3;
  }

  return currentValue >= 1 || previousValue >= 1 || conversions >= 3;
}

function getRoasMoverScore(currentValue: number, previousValue: number, currentConversions: number | null) {
  const nearZeroBaseline = previousValue <= comparisonNarrativeThresholds.roas.nearZeroBaseline;
  const currentStillLow = currentValue < comparisonNarrativeThresholds.roas.lowCurrent;
  const tinyAbsoluteChange = Math.abs(currentValue - previousValue) < comparisonNarrativeThresholds.roas.tinyAbsoluteChange;
  const minimalVolume = currentConversions !== null && currentConversions <= 2;

  if (nearZeroBaseline || currentStillLow || tinyAbsoluteChange || minimalVolume) {
    return round((currentValue - previousValue) * 40);
  }

  return percentDelta(currentValue, previousValue, 'roas') ?? round((currentValue - previousValue) * 40);
}

function resolveMoverDelta(currentRow: CampaignRow | undefined, previousRow: CampaignRow | undefined) {
  const currentRoas = currentRow?.roas ?? null;
  const previousRoas = previousRow?.roas ?? null;
  const canCompareRoas = currentRow && previousRow
    ? currentRoas !== null && previousRoas !== null
    : currentRow
      ? currentRoas !== null
      : previousRoas !== null;

  if (canCompareRoas) {
    return {
      metric: 'roas' as const,
      delta: getRoasMoverScore(currentRoas ?? 0, previousRoas ?? 0, currentRow?.conversions ?? null),
      currentValue: currentRoas,
      previousValue: previousRoas,
      currentConversions: currentRow?.conversions ?? null,
    };
  }

  return {
    metric: 'spend' as const,
    delta: percentDelta(currentRow?.spend ?? 0, previousRow?.spend ?? 0, 'spend') ?? round((currentRow?.spend ?? 0) - (previousRow?.spend ?? 0)),
    currentValue: currentRow?.spend ?? 0,
    previousValue: previousRow?.spend ?? 0,
    currentConversions: currentRow?.conversions ?? null,
  };
}

export function buildTopMovers(currentRows: CampaignRow[], previousRows: CampaignRow[] | null) {
  if (!previousRows || previousRows.length === 0) {
    return {
      gainers: [] as ReportMover[],
      decliners: [] as ReportMover[],
    };
  }

  const campaignLabels = buildCampaignLabelMap([...currentRows, ...previousRows]);
  const currentById = new Map(currentRows.map((row) => [getCampaignSelectionId(row), row]));
  const previousById = new Map(previousRows.map((row) => [getCampaignSelectionId(row), row]));
  const movers = Array.from(currentById.keys())
    .map((campaignSelectionId) => {
      const currentRow = currentById.get(campaignSelectionId);
      const previousRow = previousById.get(campaignSelectionId);
      const representativeRow = currentRow || previousRow;

      if (!representativeRow) {
        return null;
      }

      const moverDelta = resolveMoverDelta(currentRow, previousRow);
      const currentSpend = currentRow?.spend ?? 0;
      const previousSpend = previousRow?.spend ?? 0;

      return {
        id: campaignSelectionId,
        campaignName: getCampaignLabel(representativeRow, campaignLabels),
        platform: representativeRow.platform,
        metric: moverDelta.metric,
        delta: moverDelta.delta,
        currentValue: moverDelta.currentValue,
        previousValue: moverDelta.previousValue,
        currentConversions: moverDelta.currentConversions,
        comparisonState: resolveMoverComparisonState(currentRow, previousRow),
        currentSpend,
        previousSpend,
      } satisfies ReportMover;
    })
    .filter((item): item is ReportMover => Boolean(item))
    .filter((item) => Number.isFinite(item.delta))
    .filter((item) => hasActiveSpend(item.currentSpend) || hasActiveSpend(item.previousSpend));

  const existingGainers = movers
    .filter((item) => item.comparisonState === 'existing' && item.delta > 0)
    .sort((left, right) => right.delta - left.delta);
  const newlyActiveGainers = movers
    .filter((item) => item.comparisonState === 'newlyActive')
    .sort((left, right) => right.currentSpend - left.currentSpend || right.delta - left.delta);
  const existingDecliners = movers
    .filter((item) => item.comparisonState === 'existing' && item.delta < 0)
    .sort((left, right) => left.delta - right.delta);

  return {
    gainers: [...existingGainers, ...newlyActiveGainers].slice(0, 3),
    decliners: existingDecliners.slice(0, 3),
  };
}

export function formatReportMoverDelta(mover: ReportMover, currency = 'EUR') {
  if (mover.comparisonState === 'newlyActive') {
    return 'Newly active';
  }

  if (mover.comparisonState === 'inactiveNow') {
    return 'No longer active';
  }

  if (mover.metric === 'roas') {
    const currentValue = mover.currentValue ?? 0;
    const previousValue = mover.previousValue ?? 0;
    const narrative = buildComparisonNarrative('roas', currentValue, previousValue, {
      roas: mover.currentValue,
      conversions: mover.currentConversions,
    });

    if (!narrative.specialHandling && !narrative.lowSignal) {
      return `${mover.delta > 0 ? '+' : ''}${formatNumber(mover.delta, Math.abs(mover.delta) >= 10 ? 0 : 1)}%`;
    }

    return `ROAS ${formatNumber(previousValue)} to ${formatNumber(currentValue)}`;
  }

  const currentValue = mover.currentValue ?? 0;
  const previousValue = mover.previousValue ?? 0;
  const delta = percentDelta(currentValue, previousValue, 'spend');
  if (delta !== undefined) {
    return `${delta > 0 ? '+' : ''}${formatNumber(delta, Math.abs(delta) >= 10 ? 0 : 1)}%`;
  }

  return `Spend ${formatMoney(previousValue, currency)} to ${formatMoney(currentValue, currency)}`;
}

export function formatExistingMoverChange(mover: ReportMover, narrative: ComparisonNarrative | null, currency: string) {
  return mover.metric === 'roas'
    ? narrative?.detail || formatReportMoverDelta(mover, currency)
    : buildSpendComparisonNarrative(mover.currentValue ?? 0, mover.previousValue ?? 0, currency);
}
