import type { ResolvedAccountInterpretation } from './accountInterpretation';
import type { ConversionBreakdownSummary } from './types';
import { formatAudienceGrowthPrimaryResults } from './audienceGrowthMetrics';
import { formatCount, formatMoney, formatNumber } from './formatters';
import { comparisonNarrativeThresholds, percentDelta, type ReportMetricSummary } from './reportMetrics';

export type ReportNarrativeTone = 'urgent' | 'fix' | 'grow' | 'watch';

export interface ReportNarrativeMessage {
  tone: ReportNarrativeTone;
  title: string;
  detail: string;
}

type ComparisonNarrativeMetric = 'roas' | 'conversions' | 'instagramFollows';

export type ComparisonNarrative = {
  detail: string;
  direction: 'up' | 'down' | 'flat' | 'unknown';
  lowSignal: boolean;
  specialHandling: boolean;
};

export function lowerCaseFirst(value: string) {
  if (!value) {
    return value;
  }

  if (value.length > 1 && value[0] === value[0].toUpperCase() && value[1] === value[1].toUpperCase()) {
    return value;
  }

  return `${value.charAt(0).toLowerCase()}${value.slice(1)}`;
}

export function appendSentence(base: string, addition: string | null | undefined) {
  const trimmedAddition = addition?.trim();
  if (!trimmedAddition) {
    return base;
  }

  const trimmedBase = base.trim();
  return `${trimmedBase}${trimmedBase.endsWith('.') ? '' : '.'} ${trimmedAddition}`;
}

export function formatPrimaryResults(
  interpretation: ResolvedAccountInterpretation,
  value: number | null,
  audienceGrowthMetric?: ConversionBreakdownSummary['audienceGrowthMetric'] | null,
) {
  return formatAudienceGrowthPrimaryResults(interpretation, value, formatCount(value), audienceGrowthMetric);
}

export function formatChangeDirection(value: number) {
  return `${value >= 0 ? 'up' : 'down'} ${formatNumber(Math.abs(value), Math.abs(value) >= 10 ? 0 : 1)}%`;
}

export function buildSpendComparisonNarrative(current: number, previous: number, currency: string) {
  const delta = percentDelta(current, previous, 'spend');
  if (delta !== undefined) {
    return `Spend is ${formatChangeDirection(delta)}`;
  }

  if (current === previous) {
    return `Spend held at ${formatMoney(current, currency)}`;
  }

  return `Spend ${current > previous ? 'moved from' : 'fell from'} ${formatMoney(previous, currency)} to ${formatMoney(current, currency)}`;
}

export function buildComparisonNarrative(
  metric: ComparisonNarrativeMetric,
  current: number | null,
  previous: number | null,
  context: Pick<ReportMetricSummary, 'roas' | 'conversions' | 'instagramFollows'>,
): ComparisonNarrative {
  const label = metric === 'roas'
    ? 'ROAS'
    : metric === 'instagramFollows'
      ? 'Instagram follows'
      : 'Conversions';
  if (current === null || previous === null) {
    return {
      detail: `${label} data is unavailable.`,
      direction: 'unknown',
      lowSignal: false,
      specialHandling: false,
    };
  }

  // A change that rounds to the same displayed value would read as no change.
  if (formatNumber(current) === formatNumber(previous)) {
    return {
      detail: `${label} held at ${metric === 'roas' ? formatNumber(current, 1) : formatCount(current)}`,
      direction: 'flat',
      lowSignal: false,
      specialHandling: false,
    };
  }

  const thresholds = comparisonNarrativeThresholds[metric === 'roas' ? 'roas' : 'conversions'];
  const direction = current > previous ? 'up' : 'down';
  const zeroBaseline = previous === 0;
  const nearZeroBaseline = previous > 0 && previous <= thresholds.nearZeroBaseline;
  const tinyAbsoluteChange = Math.abs(current - previous) < thresholds.tinyAbsoluteChange;
  const primaryVolume = metric === 'instagramFollows' ? context.instagramFollows : context.conversions;
  const minimalVolume = primaryVolume !== null && primaryVolume !== undefined && primaryVolume <= 2;
  const weakEfficiency = context.roas !== null && context.roas < 1;
  const currentStillLow = metric === 'roas'
    ? current < comparisonNarrativeThresholds.roas.lowCurrent
    : current <= comparisonNarrativeThresholds.conversions.lowCurrent;
  const lowSignal = metric === 'roas'
    ? currentStillLow || minimalVolume
    : weakEfficiency || currentStillLow;
  const specialHandling = zeroBaseline || nearZeroBaseline || lowSignal;
  const delta = percentDelta(current, previous, metric);

  if (!specialHandling && !tinyAbsoluteChange && delta !== undefined) {
    return {
      detail: `${label} is ${formatChangeDirection(delta)}`,
      direction,
      lowSignal: false,
      specialHandling: false,
    };
  }

  let detail = metric === 'roas'
    ? `${label} ${direction === 'up' ? (zeroBaseline ? 'recovered from' : 'improved from') : 'fell from'} ${formatNumber(previous)} to ${formatNumber(current)}`
    : `${label} ${direction === 'up' ? 'increased from' : 'fell from'} ${formatCount(previous)} to ${formatCount(current)}`;

  if (metric === 'roas') {
    if (currentStillLow) {
      detail += direction === 'up' ? ', but remains very low' : ' and remains very low';
    } else if (minimalVolume) {
      detail += ', though volume is still minimal';
    } else if (tinyAbsoluteChange) {
      detail += direction === 'up' ? ', but the lift is still small' : ', and the change is still small';
    }
  } else if (weakEfficiency) {
    detail += direction === 'up' ? ', but efficiency is still weak' : ' and efficiency is still weak';
  } else if (currentStillLow || tinyAbsoluteChange) {
    detail += direction === 'up' ? ', but volume is still minimal' : ' and volume is still minimal';
  }

  return {
    detail,
    direction,
    lowSignal,
    specialHandling,
  };
}
