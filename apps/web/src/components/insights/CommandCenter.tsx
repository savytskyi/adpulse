import type { ReactNode } from 'react';
import { ActionCardsGrid } from './ActionCardsGrid';
import { ActionQueueTable } from './ActionQueueTable';
import { StatusStrip } from './StatusStrip';

export type InsightCardActionLabel = string;
export type InsightCardActionType = 'scale' | 'hold' | 'keep-live' | 'review' | 'pause-candidate' | 'wait' | 'open';
export type InsightQueueActionLabel = 'Scale' | 'Hold' | 'Hold, do not scale' | 'Hold / review' | 'Wait' | 'Watch' | 'Review' | 'Review creative' | 'Review tracking' | 'Pause' | 'Pause candidate' | 'Keep live' | 'Keep live, recheck' | 'Recheck';
export type InsightRowStatus = 'winning' | 'rising' | 'emerging' | 'learning' | 'watch' | 'weakening' | 'declining' | 'problem' | 'data-issue' | 'paused';

export type InsightCardViewModel = {
  id: string;
  type:
    | 'sales-impact-leader'
    | 'sales-efficiency-leader'
    | 'sales-worst'
    | 'sales-scale-candidate'
    | 'traffic-impact-leader'
    | 'traffic-efficiency-leader'
    | 'traffic-worst'
    | 'traffic-emerging'
    | 'message-impact-leader'
    | 'message-efficiency-leader'
    | 'message-worst'
    | 'message-revenue-leader'
    | 'tracking-issue'
    | 'learning'
    | 'revenue';
  title: string;
  entityName?: string;
  entityType?: 'campaign' | 'adSet' | 'account' | 'payment' | 'group';
  platform?: string;
  primaryMetric: { value: string; label: string };
  chips?: {
    label: string;
    direction: 'up' | 'down' | 'neutral';
    sentiment: 'positive' | 'negative' | 'neutral';
  }[];
  verdict: string;
  actionLabel: InsightCardActionLabel;
  actionType: InsightCardActionType;
  info?: {
    shortWhy: string;
    evidence?: string[];
    caveat?: string;
  };
  reportHref?: string;
};

export type InsightDetailViewModel = {
  verdict?: string;
  accountStory?: string;
  decisionRule?: string;
  groupedDetails?: string[];
  why?: string;
  evidence?: string[];
  keyNumbers?: { label: string; value: string }[];
  confidence?: string;
  missingEvidence?: string;
  expectedOutcome?: string;
  whatWouldChangeThis?: string;
  caveat?: string;
  relatedChange?: string;
  nextStep?: string;
  reportLinks?: { label: string; href: string }[];
};

export type InsightRowMetricKey = 'clicks' | 'follows' | 'profileVisits' | 'profileVisitCost' | 'followCost' | 'clickCost' | 'messages' | 'costPerMessage' | 'revenue' | 'roas' | 'spend';

export type InsightRowMetricTrend = {
  currentValue: string;
  percentChange?: string;
  previousValue: string;
  sentiment: 'positive' | 'negative' | 'neutral';
};

export type InsightRowMetrics = Partial<Record<InsightRowMetricKey, number | string>>;

export type InsightRowViewModel = {
  id: string;
  name: string;
  platform?: string;
  entityType: 'campaign' | 'adSet' | 'account';
  parentName?: string;
  status: InsightRowStatus;
  metrics: InsightRowMetrics;
  metricTrends?: Partial<Record<InsightRowMetricKey, InsightRowMetricTrend>>;
  reason: string;
  badges?: string[];
  isNested?: boolean;
  actionLabel: InsightQueueActionLabel;
  confidence?: 'high' | 'moderate' | 'low';
  detail: InsightDetailViewModel;
  reportHref?: string;
};

export type InsightsViewModel = {
  account: {
    name: string;
    platform?: string;
    reportingScope?: string;
    lastUpdated?: string;
    latestCompleteWindow?: string;
  };
  globalFlags: {
    learningCount: number;
    alertCount: number;
    decliningCount: number;
    revenueAttributionWeak?: boolean;
    messagesConnected?: boolean;
    paymentsConnected?: boolean;
  };
  actionCards: InsightCardViewModel[];
  rows: InsightRowViewModel[];
  payments?: {
    gross?: string;
    refunds?: string;
    net?: string;
    alerts?: string[];
  };
  businessMemory?: unknown;
};

export function CommandCenter({
  children,
  controls,
  dataSourceLabel,
  dataWarnings,
  emptyState,
  error,
  isLoading,
  onRefresh,
  paymentAlertsSection,
  businessMemorySection,
  tabs,
  viewModel,
}: {
  businessMemorySection?: ReactNode;
  children?: ReactNode;
  controls?: ReactNode;
  dataSourceLabel?: string | null;
  dataWarnings?: string[];
  emptyState?: ReactNode;
  error?: string | null;
  isLoading?: boolean;
  onRefresh?: () => void;
  paymentAlertsSection?: ReactNode;
  tabs?: ReactNode;
  viewModel: InsightsViewModel;
}) {
  const hasInsightContent = viewModel.actionCards.length > 0 || viewModel.rows.length > 0;
  const hasCustomContent = children !== undefined;

  return (
    <div className="insights-command-center">
      <section className="panel-card insights-command-center__header" aria-labelledby="insights-command-center-title">
        <div className="insights-command-center__heading">
          <span className="eyebrow">Operator command center</span>
          <h1 id="insights-command-center-title">Insights</h1>
        </div>
        <div className="insights-command-center__controls">
          {controls}
          {onRefresh ? (
            <button className="secondary-button" disabled={isLoading} onClick={onRefresh} type="button">
              {isLoading ? 'Refreshing...' : 'Refresh view'}
            </button>
          ) : null}
        </div>
      </section>

      {tabs}

      {error ? <p className="error-text insights-dashboard-error">{error}</p> : null}
      {dataSourceLabel ? <p className="muted-text" aria-label="Data source">{dataSourceLabel}</p> : null}
      {dataWarnings?.length ? (
        <ul className="muted-text" aria-label="Insight data warnings">
          {dataWarnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      ) : null}

      {hasCustomContent ? children : (
        <>
          <StatusStrip rowCount={viewModel.rows.length} viewModel={viewModel} />

          {isLoading && !hasInsightContent ? (
            <section className="panel-card insights-command-center__loading" aria-label="Loading insights">
              <div className="insights-loading-state">
                <div className="insights-loading-state__status">
                  <div className="loading-skeleton loading-skeleton--pill" />
                </div>
                <div className="insights-loading-state__body">
                  <div className="insights-loading-line insights-loading-line--title" />
                  <div className="insights-loading-line" />
                  <div className="insights-loading-line insights-loading-line--short" />
                </div>
              </div>
            </section>
          ) : hasInsightContent ? (
            <>
              <ActionCardsGrid cards={viewModel.actionCards} />
              <ActionQueueTable rows={viewModel.rows} />
            </>
          ) : emptyState ? (
            emptyState
          ) : null}

          {paymentAlertsSection}
          {businessMemorySection}
        </>
      )}
    </div>
  );
}
