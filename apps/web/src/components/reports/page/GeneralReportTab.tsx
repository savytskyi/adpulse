import { percentChange } from '../../../lib/percentChange';
import { getStage } from './coreFunnelStages';
import { FunnelBlock } from './FunnelBlock';
import { GeneralPanel } from './GeneralPanel';
import { MetricsGrid, type CashMetrics } from './GeneralMetricsCard';
import { formatCount, formatMoney, formatNumber } from '../../../lib/formatters';
import { getCashToSpend, getPreviousCashToSpend } from '../../../services/reports/funnelImpactAlignment';
import type { ReportsPageData } from './ReportsPageContent.types';
import type { ReportMetricKey } from '../../../lib/reportsDashboard';
import type { PaybackSignal } from '../../../lib/types';

export type GeneralReportProps = Pick<ReportsPageData,
  | 'compareWithPrevious'
  | 'comparisonMode'
  | 'comparisonModeLabel'
  | 'comparisonRangeLabel'
  | 'conversionMetricCopy'
  | 'coreFunnelError'
  | 'rangeValidationMessage'
  | 'coreFunnelLoading'
  | 'coreFunnelResponse'
  | 'displayKpiMetricKeys'
  | 'displayMetricDeltas'
  | 'displaySummary'
  | 'groupedCurrentTrend'
  | 'groupedPreviousTrend'
  | 'keyMetricsCoreFunnelResponse'
  | 'keyMetricsGroupedCurrentTrend'
  | 'keyMetricsGroupedPreviousTrend'
  | 'keyMetricsIncludeComparisonTrend'
  | 'keyMetricsTrendLoading'
  | 'reportAttribution'
  | 'reportCurrency'
  | 'summaryLoading'
  | 'trendLoading'
>;

function formatPaybackPercent(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? `${formatNumber(value * 100, value >= 0.1 ? 0 : 1)}%` : 'n/a';
}

