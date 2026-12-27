import { type CSSProperties } from 'react';
import { LuChartNoAxesCombined, LuUserPlus, LuUsersRound } from 'react-icons/lu';
import { FunnelAcquisitionChurnChart } from '../funnel/FunnelAcquisitionChurnChart';
import { FunnelDataQualityNote } from '../funnel/FunnelDataQualityNote';
import { ReportSectionState as SectionState } from '../ReportSectionState';
import { formatCount } from '../../../lib/formatters';
import { audienceMovementColors } from '../../../lib/dataTypePalette';
import { formatReportDateRange } from '../../../lib/reportDateRange';
import { getAudienceCalculationCopy } from '../../../services/reports/funnelAudienceCalculation';
import type { AudienceCalculationMode } from '../../../services/reports/funnelImpactModels';
import { AudienceConversionBreakdown, type AudienceConversionProps } from './AudienceConversionBreakdown';
import { AudienceImpactSkeletonReport } from './AudienceSkeletons';
import { AudienceChannelsPanel, AudienceMobileAttributionPanel, AudienceTelegramPanel, type AudiencePanelProps } from './AudienceAttributionPanels';
import {
  AudienceConversionRatiosCard,
  AudienceChurnLeakageCard,
  AudienceDirectionalRatios,
  AudienceImpactInfoCard,
  AudienceLiveMetricsCard,
  AudienceMeaningCard,
  AudienceMetricPair,
  AudiencePaybackSignalCard,
  CostPerNewAudienceCard,
  DelayedPaymentSignalCard,
  NetAudienceChangeCard,
  RevenuePerAudienceMemberCard,
} from './AudienceSharedComponents';
import { AudienceSourceTables } from './AudienceSourceTables';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';
import type { ReportsPageData } from './ReportsPageContent.types';
import type { AudienceReportDataProps } from './AudienceReportData';

export type AudienceImpactProps = Pick<ReportsPageData,
  | 'audienceCalculationMode'
  | 'comparisonModeLabel'
  | 'endDate'
  | 'funnelImpactErrorMessages'
  | 'funnelImpactLoading'
  | 'funnelImpactPaymentsResponse'
  | 'funnelImpactResponse'
  | 'funnelImpactSignalsResponse'
  | 'reportCurrency'
  | 'startDate'
> & AudienceReportDataProps & AudienceConversionProps & AudiencePanelProps & ReportSectionControlProps;

