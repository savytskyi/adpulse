import { percentChange } from '../../../lib/percentChange';
import type { IconType } from 'react-icons';
import { LuBadgeCheck, LuBadgeDollarSign, LuChartNoAxesCombined, LuCircleDollarSign, LuCreditCard, LuUserMinus, LuUserPlus, LuUsersRound, LuWalletCards } from 'react-icons/lu';
import { InfoTooltip } from '../../InfoTooltip';
import { formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import type { CoreFunnelDashboardResponse, DomainRatingReportResponse } from '../../../lib/types';
import { buildAudienceCalculationMetrics, getAudienceCalculationCopy, getAudienceUnavailableDetail, readAudienceMovement } from '../../../services/reports/funnelAudienceCalculation';
import type { BusinessMetricDeltas } from '../../../services/reports/funnelImpactAlignment';
import type { AudienceCalculationMode, FunnelImpactTotals } from '../../../services/reports/funnelImpactModels';
import type { ReportsPageData } from './ReportsPageContent.types';

export function formatBusinessValue(kind: 'currency' | 'number' | 'roas', value: number | null | undefined, currency?: string | null) {
  const safeValue = value ?? null;

  if (kind === 'currency') {
    return formatMoney(safeValue, currency || undefined);
  }

  if (kind === 'roas') {
    return safeValue === null ? 'n/a' : `${formatNumber(safeValue, 2)}x`;
  }

  return formatCount(safeValue, 0);
}

function formatDomainRating(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'n/a';
  }

  return formatNumber(value, Number.isInteger(value) ? 0 : 1);
}

function formatDomainRatingDate(value: string) {
  return new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium' }).format(new Date(`${value}T00:00:00`));
}

function formatDomainRatingChange(change: DomainRatingReportResponse['change']) {
  if (!change) {
    return 'First reading saved';
  }

  if (change.absolute === 0) {
    return `No change since ${formatDomainRatingDate(change.fromDate)}`;
  }

  return `${change.absolute > 0 ? '+' : ''}${formatNumber(change.absolute, 1)} DR since ${formatDomainRatingDate(change.fromDate)}`;
}

export type BusinessMetricTone = 'blue' | 'orange' | 'purple' | 'green' | 'pink';
export type BusinessMetricDeltaDirection = 'higher_is_better' | 'lower_is_better' | 'directional';
type BusinessMetricDefinition = {
  comparisonDelta?: number;
  detail: string;
  direction: BusinessMetricDeltaDirection;
  icon: IconType;
  key: string;
  label: string;
  labelTooltip?: string;
  loading?: boolean;
  tone: BusinessMetricTone;
  trendValues?: Array<number | null | undefined>;
  useTrendFallback?: boolean;
  value: string;
  values: Array<number | null | undefined>;
};
type BusinessMetricLoadingState = Partial<Record<'coreFunnel' | 'payments' | 'signals', boolean>>;

export type BusinessImpactDailyRow = {
  cashMeasured?: boolean;
  movementStatus?: NonNullable<ReportsPageData['funnelImpactResponse']>['totals']['movementStatus'];
  audienceLoss?: number | null;
  netAudienceChange?: number | null;
  netRevenue?: number | null;
  newAudience?: number | null;
  paymentsCount?: number | null;
  spend?: number | null;
  uniquePayers?: number | null;
};

export type BusinessMetricChange = {
  direction: BusinessMetricDeltaDirection;
  label: string;
  value: number;
};

function getFiniteBusinessValues(values: Array<number | null | undefined>) {
  return values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
}

function divideOrNull(numerator: number | null | undefined, denominator: number | null | undefined) {
  return typeof numerator === 'number' && typeof denominator === 'number' && Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0
    ? numerator / denominator
    : null;
}

function getAudienceCostTooltip(mode: AudienceCalculationMode) {
  if (mode === 'net_growth') {
    return 'Selected ad spend divided by net audience growth in this date range, after subtracting unfollows or leaves. This ratio describes net audience growth.';
  }

  return 'Selected ad spend divided by new follows or joins in this date range. Uses gross acquisitions before subtracting unfollows and leaves.';
}

const cashToSpendTooltip = 'Net cash received from every payment divided by selected ad spend. It includes sales that no campaign is credited with, so it is not attributed ROAS.';
const costPerPayerTooltip = 'Ad spend divided by distinct payers when every payment has a known payer. This is a directional workspace ratio.';

