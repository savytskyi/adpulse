import { funnelStagePalette } from '../../../lib/dataTypePalette';
import type { CoreFunnelDashboardResponse, CoreFunnelStage, CoreFunnelStageKey } from '../../../lib/types';
import { getStage, stageOrder } from './coreFunnelStages';

export const funnelViewBoxWidth = 1200;
export const funnelViewBoxHeight = 176;
const funnelMaxBarHeight = 132;
const funnelAudienceMaxBarHeight = 112;
const funnelMinBarHeight = 14;
const funnelCollapsedBarHeight = 8;
const funnelFiberCount = 48;

export const funnelStageCenters: Record<CoreFunnelStageKey, { x: number; y: number }> = {
  spend: { x: 132, y: 82 },
  intentSignals: { x: 458, y: 72 },
  audience: { x: 735, y: 91 },
  payments: { x: 1060, y: 73 },
};

const funnelSegmentPairs: Array<[CoreFunnelStageKey, CoreFunnelStageKey]> = [
  ['spend', 'intentSignals'],
  ['intentSignals', 'audience'],
  ['audience', 'payments'],
];

type FunnelStageVisual = {
  bottom: number;
  color: string;
  glowColor: string;
  height: number;
  key: CoreFunnelStageKey;
  stage: CoreFunnelStage;
  top: number;
  x: number;
};

type FunnelPointVisual = Omit<FunnelStageVisual, 'key' | 'stage'> & {
  kind: 'channel' | 'edge' | 'stage';
};

type FunnelFiberLine = {
  d: string;
  opacity: number;
  strokeWidth: number;
};

const funnelStageColorTokens = {
  spend: {
    color: `var(--adpulse-funnel-spend-color, var(--palette-ad-spend, ${funnelStagePalette.spend.color}))`,
    glowColor: `var(--adpulse-funnel-spend-glow, var(--palette-ad-spend-glow-color, ${funnelStagePalette.spend.glowColor}))`,
  },
  intentSignals: {
    color: `var(--adpulse-funnel-leads-color, var(--palette-leads, ${funnelStagePalette.leads.color}))`,
    glowColor: `var(--adpulse-funnel-leads-glow, var(--palette-leads-glow-color, ${funnelStagePalette.leads.glowColor}))`,
  },
  audience: {
    color: `var(--adpulse-funnel-audience-color, var(--palette-audience, ${funnelStagePalette.audience.color}))`,
    glowColor: `var(--adpulse-funnel-audience-glow, var(--palette-audience-glow-color, ${funnelStagePalette.audience.glowColor}))`,
  },
  payments: {
    color: `var(--adpulse-funnel-payments-color, var(--palette-sales, ${funnelStagePalette.payments.color}))`,
    glowColor: `var(--adpulse-funnel-payments-glow, var(--palette-sales-glow-color, ${funnelStagePalette.payments.glowColor}))`,
  },
} as const satisfies Record<CoreFunnelStageKey, { color: string; glowColor: string }>;

export function formatSvgNumber(value: number) {
  return Number(value.toFixed(2)).toString();
}

function getProportionalFunnelHeight(value: number, pairMax: number, maxHeight = funnelMaxBarHeight) {
  if (pairMax <= 0 || value <= 0) {
    return funnelCollapsedBarHeight;
  }

  return Math.max(funnelMinBarHeight, (value / pairMax) * maxHeight);
}

