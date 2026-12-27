type NarrativeMetric = 'roas' | 'conversions';

type NarrativeContext = {
  roas?: number | null;
  conversions?: number | null;
};

const narrativeThresholds = {
  roas: {
    nearZeroBaseline: 0.5,
    lowCurrent: 1,
    tinyAbsoluteChange: 0.3,
  },
  conversions: {
    nearZeroBaseline: 2,
    lowCurrent: 3,
    tinyAbsoluteChange: 2,
  },
} as const;

function formatNarrativeNumber(value: number) {
  return new Intl.NumberFormat('en-IE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(value) ? 0 : 1,
  }).format(value);
}

function metricLabel(metric: NarrativeMetric, capitalizeLabel: boolean) {
  const label = metric === 'roas' ? 'ROAS' : 'conversions';
  if (!capitalizeLabel || metric === 'roas') {
    return label;
  }

  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}

function buildRoasCaveat(current: number, absoluteChange: number, direction: 'up' | 'down', context: NarrativeContext) {
  if (current < narrativeThresholds.roas.lowCurrent) {
    return direction === 'up' ? 'but remains very low' : 'and remains very low';
  }

  if (context.conversions !== null && context.conversions !== undefined && context.conversions <= 2) {
    return 'though volume is still minimal';
  }

  if (absoluteChange < narrativeThresholds.roas.tinyAbsoluteChange) {
    return direction === 'up' ? 'but the lift is still small' : 'and the change is still small';
  }

  return null;
}

function buildConversionCaveat(current: number, absoluteChange: number, direction: 'up' | 'down', context: NarrativeContext) {
  if (context.roas !== null && context.roas !== undefined && context.roas < 1) {
    return direction === 'up' ? 'but efficiency is still weak' : 'and efficiency is still weak';
  }

  if (current <= narrativeThresholds.conversions.lowCurrent || absoluteChange < narrativeThresholds.conversions.tinyAbsoluteChange) {
    return direction === 'up' ? 'but volume is still minimal' : 'and volume is still minimal';
  }

  return null;
}

export function buildGuardedMetricChangeNarrative(input: {
  metric: NarrativeMetric;
  previous: number | null;
  current: number | null;
  context?: NarrativeContext;
  capitalizeLabel?: boolean;
}) {
  const { metric, previous, current, context = {}, capitalizeLabel = false } = input;

  if (previous === null || current === null || formatNarrativeNumber(previous) === formatNarrativeNumber(current)) {
    return null;
  }

  const thresholds = narrativeThresholds[metric];
  const absoluteChange = Math.abs(current - previous);
  const zeroBaseline = previous === 0;
  const nearZeroBaseline = previous > 0 && previous <= thresholds.nearZeroBaseline;
  const direction = current > previous ? 'up' : 'down';
  const currentStillLow = current <= thresholds.lowCurrent;
  const weakEfficiency = context.roas !== null && context.roas !== undefined && context.roas < 1;
  const minimalVolume = context.conversions !== null && context.conversions !== undefined && context.conversions <= 2;
  const tinyAbsoluteChange = absoluteChange < thresholds.tinyAbsoluteChange;

  if (!zeroBaseline && !nearZeroBaseline && !currentStillLow && !weakEfficiency && !minimalVolume && !tinyAbsoluteChange) {
    return null;
  }

  const label = metricLabel(metric, capitalizeLabel);
  if (metric === 'roas') {
    const base = direction === 'up'
      ? `${label} ${zeroBaseline ? 'recovered from' : 'rose from'} ${formatNarrativeNumber(previous)} to ${formatNarrativeNumber(current)}`
      : `${label} fell from ${formatNarrativeNumber(previous)} to ${formatNarrativeNumber(current)}`;
    const caveat = buildRoasCaveat(current, absoluteChange, direction, context);
    return caveat ? `${base}, ${caveat}` : base;
  }

  const base = `${label} ${direction === 'up' ? 'increased' : 'fell'} from ${formatNarrativeNumber(previous)} to ${formatNarrativeNumber(current)}`;
  const caveat = buildConversionCaveat(current, absoluteChange, direction, context);
  return caveat ? `${base}, ${caveat}` : base;
}