function buildBusinessTrendDelta(values: Array<number | null | undefined>) {
  const finiteValues = getFiniteBusinessValues(values);
  if (finiteValues.length < 2) {
    return undefined;
  }

  const splitIndex = Math.max(1, Math.floor(finiteValues.length / 2));
  const previousValues = finiteValues.slice(0, splitIndex);
  const currentValues = finiteValues.slice(splitIndex);
  if (currentValues.length === 0) {
    return undefined;
  }

  const previous = previousValues.reduce((sum, value) => sum + value, 0);
  const current = currentValues.reduce((sum, value) => sum + value, 0);
  return percentChange(current, previous);
}

function buildSmoothBusinessSparklinePath(points: Array<{ x: number; y: number }>) {
  return points.reduce((path, point, index) => {
    if (index === 0) {
      return `M ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
    }

    const previous = points[index - 1];
    const controlX = previous.x + (point.x - previous.x) / 2;
    return `${path} C ${controlX.toFixed(1)} ${previous.y.toFixed(1)}, ${controlX.toFixed(1)} ${point.y.toFixed(1)}, ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  }, '');
}

export function resolveBusinessMetricChange({
  comparisonDelta,
  comparisonLabel,
  direction,
  useTrendFallback = true,
  values,
}: {
  comparisonDelta?: number;
  comparisonLabel: string;
  direction: BusinessMetricDeltaDirection;
  useTrendFallback?: boolean;
  values: Array<number | null | undefined>;
}): BusinessMetricChange | null {
  if (typeof comparisonDelta === 'number' && Number.isFinite(comparisonDelta)) {
    return { direction, label: `vs ${comparisonLabel}`, value: comparisonDelta };
  }

  if (!useTrendFallback) {
    return null;
  }

  const trendDelta = buildBusinessTrendDelta(values);
  return typeof trendDelta === 'number' && Number.isFinite(trendDelta)
    ? { direction, label: 'period trend', value: trendDelta }
    : null;
}

function getBusinessMetricDeltaTone(value: number, direction: BusinessMetricDeltaDirection) {
  if (value === 0 || direction === 'directional') {
    return 'neutral';
  }

  if (direction === 'lower_is_better') {
    return value < 0 ? 'positive' : 'negative';
  }

  return value > 0 ? 'positive' : 'negative';
}

export function BusinessMetricDelta({ change }: { change: BusinessMetricChange | null }) {
  if (!change) {
    return null;
  }

  const tone = getBusinessMetricDeltaTone(change.value, change.direction);
  return (
    <span className={`business-metric-delta business-metric-delta--${tone}`}>
      <span>{change.value > 0 ? '+' : ''}{formatNumber(change.value, 1)}%</span>
      <em>{change.label}</em>
    </span>
  );
}

export function BusinessMiniSparkline({ fullBleed = false, tone, values }: { fullBleed?: boolean; tone: BusinessMetricTone; values: Array<number | null | undefined> }) {
  const finiteValues = getFiniteBusinessValues(values);
  if (finiteValues.length < 2) {
    return null;
  }

  const width = 180;
  const height = 82;
  const horizontalPadding = fullBleed ? 0 : 8;
  const topPadding = fullBleed ? height * 0.6 : 8;
  const bottomPadding = 8;
  const minValue = Math.min(...finiteValues);
  const maxValue = Math.max(...finiteValues);
  const range = maxValue - minValue || 1;
  const chartHeight = height - topPadding - bottomPadding;
  const points = values.map((value, index) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return null;
    }

    return {
      x: horizontalPadding + (index / Math.max(values.length - 1, 1)) * (width - horizontalPadding * 2),
      y: height - bottomPadding - ((value - minValue) / range) * chartHeight,
    };
  }).filter((point): point is { x: number; y: number } => point !== null);

  if (points.length < 2) {
    return null;
  }

  const linePath = buildSmoothBusinessSparklinePath(points);
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const baseline = height - bottomPadding;
  const areaPath = `${linePath} L ${lastPoint.x.toFixed(1)} ${baseline} L ${firstPoint.x.toFixed(1)} ${baseline} Z`;

  return (
    <svg aria-hidden="true" className={`business-mini-sparkline business-mini-sparkline--${tone}`} focusable="false" preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`}>
      <path className="business-mini-sparkline__fill" d={areaPath} />
      <path className="business-mini-sparkline__glow" d={linePath} />
      <path className="business-mini-sparkline__line" d={linePath} />
    </svg>
  );
}

export function BusinessHeroMetricStrip({
  audienceCalculationMode,
  comparisonLabel,
  comparisonTotals,
  coreFunnelResponse,
  trendCoreFunnelResponse,
  currency,
  daily,
  displayMetricDeltas,
  hasAudienceData,
  hasPaymentsData,
  hasSignalsData,
  loadingSources = {},
  totals,
  trendDaily,
}: {
  audienceCalculationMode: AudienceCalculationMode;
  comparisonLabel: string;
  comparisonTotals?: FunnelImpactTotals | null;
  coreFunnelResponse?: CoreFunnelDashboardResponse | null;
  trendCoreFunnelResponse?: CoreFunnelDashboardResponse | null;
  currency?: string | null;
  daily: BusinessImpactDailyRow[];
  displayMetricDeltas: BusinessMetricDeltas;
  hasAudienceData: boolean;
  hasPaymentsData: boolean;
  hasSignalsData: boolean;
  loadingSources?: BusinessMetricLoadingState;
  totals: NonNullable<ReportsPageData['funnelImpactResponse']>['totals'];
  trendDaily?: BusinessImpactDailyRow[];
}) {
  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const sparklineDaily = trendDaily && trendDaily.length > 0 ? trendDaily : daily;
  const audienceKey = audienceCalculationMode === 'net_growth' ? 'netAudienceChange' : 'newAudience';
  const audienceMetricValue = hasAudienceData ? readAudienceMovement(totals, audienceKey) : null;
  const comparisonAudienceMetricValue = comparisonTotals ? readAudienceMovement(comparisonTotals, audienceKey) : null;
  const audienceMetricValues = daily.map((row) => hasAudienceData ? readAudienceMovement(row, audienceKey) : null);
  const audienceMetricTrendValues = sparklineDaily.map((row) => hasAudienceData ? readAudienceMovement(row, audienceKey) : null);
  const cashComparable = (totals.cashAvailability?.data ?? 'available') === 'available'
    && (comparisonTotals?.cashAvailability?.data ?? 'available') === 'available';
  const cashIncomplete = totals.cashAvailability && totals.cashAvailability.data !== 'available';
  const currencyMatchedFunnel = !currency || currency === coreFunnelResponse?.currency ? coreFunnelResponse : null;
  const netCashPerIntentSignal = currencyMatchedFunnel?.ratios.netCashPerIntentSignal;
  const trendFunnel = !currency || currency === trendCoreFunnelResponse?.currency
    ? trendCoreFunnelResponse ?? currencyMatchedFunnel : currencyMatchedFunnel;
  const trendPoints = sparklineDaily.length > daily.length
    ? [...(trendFunnel?.comparisonTimeseries ?? []), ...(trendFunnel?.timeseries ?? [])]
    : trendFunnel?.timeseries ?? [];
  const metrics: BusinessMetricDefinition[] = [
    {
      key: 'spend',
      icon: LuWalletCards,
      label: 'Total Spend',
      tone: 'blue' as const,
      value: formatBusinessValue('currency', hasSignalsData ? totals.spend : null, currency),
      comparisonDelta: displayMetricDeltas.spend ?? percentChange(hasSignalsData ? totals.spend : null, comparisonTotals?.spend),
      detail: 'Spend across included ad sources.',
      direction: 'lower_is_better' as const,
      loading: loadingSources.signals,
      trendValues: sparklineDaily.map((row) => (hasSignalsData ? row.spend : null)),
      values: daily.map((row) => (hasSignalsData ? row.spend : null)),
    },
    {
      key: 'net-received',
      icon: LuCircleDollarSign,
      label: 'Net Received',
      tone: 'orange' as const,
      value: formatBusinessValue('currency', hasPaymentsData ? totals.netRevenue : null, currency),
      comparisonDelta: cashComparable ? displayMetricDeltas.netCash ?? percentChange(hasPaymentsData ? totals.netRevenue : null, comparisonTotals?.netRevenue) : undefined,
      detail: cashIncomplete ? (hasPaymentsData ? 'Partial coverage. Net received includes measured cash only.' : 'Cash measurement is unavailable for this period.') : 'First-party revenue after refunds.',
      direction: 'higher_is_better' as const,
      loading: loadingSources.payments,
      useTrendFallback: !cashIncomplete,
      trendValues: sparklineDaily.map((row) => (hasPaymentsData && row.cashMeasured !== false ? row.netRevenue : null)),
      values: daily.map((row) => (hasPaymentsData && row.cashMeasured !== false ? row.netRevenue : null)),
    },
    {
      key: 'net-cash-per-intent-signal',
      icon: LuBadgeDollarSign,
      label: 'Net cash per intent signal',
      tone: 'pink' as const,
      value: formatBusinessValue('currency', hasPaymentsData ? netCashPerIntentSignal : null, currency),
      detail: 'Net cash divided by observed clicks, ad conversions, profile visits and bot starts.',
      direction: 'higher_is_better' as const,
      loading: loadingSources.payments || loadingSources.coreFunnel,
      values: currencyMatchedFunnel?.timeseries.map((point) => point.netCashPerIntentSignal) ?? [],
      trendValues: trendPoints.map((point) => point.netCashPerIntentSignal),
    },
    {
      key: 'cash-to-spend',
      icon: LuChartNoAxesCombined,
      label: 'Cash-to-spend ratio',
      labelTooltip: cashToSpendTooltip,
      tone: 'purple' as const,
      value: formatBusinessValue('roas', hasSignalsData && hasPaymentsData ? totals.cashToSpend : null, currency),
      comparisonDelta: cashComparable ? displayMetricDeltas.cashToSpend ?? percentChange(hasSignalsData && hasPaymentsData ? totals.cashToSpend : null, comparisonTotals?.cashToSpend) : undefined,
      detail: cashIncomplete ? 'Cash-to-spend requires verified cash coverage.' : totals.cashToSpend === null && (totals.spend === null || totals.isSpendPartial || totals.spend > 0) ? (totals.spend === null || totals.isSpendPartial ? 'Not available, because ad spend is missing for some accounts.' : 'Not available with an ad filter, because cash covers every campaign.') : 'Net received divided by spend.',
      direction: 'higher_is_better' as const,
      loading: loadingSources.signals || loadingSources.payments,
      trendValues: (comparisonTotals?.cashToSpend === null ? daily : sparklineDaily).map((row) => (hasSignalsData && hasPaymentsData && totals.cashToSpend !== null && row.cashMeasured !== false ? divideOrNull(row.netRevenue, row.spend) : null)),
      values: daily.map((row) => (hasSignalsData && hasPaymentsData && totals.cashToSpend !== null && row.cashMeasured !== false ? divideOrNull(row.netRevenue, row.spend) : null)),
    },
    {
      key: 'new-audience',
      icon: LuUsersRound,
      label: audienceCalculationCopy.chartLabel,
      tone: 'green' as const,
      value: formatBusinessValue('number', audienceMetricValue, currency),
      comparisonDelta: percentChange(audienceMetricValue, comparisonAudienceMetricValue),
      detail: audienceCalculationCopy.helper,
      direction: 'higher_is_better' as const,
      loading: loadingSources.signals,
      trendValues: audienceMetricTrendValues,
      values: audienceMetricValues,
    },
  ];

  return (
    <div className="business-hero-metric-strip">
      {metrics.map((metric) => {
        const change = resolveBusinessMetricChange({
          comparisonDelta: metric.comparisonDelta,
          comparisonLabel,
          direction: metric.direction,
          useTrendFallback: metric.useTrendFallback,
          values: metric.values,
        });

        const MetricIcon = metric.icon;

        if (metric.loading) {
          return <BusinessMetricSkeletonCard icon={MetricIcon} key={metric.key} label={metric.label} showSparkline tone={metric.tone} />;
        }

        return (
          <article className={`business-metric-card business-metric-card--hero business-metric-card--${metric.tone}${metric.labelTooltip ? ' business-metric-card--has-tooltip' : ''}`} key={metric.key}>
            <div className="business-metric-card__heading">
              <span aria-hidden="true" className="business-metric-card__icon"><MetricIcon /></span>
              {metric.labelTooltip ? (
                <InfoTooltip className="business-metric-card__label" content={metric.labelTooltip} label={metric.label}>
                  {metric.label}
                </InfoTooltip>
              ) : (
                <span className="business-metric-card__label">{metric.label}</span>
              )}
            </div>
            <strong>{metric.value}</strong>
            {change ? <BusinessMetricDelta change={change} /> : <p>{metric.detail}</p>}
            <BusinessMiniSparkline fullBleed tone={metric.tone} values={metric.trendValues && metric.trendValues.length > 0 ? metric.trendValues : metric.values} />
          </article>
        );
      })}
    </div>
  );
}

export function SecondaryMetricGrid({
  audienceCalculationMode,
  comparisonLabel,
  comparisonTotals,
  currency,
  daily,
  domainRatingError,
  domainRatingLoading,
  domainRatingResponse,
  hasAudienceData,
  hasPaymentsData,
  hasSignalsData,
  loadingSources = {},
  totals,
  trendDaily,
}: {
  audienceCalculationMode: AudienceCalculationMode;
  comparisonLabel: string;
  comparisonTotals?: FunnelImpactTotals | null;
  currency?: string | null;
  daily: BusinessImpactDailyRow[];
  domainRatingError?: string | null;
  domainRatingLoading?: boolean;
  domainRatingResponse?: DomainRatingReportResponse | null;
  hasAudienceData: boolean;
  hasPaymentsData: boolean;
  hasSignalsData: boolean;
  loadingSources?: BusinessMetricLoadingState;
  totals: NonNullable<ReportsPageData['funnelImpactResponse']>['totals'];
  trendDaily?: BusinessImpactDailyRow[];
}) {
  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const hasWholeSpend = hasSignalsData && !totals.isSpendPartial;
  const sparklineDaily = trendDaily && trendDaily.length > 0 ? trendDaily : daily;
  const audienceMetrics = buildAudienceCalculationMetrics(totals, audienceCalculationMode);
  const comparisonAudienceMetrics = comparisonTotals ? buildAudienceCalculationMetrics(comparisonTotals, audienceCalculationMode) : null;
  const costPerAudienceValue = hasAudienceData ? audienceMetrics.costPerAudienceMember : null;
  const costPerPayerValue = hasSignalsData && hasPaymentsData ? totals.costPerPayer : null;
  const newAudienceValue = hasAudienceData ? totals.newAudience : null;
  const audienceLossValue = hasAudienceData ? totals.audienceLoss : null;
  const payerBasis = totals.uniquePayers !== undefined ? 'Uses distinct identified payers.' : 'Requires a complete count of distinct identified payers.';
  const audienceRatioDetail = audienceMetrics.audienceDenominator > 0
    ? `Audience calculation: ${audienceCalculationCopy.modeLabel}. ${audienceCalculationCopy.helper} Directional only, not attribution.`
    : getAudienceUnavailableDetail(totals, audienceCalculationMode);
  const metrics: BusinessMetricDefinition[] = [
    {
      key: 'cost-per-audience',
      icon: LuBadgeDollarSign,
      label: audienceCalculationCopy.costLabel,
      labelTooltip: getAudienceCostTooltip(audienceCalculationMode),
      tone: 'blue' as const,
      value: formatBusinessValue('currency', costPerAudienceValue, currency),
      comparisonDelta: percentChange(costPerAudienceValue, comparisonAudienceMetrics?.costPerAudienceMember),
      detail: audienceMetrics.audienceDenominator > 0 ? `Based on ${audienceCalculationCopy.modeLabel.toLowerCase()}.` : audienceRatioDetail,
      direction: 'lower_is_better' as const,
      loading: loadingSources.signals,
      trendValues: sparklineDaily.map((row) => {
        const denominator = readAudienceMovement(row, audienceCalculationMode === 'net_growth' ? 'netAudienceChange' : 'newAudience');
        return hasWholeSpend && hasAudienceData && totals.spendMatchesAudience !== false ? divideOrNull(row.spend, denominator) : null;
      }),
      values: daily.map((row) => {
        const denominator = readAudienceMovement(row, audienceCalculationMode === 'net_growth' ? 'netAudienceChange' : 'newAudience');
        return hasWholeSpend && hasAudienceData && totals.spendMatchesAudience !== false ? divideOrNull(row.spend, denominator) : null;
      }),
    },
    {
      key: 'cost-per-payer',
      icon: LuCreditCard,
      label: 'Blended cost per payer',
      labelTooltip: costPerPayerTooltip,
      tone: 'green' as const,
      value: formatBusinessValue('currency', costPerPayerValue, currency),
      comparisonDelta: percentChange(costPerPayerValue, comparisonTotals?.costPerPayer),
      detail: payerBasis,
      direction: 'lower_is_better' as const,
      loading: loadingSources.signals || loadingSources.payments,
      trendValues: (comparisonTotals?.costPerPayer === null ? daily : sparklineDaily).map((row) => (hasWholeSpend && hasPaymentsData && totals.costPerPayer !== null && row.cashMeasured !== false ? divideOrNull(row.spend, row.uniquePayers) : null)),
      values: daily.map((row) => (hasWholeSpend && hasPaymentsData && totals.costPerPayer !== null && row.cashMeasured !== false ? divideOrNull(row.spend, row.uniquePayers) : null)),
    },
    // The first row already shows new audience, unless it shows the net change.
    ...(audienceCalculationMode === 'net_growth' ? [{
      key: 'new-audience-secondary',
      icon: LuUserPlus,
      label: 'New Audience',
      tone: 'orange' as const,
      value: formatBusinessValue('number', newAudienceValue, currency),
      comparisonDelta: percentChange(newAudienceValue, comparisonTotals ? readAudienceMovement(comparisonTotals, 'newAudience') : null),
      detail: totals.movementStatus === 'inferred' ? 'Includes gains inferred from net movement.' : 'Gross follows or joins.',
      direction: 'higher_is_better' as const,
      loading: loadingSources.signals,
      trendValues: sparklineDaily.map((row) => (hasAudienceData ? readAudienceMovement(row, 'newAudience') : null)),
      values: daily.map((row) => (hasAudienceData ? readAudienceMovement(row, 'newAudience') : null)),
    }] : []),
    {
      key: 'audience-loss-secondary',
      icon: LuUserMinus,
      label: 'Audience Loss',
      tone: 'pink' as const,
      value: formatBusinessValue('number', audienceLossValue, currency),
      comparisonDelta: percentChange(audienceLossValue, comparisonTotals ? readAudienceMovement(comparisonTotals, 'audienceLoss') : null),
      detail: totals.movementStatus === 'inferred' ? 'Includes losses inferred from net movement.' : 'Gross unfollows or leaves.',
      direction: 'lower_is_better' as const,
      loading: loadingSources.signals,
      trendValues: sparklineDaily.map((row) => (hasAudienceData ? readAudienceMovement(row, 'audienceLoss') : null)),
      values: daily.map((row) => (hasAudienceData ? readAudienceMovement(row, 'audienceLoss') : null)),
    },
  ];

  return (
    <div className="business-secondary-metric-grid">
      {metrics.map((metric) => {
        const change = resolveBusinessMetricChange({
          comparisonDelta: metric.comparisonDelta,
          comparisonLabel,
          direction: metric.direction,
          useTrendFallback: false,
          values: metric.values,
        });
        const MetricIcon = metric.icon;

        if (metric.loading) {
          return <BusinessMetricSkeletonCard icon={MetricIcon} key={metric.key} label={metric.label} secondary tone={metric.tone} />;
        }

        return (
          <article className={`business-metric-card business-metric-card--secondary business-metric-card--${metric.tone}${metric.labelTooltip ? ' business-metric-card--has-tooltip' : ''}`} key={metric.key}>
            <div className="business-metric-card__heading">
              <span aria-hidden="true" className="business-metric-card__icon"><MetricIcon /></span>
              {metric.labelTooltip ? (
                <InfoTooltip className="business-metric-card__label" content={metric.labelTooltip} label={metric.label}>
                  {metric.label}
                </InfoTooltip>
              ) : (
                <span className="business-metric-card__label">{metric.label}</span>
              )}
            </div>
            <strong>{metric.value}</strong>
            {change ? <BusinessMetricDelta change={change} /> : <p>{metric.detail}</p>}
            <BusinessMiniSparkline fullBleed tone={metric.tone} values={metric.trendValues && metric.trendValues.length > 0 ? metric.trendValues : metric.values} />
          </article>
        );
      })}
      <DomainRatingMetricCard error={domainRatingError} loading={domainRatingLoading} response={domainRatingResponse} />
    </div>
  );
}

function DomainRatingMetricCard({
  error,
  loading,
  response,
}: {
  error?: string | null;
  loading?: boolean;
  response?: DomainRatingReportResponse | null;
}) {
  if (!loading && !error && !response?.configured) {
    return null;
  }

  const ratingValues = response?.points.map((point) => point.rating) || [];
  const sparklineValues = ratingValues.length === 1 ? [ratingValues[0], ratingValues[0]] : ratingValues;
  const latestRating = response?.latest?.rating ?? null;
  const hasLatestRating = response?.latest !== null && response?.latest !== undefined;
  const change = response?.change;
  const changeTone = change?.direction === 'up' ? 'positive' : change?.direction === 'down' ? 'negative' : 'neutral';

  if (loading) {
    return <BusinessMetricSkeletonCard icon={LuBadgeCheck} label="Domain Rating" secondary tone="purple" />;
  }

  return (
    <article className="business-metric-card business-metric-card--secondary business-metric-card--purple" key="domain-rating">
      <div className="business-metric-card__heading">
        <span aria-hidden="true" className="business-metric-card__icon"><LuBadgeCheck /></span>
        <span className="business-metric-card__label">Domain Rating</span>
      </div>
      <strong>{formatDomainRating(latestRating)}</strong>
      {error ? (
        <p className="error-text">Domain rating unavailable: {error}</p>
      ) : (
        <span className={`business-metric-delta business-metric-delta--${changeTone}`}>
          <span>{hasLatestRating ? formatDomainRatingChange(change || null) : 'Waiting for first Ahrefs reading'}</span>
        </span>
      )}
      <p>{response?.target ? `Ahrefs rating for ${response.target}` : 'Add a workspace domain to track Ahrefs Domain Rating.'}</p>
      <BusinessMiniSparkline fullBleed tone="purple" values={sparklineValues} />
    </article>
  );
}

const businessHeroSkeletonTones: BusinessMetricTone[] = ['blue', 'orange', 'pink', 'purple', 'green'];
const businessSecondarySkeletonTones: BusinessMetricTone[] = ['blue', 'green', 'orange', 'pink'];

function BusinessMetricSkeletonCard({ icon: MetricIcon, label, secondary = false, showSparkline = secondary, tone }: { icon?: IconType; label?: string; secondary?: boolean; showSparkline?: boolean; tone: BusinessMetricTone }) {
  return (
    <article aria-busy="true" aria-hidden={label ? undefined : true} className={`business-metric-card business-metric-card--${secondary ? 'secondary' : 'hero'} business-metric-card--${tone} business-metric-card--skeleton`}>
      <div className="business-metric-card__heading">
        <span aria-hidden="true" className={`business-metric-card__icon${MetricIcon ? '' : ' business-skeleton-icon'}`}>{MetricIcon ? <MetricIcon /> : null}</span>
        {label ? <span className="business-metric-card__label">{label}</span> : <span className="loading-skeleton loading-skeleton--label" />}
      </div>
      <div className="loading-skeleton loading-skeleton--value" />
      <div className="loading-skeleton loading-skeleton--line" />
      <div className="loading-skeleton loading-skeleton--line loading-skeleton--line-medium" />
      {showSparkline ? <div className="loading-skeleton loading-skeleton--business-sparkline" /> : null}
    </article>
  );
}

function BusinessHeroMetricStripSkeleton() {
  return (
    <div aria-hidden="true" className="business-hero-metric-strip business-impact-skeleton">
      {businessHeroSkeletonTones.map((tone) => <BusinessMetricSkeletonCard key={tone} showSparkline tone={tone} />)}
    </div>
  );
}

export function BusinessSecondaryMetricGridSkeleton() {
  return (
    <div aria-hidden="true" className="business-secondary-metric-grid business-impact-secondary-skeleton">
      {businessSecondarySkeletonTones.map((tone) => <BusinessMetricSkeletonCard key={tone} secondary tone={tone} />)}
    </div>
  );
}

export function BusinessImpactLoadingSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading business impact" className="business-impact-card-grid business-impact-loading-skeleton" role="status">
      <BusinessHeroMetricStripSkeleton />
      <BusinessSecondaryMetricGridSkeleton />
    </div>
  );
}