export function buildFunnelStageVisuals(response: CoreFunnelDashboardResponse) {
  const stages = stageOrder
    .map((stageKey) => getStage(response, stageKey))
    .filter((stage): stage is CoreFunnelStage => Boolean(stage));
  const spendValue = Math.max(0, getStage(response, 'spend')?.value || 0);
  const revenueValue = Math.max(0, getStage(response, 'payments')?.value || 0);
  const leadsValue = Math.max(0, getStage(response, 'intentSignals')?.value || 0);
  const audienceValue = Math.max(0, getStage(response, 'audience')?.value || 0);
  const moneyMax = Math.max(spendValue, revenueValue);
  const audienceMax = Math.max(leadsValue, audienceValue);
  const stageHeights: Partial<Record<CoreFunnelStageKey, number>> = {
    spend: getProportionalFunnelHeight(spendValue, moneyMax),
    intentSignals: getProportionalFunnelHeight(leadsValue, audienceMax, funnelAudienceMaxBarHeight),
    audience: getProportionalFunnelHeight(audienceValue, audienceMax, funnelAudienceMaxBarHeight),
    payments: getProportionalFunnelHeight(revenueValue, moneyMax),
  };

  return stages.map((stage) => {
    const center = funnelStageCenters[stage.key];
    const height = stageHeights[stage.key] || funnelCollapsedBarHeight;
    const color = funnelStageColorTokens[stage.key];

    return {
      bottom: center.y + height / 2,
      color: color.color,
      glowColor: color.glowColor,
      height,
      key: stage.key,
      stage,
      top: center.y - height / 2,
      x: center.x,
    } satisfies FunnelStageVisual;
  });
}

function buildFunnelEdgePoint(stage: FunnelStageVisual, x: number): FunnelPointVisual {
  const height = stage.height * 0.94;
  const centerY = stage.top + stage.height / 2;

  return {
    bottom: centerY + height / 2,
    color: stage.color,
    glowColor: stage.glowColor,
    height,
    kind: 'edge',
    top: centerY - height / 2,
    x,
  };
}

function buildFunnelStagePoint(stage: FunnelStageVisual): FunnelPointVisual {
  return {
    bottom: stage.bottom,
    color: stage.color,
    glowColor: stage.glowColor,
    height: stage.height,
    kind: 'stage',
    top: stage.top,
    x: stage.x,
  };
}

function buildFunnelChannelPoint(start: FunnelStageVisual, end: FunnelStageVisual): FunnelPointVisual {
  const startCenterY = start.top + start.height / 2;
  const endCenterY = end.top + end.height / 2;
  const height = Math.max(funnelMinBarHeight * 1.7, Math.min(start.height, end.height) * 0.72);
  const centerY = (startCenterY + endCenterY) / 2;

  return {
    bottom: centerY + height / 2,
    color: end.color,
    glowColor: end.glowColor,
    height,
    kind: 'channel',
    top: centerY - height / 2,
    x: (start.x + end.x) / 2,
  };
}

export function buildFunnelPoints(stages: FunnelStageVisual[]) {
  const stageByKey = new Map(stages.map((stage) => [stage.key, stage]));
  const spend = stageByKey.get('spend');
  const payments = stageByKey.get('payments');
  const points: FunnelPointVisual[] = [];

  if (spend) {
    points.push(buildFunnelEdgePoint(spend, 0), buildFunnelStagePoint(spend));
  }

  funnelSegmentPairs.forEach(([startKey, endKey]) => {
    const start = stageByKey.get(startKey);
    const end = stageByKey.get(endKey);

    if (!start || !end) {
      return;
    }

    points.push(buildFunnelChannelPoint(start, end), buildFunnelStagePoint(end));
  });

  if (payments) {
    points.push(buildFunnelEdgePoint(payments, funnelViewBoxWidth));
  }

  return points.filter((point, index) => index === 0 || point.x !== points[index - 1].x);
}

function buildFunnelCurve(points: Array<{ x: number; y: number }>, prefix: 'M' | 'L') {
  if (points.length === 0) {
    return '';
  }

  const commands = [`${prefix} ${formatSvgNumber(points[0].x)} ${formatSvgNumber(points[0].y)}`];

  for (let index = 0; index < points.length - 1; index += 1) {
    const previous = points[index - 1] || points[index];
    const current = points[index];
    const next = points[index + 1];
    const afterNext = points[index + 2] || next;
    const controlPointOne = {
      x: current.x + (next.x - previous.x) / 6,
      y: current.y + (next.y - previous.y) / 6,
    };
    const controlPointTwo = {
      x: next.x - (afterNext.x - current.x) / 6,
      y: next.y - (afterNext.y - current.y) / 6,
    };

    commands.push(
      `C ${formatSvgNumber(controlPointOne.x)} ${formatSvgNumber(controlPointOne.y)} ${formatSvgNumber(controlPointTwo.x)} ${formatSvgNumber(controlPointTwo.y)} ${formatSvgNumber(next.x)} ${formatSvgNumber(next.y)}`,
    );
  }

  return commands.join(' ');
}