export function AudienceImpactReport({ props }: { props: AudienceImpactProps }) {
  const response = props.funnelImpactResponse;
  const currency = response?.currency ?? props.funnelImpactPaymentsResponse?.currency ?? props.reportCurrency;
  const audienceCalculationMode = (props.audienceCalculationMode || 'new_audience') as AudienceCalculationMode;
  const audienceCalculationCopy = getAudienceCalculationCopy(audienceCalculationMode);
  const comparisonLabel = props.comparisonModeLabel || 'previous period';
  const funnelImpactErrorMessages = props.funnelImpactErrorMessages || [];

  if (!response && props.funnelImpactLoading) {
    return <AudienceImpactSkeletonReport comparisonLabel={comparisonLabel} />;
  }

  if (!response) {
    return <section className="audience-impact-report"><SectionState message="Select a valid date range to inspect audience impact." /></section>;
  }

  const audienceSize = response.totals.audienceTotal ?? null;
  const selectedAudienceMetric = !response.dataQuality.hasAudience ? null : audienceCalculationMode === 'net_growth' ? response.totals.netAudienceChange : response.totals.newAudience;
  const showDataQualityNote = funnelImpactErrorMessages.length > 0 || (response.dataQuality.notes || []).length > 0;
  const dateRangeLabel = formatReportDateRange(
    response.dateRange?.start || props.startDate,
    response.dateRange?.end || props.endDate,
  );

  return (
    <section className="audience-impact-report">
      <div className="business-report-section__header">
        <div>
          <h2>Audience Impact</h2>
          <p>Impact acquisition, churn, LTV, and conversion ratios behind the audience funnel.</p>
        </div>
      </div>

      <AudienceChannelsPanel
        collapsed={isReportSectionCollapsed(props, 'organicSocial')}
        headerAction={reportSectionToggle(props, 'organicSocial', 'Audience channels')}
        props={props}
      />

      {props.funnelImpactSignalsResponse ? null : <SectionState message="Audience and spend data could not be loaded, so the figures that need it are not shown. Reload the page to try again." />}

      {props.funnelImpactSignalsResponse ? <div className="audience-impact-info-grid">
        <AudienceImpactInfoCard icon={LuChartNoAxesCombined} title="Directional view" tone="purple">
          <p>This section compares net spend, audience signals, and first-party payments over time. Directional and does not represent exact funnel attribution.</p>
        </AudienceImpactInfoCard>
        <AudienceImpactInfoCard icon={LuUserPlus} title="Acquisition vs Churn">
          <p>New audience is plotted above zero, audience loss below zero, and net change as a line.</p>
          <div className="audience-inline-legend">
            <span style={{ '--legend-color': audienceMovementColors.newAudience } as CSSProperties}>New audience</span>
            <span style={{ '--legend-color': audienceMovementColors.audienceLoss } as CSSProperties}>Audience loss</span>
            <span style={{ '--legend-color': audienceMovementColors.netAudienceChange } as CSSProperties}>Net audience change</span>
          </div>
        </AudienceImpactInfoCard>
        <AudienceImpactInfoCard icon={LuUsersRound} title="Metrics">
          <div className="audience-card-metric-row">
            <AudienceMetricPair label="Ending audience" value={formatCount(audienceSize, 0)} />
            <AudienceMetricPair label={audienceCalculationCopy.audienceLabel} value={formatCount(selectedAudienceMetric, 0)} />
          </div>
        </AudienceImpactInfoCard>
      </div> : null}

      {showDataQualityNote ? <FunnelDataQualityNote dataQuality={response.dataQuality} errorMessages={funnelImpactErrorMessages} /> : null}

      {props.funnelImpactSignalsResponse ? <>
        <FunnelAcquisitionChurnChart compact daily={response.daily} hasAudienceData={response.dataQuality.hasAudience} />

        <div className="audience-middle-grid">
          <AudienceLiveMetricsCard response={response} />
          <AudienceConversionRatiosCard audienceCalculationMode={audienceCalculationMode} currency={currency} response={response} />
          <AudienceMeaningCard audienceCalculationMode={audienceCalculationMode} response={response} />
        </div>

        <section className="audience-efficiency-section">
          <div className="audience-subsection-header">
            <h3>Audience Efficiency</h3>
          </div>
          <div className="audience-insight-card-grid">
            <AudiencePaybackSignalCard currency={currency} response={response} />
            <CostPerNewAudienceCard currency={currency} response={response} />
            <NetAudienceChangeCard response={response} />
            <AudienceChurnLeakageCard response={response} />
            <RevenuePerAudienceMemberCard currency={currency} response={response} />
            <DelayedPaymentSignalCard currency={currency} response={response} />
          </div>
        </section>

        <AudienceDirectionalRatios audienceCalculationMode={audienceCalculationMode} comparisonLabel={comparisonLabel} currency={currency} response={response} />
      </> : null}
      <AudienceSourceTables audienceCalculationMode={audienceCalculationMode} currency={currency} props={props} />
      <AudienceConversionBreakdown
        collapsed={isReportSectionCollapsed(props, 'conversionBreakdown')}
        currency={currency}
        headerAction={reportSectionToggle(props, 'conversionBreakdown', 'Conversion breakdown')}
        props={props}
      />

      <div className="audience-attribution-grid">
        <AudienceMobileAttributionPanel
          collapsed={isReportSectionCollapsed(props, 'mobileAttribution')}
          headerAction={reportSectionToggle(props, 'mobileAttribution', 'Mobile Attribution')}
          props={props}
        />
        <AudienceTelegramPanel
          collapsed={isReportSectionCollapsed(props, 'telegramAcquisition')}
          headerAction={reportSectionToggle(props, 'telegramAcquisition', 'Telegram acquisition')}
          props={props}
        />
      </div>

      <p className="audience-impact-footnote">{dateRangeLabel} · {comparisonLabel} · Campaign-level attribution for bot analytics</p>
    </section>
  );
}
