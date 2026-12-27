import { ReportSectionState as SectionState } from '../ReportSectionState';
import type { AudienceCalculationMode } from '../../../services/reports/funnelImpactModels';
import type { ReportsPageData } from './ReportsPageContent.types';
import { BusinessHeroMetricStrip, BusinessImpactLoadingSkeleton, SecondaryMetricGrid } from './BusinessMetricCards';

/** `trendCoreFunnelResponse` comes from the Business tab, which picks the right period for the trend. */
export type BusinessImpactProps = { trendCoreFunnelResponse: ReportsPageData['coreFunnelResponse'] } & Pick<ReportsPageData,
  | 'audienceCalculationMode'
  | 'comparisonModeLabel'
  | 'coreFunnelLoading'
  | 'coreFunnelResponse'
  | 'displayMetricDeltas'
  | 'domainRatingError'
  | 'domainRatingLoading'
  | 'domainRatingResponse'
  | 'funnelImpactLoading'
  | 'funnelImpactPaymentsResponse'
  | 'funnelImpactResponse'
  | 'funnelImpactSignalsResponse'
  | 'reportCurrency'
>;

export function BusinessImpactSection({ props }: { props: BusinessImpactProps }) {
  const response = props.funnelImpactResponse;
  const currency = response?.currency ?? props.funnelImpactPaymentsResponse?.currency ?? props.reportCurrency;
  const hasSignalsData = Boolean(props.funnelImpactSignalsResponse);
  const hasPaymentsData = Boolean(props.funnelImpactPaymentsResponse?.summary) && props.funnelImpactPaymentsResponse?.availability?.data !== 'unavailable';
  const hasAudienceData = Boolean(response?.dataQuality.hasAudience);
  const audienceCalculationMode = (props.audienceCalculationMode || 'new_audience') as AudienceCalculationMode;
  const comparisonLabel = props.comparisonModeLabel || 'previous period';
  const isLoading = Boolean(!response && props.funnelImpactLoading);
  const comparisonTotals = response?.comparison?.totals || null;
  const trendDaily = response?.trendDaily && response.trendDaily.length > 0 ? response.trendDaily : response?.daily;
  const loadingSources = {
    coreFunnel: Boolean(props.coreFunnelLoading && !props.coreFunnelResponse),
    payments: Boolean(props.funnelImpactLoading && !props.funnelImpactPaymentsResponse),
    signals: Boolean(props.funnelImpactLoading && !props.funnelImpactSignalsResponse),
  };

  const cardGrid = isLoading ? (
    <BusinessImpactLoadingSkeleton />
  ) : response ? (
    <div className="business-impact-card-grid">
      <BusinessHeroMetricStrip
        audienceCalculationMode={audienceCalculationMode}
        comparisonLabel={comparisonLabel}
        comparisonTotals={comparisonTotals}
        coreFunnelResponse={props.coreFunnelResponse}
        trendCoreFunnelResponse={props.trendCoreFunnelResponse || props.coreFunnelResponse}
        currency={currency}
        daily={response.daily}
        displayMetricDeltas={props.displayMetricDeltas || {}}
        hasAudienceData={hasAudienceData}
        hasPaymentsData={hasPaymentsData}
        hasSignalsData={hasSignalsData}
        loadingSources={loadingSources}
        totals={response.totals}
        trendDaily={trendDaily}
      />
      <SecondaryMetricGrid
        audienceCalculationMode={audienceCalculationMode}
        comparisonLabel={comparisonLabel}
        comparisonTotals={comparisonTotals}
        currency={currency}
        daily={response.daily}
        domainRatingError={props.domainRatingError}
        domainRatingLoading={props.domainRatingLoading}
        domainRatingResponse={props.domainRatingResponse}
        hasAudienceData={hasAudienceData}
        hasPaymentsData={hasPaymentsData}
        hasSignalsData={hasSignalsData}
        loadingSources={loadingSources}
        totals={response.totals}
        trendDaily={trendDaily}
      />
    </div>
  ) : (
    <SectionState message="Select a valid date range to inspect business impact." />
  );

  return (
    <>
      <div className="business-impact-heading">
        <h2>Business Impact</h2>
        <p>Compare spend, audience signals, and first-party revenue over time.</p>
      </div>
      {cardGrid}
    </>
  );
}
