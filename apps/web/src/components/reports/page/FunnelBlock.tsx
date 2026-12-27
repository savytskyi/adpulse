import { type CSSProperties, type ReactNode, useId } from 'react';
import { endSentence, formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import type { CoreFunnelDashboardResponse, CoreFunnelStage, CoreFunnelStageKey } from '../../../lib/types';
import { InfoTooltip } from '../../InfoTooltip';
import { ChartSkeleton } from '../../LoadingSkeleton';
import { getFunnelComparisonLabel } from './coreFunnelStages';
import {
  buildFunnelBoundaryPath,
  buildFunnelFiberLines,
  buildFunnelGradientStops,
  buildFunnelPoints,
  buildFunnelRibbonPath,
  buildFunnelStageShadeStops,
  buildFunnelStageVisuals,
  formatSvgNumber,
  funnelStageCenters,
  funnelViewBoxHeight,
  funnelViewBoxWidth,
  getFunnelRatioLeft,
} from './funnelGeometry';

const stageDisplayLabels: Record<CoreFunnelStageKey, string> = {
  spend: 'Ad Spend',
  intentSignals: 'Intent signals',
  audience: 'Net audience growth',
  payments: 'Net cash revenue',
};

export const stageIcons: Record<CoreFunnelStageKey, ReactNode> = {
  spend: '$',
  intentSignals: (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 18 18">
      <ellipse cx="6.5" cy="5.5" rx="2.8" ry="2.8" />
      <ellipse cx="11.5" cy="5.5" rx="2.8" ry="2.8" />
      <path d="M1 15c0-3.04 2.46-5.5 5.5-5.5h5c3.04 0 5.5 2.46 5.5 5.5H1z" />
    </svg>
  ),
  audience: (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 18 18">
      <ellipse cx="6.5" cy="5.5" rx="2.8" ry="2.8" />
      <ellipse cx="11.5" cy="5.5" rx="2.8" ry="2.8" />
      <path d="M1 15c0-3.04 2.46-5.5 5.5-5.5h5c3.04 0 5.5 2.46 5.5 5.5H1z" />
    </svg>
  ),
  payments: (
    <svg aria-hidden="true" fill="none" focusable="false" viewBox="0 0 18 18">
      <rect height="10" rx="2" stroke="currentColor" strokeWidth="1.4" width="15" x="1.5" y="4" />
      <line stroke="currentColor" strokeWidth="1.4" x1="1.5" x2="16.5" y1="7.5" y2="7.5" />
      <rect fill="currentColor" height="2" rx="0.8" width="4" x="3.5" y="9.5" />
    </svg>
  ),
};

function getFunnelStageStyle(stageKey: CoreFunnelStageKey) {
  return { '--funnel-stage-left': `${(funnelStageCenters[stageKey].x / funnelViewBoxWidth) * 100}%` } as CSSProperties;
}

function getStageLabel(stage: CoreFunnelStage) {
  return stageDisplayLabels[stage.key] || stage.label;
}

export function formatStageValue(stage: Pick<CoreFunnelStage, 'type' | 'value' | 'key'> | null, currency?: string | null) {
  if (!stage) {
    return 'n/a';
  }

  return stage.type === 'money' ? formatMoney(stage.value, currency || undefined) : formatCount(stage.value, stage.key === 'intentSignals' ? 2 : 0);
}

function formatDelta(value: number | null | undefined, precision = 1) {
  if (value === null || value === undefined) {
    return 'new';
  }

  if (value === 0) {
    return '0%';
  }

  return `${value > 0 ? '+' : ''}${formatNumber(value, precision)}%`;
}

function getDeltaTone(value: number | null | undefined) {
  if (value === null || value === undefined || value === 0) {
    return 'neutral';
  }

  return value > 0 ? 'positive' : 'negative';
}

function FunnelRatioStrip({ response }: { response: CoreFunnelDashboardResponse }) {
  const { costPerIntentSignal, netAudienceGrowthPerIntentSignal, netCashPerNetAudienceGrowth, netCashPerIntentSignal } = response.ratios;
  const money = (value: number | null | undefined) => value == null ? null : formatMoney(value, response.currency);
  const usesNetGrowth = netCashPerNetAudienceGrowth != null;
  const ratioItems = [
    {
      key: 'cost-per-signal',
      label: 'Cost per intent signal',
      left: getFunnelRatioLeft('spend', 'intentSignals'),
      value: money(costPerIntentSignal),
    },
    {
      key: 'net-growth-per-signal',
      label: 'Net growth per 100 signals',
      left: getFunnelRatioLeft('intentSignals', 'audience'),
      value: netAudienceGrowthPerIntentSignal == null ? null : formatNumber(netAudienceGrowthPerIntentSignal * 100, 1),
    },
    {
      key: 'net-cash-per-outcome',
      label: usesNetGrowth ? 'Net cash per unit of net growth' : 'Net cash per intent signal',
      left: getFunnelRatioLeft('audience', 'payments'),
      tooltip: usesNetGrowth ? 'Net cash divided by positive net audience growth for the period.' : 'Net cash divided by the mixed intent signals counted in this period.',
      value: money(usesNetGrowth ? netCashPerNetAudienceGrowth : netCashPerIntentSignal),
    },
  ];
  const visibleRatioItems = ratioItems.filter((item): item is typeof item & { value: string } => Boolean(item.value));

  if (visibleRatioItems.length === 0) {
    return null;
  }

  return (
    <div className="adpulse-funnel-ratio-strip">
      {visibleRatioItems.map((item) => {
        return (
          <div className="adpulse-funnel-ratio" key={item.key} style={{ '--funnel-ratio-left': `${item.left}%` } as CSSProperties}>
            <strong>{item.value}</strong>
            {item.tooltip ? (
              <InfoTooltip className="adpulse-funnel-ratio__label" content={item.tooltip} contentClassName="adpulse-funnel-ratio__tooltip" iconClassName="adpulse-funnel-ratio__info" label={item.label}>
                {item.label}
              </InfoTooltip>
            ) : (
              <span className="adpulse-funnel-ratio__label">{item.label}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function FunnelHero({ response }: { response: CoreFunnelDashboardResponse }) {
  const svgIdPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '') || 'adpulse-funnel';
  const visualStages = buildFunnelStageVisuals(response);
  const funnelPoints = buildFunnelPoints(visualStages);
  const funnelPath = buildFunnelRibbonPath(funnelPoints);
  const funnelTopPath = buildFunnelBoundaryPath(funnelPoints, 'top');
  const funnelBottomPath = buildFunnelBoundaryPath(funnelPoints, 'bottom');
  const funnelFibers = buildFunnelFiberLines(funnelPoints);
  const funnelFillStops = buildFunnelGradientStops(visualStages, 'color');
  const funnelGlowStops = buildFunnelGradientStops(visualStages, 'glowColor');
  const funnelStageShadeStops = buildFunnelStageShadeStops(visualStages);
  const comparisonLabel = getFunnelComparisonLabel(response);
  const depthGradientId = `${svgIdPrefix}-depth`;
  const softGlowId = `${svgIdPrefix}-soft-glow`;
  const funnelFillId = `${svgIdPrefix}-fill`;
  const funnelGlowId = `${svgIdPrefix}-glow`;
  const centerShadeId = `${svgIdPrefix}-center-shade`;
  const stageShadeId = `${svgIdPrefix}-stage-shade`;

  return (
    <div className="adpulse-funnel-hero">
      <svg aria-hidden="true" className="adpulse-funnel-hero__shape" focusable="false" preserveAspectRatio="none" viewBox={`0 0 ${funnelViewBoxWidth} ${funnelViewBoxHeight}`}>
        <defs>
          <linearGradient id={depthGradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.18" />
            <stop offset="20%" stopColor="#ffffff" stopOpacity="0.07" />
            <stop offset="44%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="67%" stopColor="#020817" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#020817" stopOpacity="0.68" />
          </linearGradient>
          <linearGradient id={centerShadeId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#010714" stopOpacity="0" />
            <stop offset="18%" stopColor="#010714" stopOpacity="0.18" />
            <stop offset="43%" stopColor="#010714" stopOpacity="0.38" />
            <stop offset="68%" stopColor="#010714" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#010714" stopOpacity="0" />
          </linearGradient>
          <filter colorInterpolationFilters="sRGB" height="260%" id={softGlowId} width="260%" x="-80%" y="-80%">
            <feGaussianBlur in="SourceGraphic" result="blur" stdDeviation="5" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient gradientUnits="userSpaceOnUse" id={funnelFillId} x1="0" x2={funnelViewBoxWidth} y1="0" y2="0">
            {funnelFillStops.map((stop, index) => (
              <stop key={index} offset={`${formatSvgNumber(stop.offset)}%`} stopColor={stop.color} stopOpacity={stop.opacity} />
            ))}
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id={funnelGlowId} x1="0" x2={funnelViewBoxWidth} y1="0" y2="0">
            {funnelGlowStops.map((stop, index) => (
              <stop key={index} offset={`${formatSvgNumber(stop.offset)}%`} stopColor={stop.color} stopOpacity={stop.opacity} />
            ))}
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id={stageShadeId} x1="0" x2={funnelViewBoxWidth} y1="0" y2="0">
            {funnelStageShadeStops.map((stop, index) => (
              <stop key={index} offset={`${formatSvgNumber(stop.offset)}%`} stopColor="#010714" stopOpacity={stop.opacity} />
            ))}
          </linearGradient>
        </defs>
        <path className="adpulse-funnel-hero__segment-shadow" d={funnelPath} />
        <path className="adpulse-funnel-hero__segment-fill" d={funnelPath} fill={`url(#${funnelFillId})`} />
        <path className="adpulse-funnel-hero__segment-depth" d={funnelPath} fill={`url(#${depthGradientId})`} />
        <path className="adpulse-funnel-hero__segment-glow" d={funnelPath} fill={`url(#${funnelGlowId})`} filter={`url(#${softGlowId})`} />
        <g className="adpulse-funnel-hero__fibers">
          {funnelFibers.map((line, index) => (
            <path d={line.d} key={index} opacity={line.opacity} stroke={`url(#${funnelFillId})`} strokeWidth={line.strokeWidth} />
          ))}
        </g>
        <path className="adpulse-funnel-hero__center-shade" d={funnelPath} fill={`url(#${centerShadeId})`} />
        <path className="adpulse-funnel-hero__stage-shade" d={funnelPath} fill={`url(#${stageShadeId})`} />
        {[funnelTopPath, funnelBottomPath].map((path, index) => (
          <g key={index}>
            <path className="adpulse-funnel-hero__edge-rim adpulse-funnel-hero__edge-rim--wide" d={path} filter={`url(#${softGlowId})`} stroke={`url(#${funnelGlowId})`} />
            <path className="adpulse-funnel-hero__edge-rim adpulse-funnel-hero__edge-rim--core" d={path} filter={`url(#${softGlowId})`} stroke={`url(#${funnelGlowId})`} />
            <path className="adpulse-funnel-hero__edge-halo adpulse-funnel-hero__edge-halo--wide" d={path} filter={`url(#${softGlowId})`} stroke={`url(#${funnelGlowId})`} />
            <path className="adpulse-funnel-hero__edge-halo adpulse-funnel-hero__edge-halo--mid" d={path} filter={`url(#${softGlowId})`} stroke={`url(#${funnelGlowId})`} />
            <path className="adpulse-funnel-hero__edge-glow" d={path} filter={`url(#${softGlowId})`} stroke={`url(#${funnelGlowId})`} />
            <path className="adpulse-funnel-hero__edge" d={path} stroke={`url(#${funnelFillId})`} />
          </g>
        ))}
      </svg>
      <div className="adpulse-funnel-hero__stages">
        {visualStages.map(({ stage }) => (
          <article className={`adpulse-funnel-stage adpulse-funnel-stage--${stage.key}`} key={stage.key} style={getFunnelStageStyle(stage.key)}>
            <span aria-hidden="true" className="adpulse-funnel-stage__icon">{stageIcons[stage.key]}</span>
            <div>
              <span className="adpulse-funnel-stage__label">{getStageLabel(stage)}</span>
              <strong>{formatStageValue(stage, response.currency)}</strong>
              <span className={`adpulse-delta adpulse-delta--${getDeltaTone(stage.changePercent)}`}>
                {stage.value === null || stage.previousValue === null ? 'n/a' : formatDelta(stage.changePercent)}
              </span>
              <span className="adpulse-funnel-stage__comparison">vs {comparisonLabel}</span>
            </div>
          </article>
        ))}
      </div>
      <FunnelRatioStrip response={response} />
    </div>
  );
}

export function FunnelBlock({
  error,
  isRangeValid = true,
  loading,
  response,
}: {
  error: string | null;
  /** The page explains an invalid range at the top, so nothing was requested. */
  isRangeValid?: boolean;
  loading: boolean;
  response: CoreFunnelDashboardResponse | null;
}) {
  return (
    <section className="adpulse-card adpulse-funnel-block">
      <div className="adpulse-section-header">
        <div>
          <h2>Core Funnel</h2>
          <p>Compare ad spend, observed intent signals, net audience growth, and net cash.</p>
        </div>
      </div>
      {!isRangeValid ? (
        <div className="adpulse-empty-panel">Choose a valid date range to see your funnel.</div>
      ) : loading ? (
        <ChartSkeleton ariaLabel="Loading core funnel" />
      ) : error ? (
        <div className="adpulse-empty-panel">Core funnel unavailable: {endSentence(error)}</div>
      ) : !response || response.stages.length === 0 ? (
        <div className="adpulse-empty-panel">Connect ad, audience, or payment sources to see your funnel.</div>
      ) : (
        <FunnelHero response={response} />
      )}
    </section>
  );
}