function PaybackMetricPair({ label, value }: { label: string; value: string }) {
  return (
    <div className="audience-metric-pair">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function GeneralPaybackPanel({ currency, signal }: { currency?: string | null; signal?: PaybackSignal | null }) {
  if (!signal?.metrics) {
    return null;
  }

  const delayedSignal = signal.metrics.delayedPaymentSignal;
  const delayedSignalLabel = delayedSignal
    ? `${delayedSignal.lagDays} ${delayedSignal.lagDays === 1 ? 'day' : 'days'} to ${delayedSignal.targetMetric === 'netRevenue' ? 'revenue' : 'payments'}`
    : 'No delayed signal yet';

  return (
    <GeneralPanel
      className="adpulse-general-panel--payback"
      description="Connect audience movement with first-party payments without treating it as exact ad attribution."
      title="Audience payback signal"
    >
      <article className="adpulse-general-payback-content">
        <h3>{signal.explanation}</h3>
        <p>Attribution caveat: directional only. Do not treat this as proof that ads directly caused payments unless tracking supports it.</p>
        <div className="audience-card-metric-row">
          <PaybackMetricPair label="Cost per new audience member" value={formatMoney(signal.metrics.costPerNewAudienceMember, currency || undefined)} />
          <PaybackMetricPair label="Acquisitions" value={formatCount(signal.metrics.newAudience, 0)} />
          <PaybackMetricPair label="Losses" value={formatCount(signal.metrics.audienceLoss, 0)} />
          <PaybackMetricPair label="Net audience change" value={`${(signal.metrics.netAudienceChange ?? 0) > 0 ? '+' : ''}${formatCount(signal.metrics.netAudienceChange, 0)}`} />
          <PaybackMetricPair label="Leakage (losses / acquisitions)" value={formatPaybackPercent(signal.metrics.audienceLeakageRate)} />
          <PaybackMetricPair label="Churn (losses / opening audience)" value={formatPaybackPercent(signal.metrics.audienceChurnRate)} />
          <PaybackMetricPair label="Net cash per new audience member" value={formatMoney(signal.metrics.directionalRevenuePerAudienceMember, currency || undefined)} />
          <PaybackMetricPair label="Payments" value={formatCount(signal.metrics.paymentsCount, 0)} />
          <PaybackMetricPair label="Delayed payment signal" value={delayedSignalLabel} />
        </div>
        {signal.missingData?.length > 0 ? (
          <p className="muted-text">{signal.missingData.join(' ')}</p>
        ) : null}
        {signal.caveats?.length > 0 ? <p className="muted-text">{signal.caveats[0]}</p> : null}
      </article>
    </GeneralPanel>
  );
}

export function GeneralReportTab({ props }: { props: GeneralReportProps }) {
  const coreSpendStage = getStage(props.coreFunnelResponse, 'spend');
  const coreLeadsStage = getStage(props.coreFunnelResponse, 'intentSignals');
  const coreRevenueStage = getStage(props.coreFunnelResponse, 'payments');
  const canShowCoreComparison = props.compareWithPrevious !== false && props.comparisonMode !== 'none';
  const coreSpend = typeof coreSpendStage?.value === 'number' ? coreSpendStage.value : null;
  const coreRevenue = typeof coreRevenueStage?.value === 'number' ? coreRevenueStage.value : null;
  const cashToSpend = props.coreFunnelResponse ? getCashToSpend(props.coreFunnelResponse) : null;
  const cashCoverage = props.coreFunnelResponse?.cashAvailability;
  const previousCashToSpend = getPreviousCashToSpend(props.coreFunnelResponse);
  const cashToSpendDelta = percentChange(cashToSpend, previousCashToSpend);
  // Cash gets its own cards. Revenue and ROAS stay campaign-attributed here, as in the charts and campaign rows.
  const cashMetrics: CashMetrics | null = coreRevenueStage ? {
    netCash: { value: coreRevenue, delta: canShowCoreComparison ? coreRevenueStage.changePercent ?? undefined : undefined },
    cashToSpend: { value: cashToSpend, delta: canShowCoreComparison ? cashToSpendDelta : undefined },
  } : null;
  const displaySummary = {
    ...(props.displaySummary || {}),
    ...(coreSpend !== null ? { spend: coreSpend } : {}),
  };
  const displayMetricDeltas = {
    ...(props.displayMetricDeltas || {}),
    ...(canShowCoreComparison && coreSpendStage ? { spend: coreSpendStage.changePercent ?? undefined } : {}),
  };
  const reportCurrency = props.coreFunnelResponse?.currency || props.reportCurrency;
  const comparisonLabel = props.comparisonRangeLabel || props.comparisonModeLabel;
  const coreMetricsLoading = Boolean(props.coreFunnelLoading && !props.coreFunnelResponse);
  const reportMetricsLoading = Boolean(props.summaryLoading || props.trendLoading || props.keyMetricsTrendLoading);

  return (
    <div className="adpulse-general-report-stack">
      <FunnelBlock
        error={props.coreFunnelError}
        isRangeValid={!props.rangeValidationMessage}
        loading={props.coreFunnelLoading}
        response={props.coreFunnelResponse}
      />
      <GeneralPaybackPanel currency={reportCurrency} signal={props.coreFunnelResponse?.paybackSignal} />
      <GeneralPanel
        className="adpulse-general-panel--metrics"
        description="Use these totals to confirm the report before drilling into campaigns."
        title="Key metrics"
      >
        {cashCoverage?.current.state === 'partial' ? <p className="muted-text">Net cash includes measured movements only. Coverage is partial.</p> : null}
        <MetricsGrid
          attribution={props.reportAttribution}
          cashMetrics={cashMetrics}
          comparisonModeLabel={comparisonLabel}
          coreMetricsLoading={coreMetricsLoading}
          coreFunnelResponse={props.coreFunnelResponse}
          displayKpiMetricKeys={(props.displayKpiMetricKeys || []) as ReportMetricKey[]}
          displayMetricDeltas={displayMetricDeltas}
          displaySummary={displaySummary}
          groupedCurrentTrend={props.keyMetricsGroupedCurrentTrend || props.groupedCurrentTrend || []}
          groupedPreviousTrend={props.keyMetricsGroupedPreviousTrend || props.groupedPreviousTrend || []}
          includeComparisonTrend={props.keyMetricsIncludeComparisonTrend ?? true}
          leadMetric={coreLeadsStage ? { value: coreLeadsStage.value, delta: canShowCoreComparison ? coreLeadsStage.changePercent ?? undefined : undefined } : null}
          leadMetricLoading={coreMetricsLoading}
          metricLabelOverrides={props.conversionMetricCopy}
          reportMetricsLoading={reportMetricsLoading}
          reportCurrency={reportCurrency}
          trendCoreFunnelResponse={props.keyMetricsCoreFunnelResponse || props.coreFunnelResponse}
        />
      </GeneralPanel>
    </div>
  );
}
