import { CampaignEfficiencySection } from '../CampaignEfficiencySection';
import { FocusedBreakdownPanel } from '../FocusedBreakdownPanel';
import { ReportDiagnosticsSection } from '../ReportDiagnosticsSection';
import { SpendDistributionSection } from '../SpendDistributionSection';
import { type ReportBubbleMetric, type ReportScatterYAxis } from '../../../lib/reportsDashboard';
import type { ReportSectionStateValue, ReportsPageData } from './ReportsPageContent.types';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';
import { AdsOtherSection, type AdsOtherProps } from './AdsOtherSection';
import { ReportCampaignLeaderboardSection, type CampaignLeaderboardProps } from './ReportCampaignLeaderboardSection';

export type AdsWorkspaceProps = Pick<ReportsPageData,
  | 'availableScatterAxes'
  | 'breakdownError'
  | 'breakdownLoading'
  | 'breakdownResponse'
  | 'bubbleMetric'
  | 'conversionMetricCopy'
  | 'conversionRanking'
  | 'declinersContent'
  | 'distributionError'
  | 'distributionSectionState'
  | 'filteredHourlyCells'
  | 'gainersContent'
  | 'hasInstagramFollowData'
  | 'hasInstagramProfileVisitData'
  | 'hasLowerLevelFocus'
  | 'heatmapNarrative'
  | 'hourlySectionState'
  | 'hourlyTemporaryFailureMessage'
  | 'hourlyUnexpectedDetail'
  | 'hourlyUnsupportedMessage'
  | 'instagramFollowRanking'
  | 'instagramProfileVisitRanking'
  | 'platformDistribution'
  | 'rangeValidationMessage'
  | 'reportCurrency'
  | 'reportFocus'
  | 'reportOutcomeMetricSelection'
  | 'resolvedScatterYAxis'
  | 'revenueRanking'
  | 'scatterGuide'
  | 'scatterPoints'
  | 'setBubbleMetric'
  | 'setScatterYAxis'
  | 'spendRanking'
> & AdsOtherProps & CampaignLeaderboardProps & ReportSectionControlProps;

const defaultScatterAxes: Record<ReportScatterYAxis, boolean> = {
  roas: true,
  cpa: true,
  costPerInstagramFollow: false,
  costPerInstagramProfileVisit: false,
};

export function AdsWorkspaceSections({ props, rowSectionState }: { props: AdsWorkspaceProps; rowSectionState: ReportSectionStateValue }) {
  const baseOutcomeMetricSelection = props.reportOutcomeMetricSelection || {
    costLabel: 'CPA',
    costMetric: 'cpa',
    primaryLabel: 'Conversions',
    primaryMetric: 'conversions',
    usesInstagramFollows: false,
  };
  const outcomeMetricSelection = {
    ...baseOutcomeMetricSelection,
    costLabel: baseOutcomeMetricSelection.costMetric === 'cpa'
      ? props.conversionMetricCopy?.cpa?.label || baseOutcomeMetricSelection.costLabel
      : baseOutcomeMetricSelection.costLabel,
    primaryLabel: baseOutcomeMetricSelection.primaryMetric === 'conversions'
      ? props.conversionMetricCopy?.conversions?.label || baseOutcomeMetricSelection.primaryLabel
      : baseOutcomeMetricSelection.primaryLabel,
  };
  const scatterYAxis = (props.resolvedScatterYAxis || 'roas') as ReportScatterYAxis;
  const bubbleMetric = (props.bubbleMetric || 'conversions') as ReportBubbleMetric;
  const gains = props.gainersContent || <p className="muted-text">No meaningful gains were detected in the selected comparison.</p>;
  const decliners = props.declinersContent || <p className="muted-text">No significant decliners were detected in the selected comparison.</p>;

  return (
    <>
      <ReportCampaignLeaderboardSection props={props} rowSectionState={rowSectionState} />

      <SpendDistributionSection
        collapsed={isReportSectionCollapsed(props, 'spendDistribution')}
        conversionRanking={props.conversionRanking || []}
        distributionError={props.distributionError || null}
        distributionSectionState={(props.distributionSectionState || 'ready') as ReportSectionStateValue}
        hasInstagramFollowData={Boolean(props.hasInstagramFollowData)}
        hasInstagramProfileVisitData={Boolean(props.hasInstagramProfileVisitData)}
        headerAction={reportSectionToggle(props, 'spendDistribution', 'Spend distribution')}
        instagramFollowRanking={props.instagramFollowRanking || []}
        instagramProfileVisitRanking={props.instagramProfileVisitRanking || []}
        metricLabelOverrides={props.conversionMetricCopy}
        platformDistribution={props.platformDistribution || []}
        reportCurrency={props.reportCurrency}
        revenueRanking={props.revenueRanking || []}
        spendRanking={props.spendRanking || []}
      />

      {props.hasLowerLevelFocus ? (
        <FocusedBreakdownPanel
          costMetricLabel={outcomeMetricSelection.costLabel}
          costMetric={outcomeMetricSelection.costMetric}
          currency={props.reportCurrency || undefined}
          error={props.breakdownError || null}
          focusEntityId={props.reportFocus?.entityId || ''}
          focusLabel={props.reportFocus?.entityName || props.reportFocus?.campaignName || null}
          loading={Boolean(props.breakdownLoading)}
          primaryMetric={outcomeMetricSelection.primaryMetric}
          primaryResultLabel={outcomeMetricSelection.primaryLabel}
          response={props.breakdownResponse || null}
        />
      ) : null}

      <CampaignEfficiencySection
        availableAxes={props.availableScatterAxes || defaultScatterAxes}
        bubbleMetric={bubbleMetric}
        collapsed={isReportSectionCollapsed(props, 'campaignEfficiency')}
        hasInstagramFollowData={Boolean(props.hasInstagramFollowData)}
        hasInstagramProfileVisitData={Boolean(props.hasInstagramProfileVisitData)}
        headerAction={reportSectionToggle(props, 'campaignEfficiency', 'Campaign efficiency')}
        metricLabelOverrides={props.conversionMetricCopy}
        onBubbleMetricChange={props.setBubbleMetric || (() => undefined)}
        onScatterYAxisChange={props.setScatterYAxis || (() => undefined)}
        reportCurrency={props.reportCurrency}
        resolvedScatterYAxis={scatterYAxis}
        rowSectionState={rowSectionState}
        scatterGuide={props.scatterGuide || null}
        scatterPoints={props.scatterPoints || []}
      />

      <ReportDiagnosticsSection
        collapsed={isReportSectionCollapsed(props, 'diagnostics')}
        declinersContent={decliners}
        filteredHourlyCells={props.filteredHourlyCells || null}
        gainersContent={gains}
        headerAction={reportSectionToggle(props, 'diagnostics', 'Diagnostics')}
        heatmapNarrative={props.heatmapNarrative || null}
        hourlySectionState={props.hourlySectionState || 'no_data'}
        hourlyTemporaryFailureMessage={props.hourlyTemporaryFailureMessage || null}
        hourlyUnexpectedDetail={props.hourlyUnexpectedDetail || null}
        hourlyUnsupportedMessage={props.hourlyUnsupportedMessage || null}
        rangeValidationMessage={props.rangeValidationMessage || null}
        reportCurrency={props.reportCurrency}
        rowSectionState={rowSectionState}
      />

      <AdsOtherSection outcomeMetricSelection={outcomeMetricSelection} props={props} />
    </>
  );
}
