import type { ReportsPageData } from './ReportsPageContent.types';
import { BusinessImpactSection, type BusinessImpactProps } from './BusinessImpactSection';
import { ChartBlock, type PerformanceTrendProps } from './GeneralPerformanceTrendCard';
import { DirectionalViewSection, type DirectionalViewProps } from './DirectionalViewSection';
import { MainTrendSection, type MainTrendProps } from './MainTrendSection';
import { alignBusinessMetricDeltasWithCoreFunnel, alignFunnelImpactResponseWithCoreFunnel } from '../../../services/reports/funnelImpactAlignment';

export type BusinessReportProps = Pick<ReportsPageData,
  | 'coreFunnelLoading'
  | 'coreFunnelResponse'
  | 'displayMetricDeltas'
  | 'funnelImpactLoading'
  | 'funnelImpactResponse'
  | 'reportCurrency'
> & Omit<BusinessImpactProps, 'trendCoreFunnelResponse'> & DirectionalViewProps & PerformanceTrendProps & MainTrendProps;

export function BusinessReportTab({ props }: { props: BusinessReportProps }) {
  const isAwaitingCoreFunnel = Boolean(props.coreFunnelLoading && !props.coreFunnelResponse && !props.funnelImpactResponse);
  const trendCoreFunnelResponse = props.coreFunnelResponse;
  const funnelImpactResponse = isAwaitingCoreFunnel ? null : alignFunnelImpactResponseWithCoreFunnel(props.funnelImpactResponse, props.coreFunnelResponse, trendCoreFunnelResponse);
  const businessProps = {
    ...props,
    displayMetricDeltas: alignBusinessMetricDeltasWithCoreFunnel(props.displayMetricDeltas, props.coreFunnelResponse),
    funnelImpactLoading: Boolean(props.funnelImpactLoading || isAwaitingCoreFunnel),
    funnelImpactResponse,
    reportCurrency: props.coreFunnelResponse?.currency || props.reportCurrency,
    trendCoreFunnelResponse,
  };
  return (
    <>
      <BusinessImpactSection props={businessProps} />
      <DirectionalViewSection props={businessProps} />
      <ChartBlock props={businessProps} />
      <MainTrendSection props={businessProps} />
    </>
  );
}
