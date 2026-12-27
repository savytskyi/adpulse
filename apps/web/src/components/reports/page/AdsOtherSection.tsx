import type { ReportOutcomeMetricSelection } from '../../../lib/reportMetricModel';
import { formatMetricValue } from '../ReportVisualsUtils';
import { getMetricDeltaDirection } from '../../../lib/reportPagePresentation';
import { reportMetricMeta, type ReportMetricKey } from '../../../lib/reportsDashboard';
import type { ReportsPageData } from './ReportsPageContent.types';
import { BusinessMetricDelta, resolveBusinessMetricChange } from './BusinessMetricCards';
import { isReportSectionCollapsed, reportSectionToggle, type ReportSectionControlProps } from './ReportSectionControls';

const reportToneLabels = {
  urgent: 'Urgent',
  fix: 'Needs attention',
  grow: 'Positive signal',
  watch: 'Watch',
} as const;

export type AdsOtherProps = Pick<ReportsPageData,
  | 'comparisonModeLabel'
  | 'displayMetricDeltas'
  | 'displaySummary'
  | 'executiveSummary'
  | 'hasInstagramFollowData'
  | 'hasInstagramProfileVisitData'
  | 'insightCards'
  | 'reportCurrency'
> & ReportSectionControlProps;

function AdsOtherMetricRow({
  comparisonLabel,
  currency,
  delta,
  label,
  metric,
  value,
}: {
  comparisonLabel: string;
  currency?: string | null;
  delta?: number;
  label: string;
  metric: ReportMetricKey;
  value: number | null | undefined;
}) {
  const change = resolveBusinessMetricChange({
    comparisonDelta: delta,
    comparisonLabel,
    direction: getMetricDeltaDirection(metric),
    values: [],
  });

  return (
    <div className="ads-other-metric-row">
      <span className="ads-other-metric-row__label" title={label}>{label}</span>
      <strong className="ads-other-metric-row__value">{formatMetricValue(metric, value, currency || undefined)}</strong>
      <BusinessMetricDelta change={change} />
    </div>
  );
}

export function AdsOtherSection({ outcomeMetricSelection, props }: { outcomeMetricSelection: Pick<ReportOutcomeMetricSelection, 'costLabel' | 'costMetric'>; props: AdsOtherProps }) {
  const collapsed = isReportSectionCollapsed(props, 'currentReport');
  const comparisonLabel = props.comparisonModeLabel || 'previous period';
  const displayMetricDeltas: Partial<Record<ReportMetricKey, number>> = props.displayMetricDeltas || {};
  const displaySummary: Partial<Record<ReportMetricKey, number | null>> = props.displaySummary || {};
  const costMetric = reportMetricMeta[outcomeMetricSelection.costMetric as ReportMetricKey]
    ? outcomeMetricSelection.costMetric as ReportMetricKey
    : 'cpa';
  const costRows = [
    { id: costMetric, label: outcomeMetricSelection.costLabel || reportMetricMeta[costMetric].label, metric: costMetric },
    { id: 'cpc', label: reportMetricMeta.cpc.label, metric: 'cpc' as const },
    { id: 'ctr', label: reportMetricMeta.ctr.label, metric: 'ctr' as const },
    { id: 'cpm', label: reportMetricMeta.cpm.label, metric: 'cpm' as const },
  ];
  const instagramRows = [
    ...(props.hasInstagramProfileVisitData ? [{ id: 'instagramProfileVisits', label: reportMetricMeta.instagramProfileVisits.label, metric: 'instagramProfileVisits' as const }] : []),
    ...(props.hasInstagramFollowData ? [{ id: 'instagramFollows', label: reportMetricMeta.instagramFollows.label, metric: 'instagramFollows' as const }] : []),
    { id: 'impressions', label: reportMetricMeta.impressions.label, metric: 'impressions' as const },
    { id: 'clicks', label: reportMetricMeta.clicks.label, metric: 'clicks' as const },
  ].slice(0, 3);
  const insight = (props.insightCards || [])[0];
  const summary = (props.executiveSummary || [])[0];
  const rawHighlightTone = insight?.tone || summary?.tone || 'watch';
  const highlightTone = (typeof rawHighlightTone === 'string' && rawHighlightTone in reportToneLabels ? rawHighlightTone : 'watch') as keyof typeof reportToneLabels;
  const highlightTitle = insight?.title || summary?.title || 'No campaign is clearly earning more budget yet.';
  const highlightDetail = insight?.description || summary?.detail || 'Review the diagnostics and campaign performance table before changing budgets.';

  return (
    <section className="panel-card ads-other-section">
      <div className="section-header">
        <div>
          <h3>Other</h3>
        </div>
        {reportSectionToggle(props, 'currentReport', 'Other')}
      </div>
      {collapsed ? null : (
        <div className="ads-other-grid">
          <article className="panel-card nested-panel ads-other-card ads-other-card--metrics">
            <h4>Cost per result</h4>
            <div className="ads-other-metric-list">
              {costRows.map((row) => (
                <AdsOtherMetricRow
                  comparisonLabel={comparisonLabel}
                  currency={props.reportCurrency}
                  delta={displayMetricDeltas[row.metric]}
                  key={row.id}
                  label={row.label}
                  metric={row.metric}
                  value={displaySummary[row.metric]}
                />
              ))}
            </div>
          </article>

          <article className="panel-card nested-panel ads-other-card ads-other-card--metrics">
            <h4>Instagram</h4>
            <div className="ads-other-metric-list">
              {instagramRows.map((row) => (
                <AdsOtherMetricRow
                  comparisonLabel={comparisonLabel}
                  currency={props.reportCurrency}
                  delta={displayMetricDeltas[row.metric]}
                  key={row.id}
                  label={row.label}
                  metric={row.metric}
                  value={displaySummary[row.metric]}
                />
              ))}
            </div>
          </article>

          <article className="panel-card nested-panel ads-other-card ads-other-card--highlight">
            <div className="ads-other-card__header">
              <h4>Highlights</h4>
              <span className={`insight-pill insight-pill--${highlightTone}`}>{reportToneLabels[highlightTone]}</span>
            </div>
            <p>Short recommendations and notable shifts to validate before you dive into deeper analysis.</p>
            <strong>{highlightTitle}</strong>
            <p>{highlightDetail}</p>
          </article>
        </div>
      )}
    </section>
  );
}