export function buildFunnelRibbonPath(points: FunnelPointVisual[]) {
  const topPoints = points.map((point) => ({ x: point.x, y: point.top }));
  const bottomPoints = [...points]
    .reverse()
    .map((point) => ({ x: point.x, y: point.bottom }));

  return `${buildFunnelCurve(topPoints, 'M')} ${buildFunnelCurve(bottomPoints, 'L')} Z`;
}

export function buildFunnelBoundaryPath(points: FunnelPointVisual[], side: 'top' | 'bottom') {
  return buildFunnelCurve(points.map((point) => ({ x: point.x, y: side === 'top' ? point.top : point.bottom })), 'M');
}

export function buildFunnelFiberLines(points: FunnelPointVisual[]) {
  return Array.from({ length: funnelFiberCount + 1 }, (_, index): FunnelFiberLine => {
    const ratio = index / funnelFiberCount;
    const edgeness = Math.pow(Math.abs(ratio - 0.5) * 2, 1.6);

    return {
      d: buildFunnelCurve(points.map((point) => ({ x: point.x, y: point.top + ratio * point.height })), 'M'),
      opacity: 0.035 + edgeness * 0.5,
      strokeWidth: edgeness > 0.85 ? 2.15 : edgeness > 0.6 ? 1.08 : 0.55,
    };
  });
}

export function buildFunnelGradientStops(stages: FunnelStageVisual[], colorKey: 'color' | 'glowColor') {
  const stageByKey = new Map(stages.map((stage) => [stage.key, stage]));
  const stops: Array<{ color: string; offset: number; opacity: number }> = [];
  const addStop = (x: number, color: string, opacity: number) => {
    stops.push({ color, offset: Math.max(0, Math.min(100, (x / funnelViewBoxWidth) * 100)), opacity });
  };

  stageOrder.forEach((stageKey, index) => {
    const stage = stageByKey.get(stageKey);
    if (!stage) return;

    if (index === 0) {
      addStop(0, stage[colorKey], colorKey === 'color' ? 0.56 : 0.46);
    }

    addStop(stage.x, stage[colorKey], colorKey === 'color' ? 0.56 : 0.46);

    const nextStage = stageByKey.get(stageOrder[index + 1]);
    if (nextStage) {
      addStop((stage.x + nextStage.x) / 2, nextStage[colorKey], colorKey === 'color' ? 0.5 : 0.42);
    }

    if (index === stageOrder.length - 1) {
      addStop(funnelViewBoxWidth, stage[colorKey], colorKey === 'color' ? 0.56 : 0.46);
    }
  });

  return stops;
}

export function buildFunnelStageShadeStops(stages: FunnelStageVisual[]) {
  const stops: Array<{ offset: number; opacity: number }> = [
    { offset: 0, opacity: 0.14 },
    { offset: 100, opacity: 0.14 },
  ];

  stages.forEach((stage) => {
    const centerOffset = (stage.x / funnelViewBoxWidth) * 100;
    const shoulder = Math.max(6, Math.min(10, (stage.height / funnelMaxBarHeight) * 9));

    stops.push(
      { offset: Math.max(0, centerOffset - shoulder), opacity: 0.12 },
      { offset: centerOffset, opacity: 0.32 },
      { offset: Math.min(100, centerOffset + shoulder), opacity: 0.12 },
    );
  });

  return stops.sort((a, b) => a.offset - b.offset);
}

export function getFunnelRatioLeft(startKey: CoreFunnelStageKey, endKey: CoreFunnelStageKey) {
  return ((funnelStageCenters[startKey].x + funnelStageCenters[endKey].x) / 2 / funnelViewBoxWidth) * 100;
}
