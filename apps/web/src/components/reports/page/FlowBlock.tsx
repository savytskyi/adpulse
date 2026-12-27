import { endSentence, formatMoney } from '../../../lib/formatters';
import { useMemo, useState } from 'react';
import type { ReportMetricKey } from '../../../lib/reportsDashboard';
import type { CampaignRow, CoreFunnelDashboardResponse } from '../../../lib/types';
import { ChartSkeleton } from '../../LoadingSkeleton';
import { FlowGraph } from '../flow/FlowGraph';
import { defaultFlowFilters, flowAllFilterValue, type FlowFilterOptions, type FlowFilterState } from './flowFilters';
import { buildFlowFilterOptions, buildFlowGraphData } from './flowGraphData';
import { getStage } from './coreFunnelStages';
import { describeUndrawnRefunds, getUndrawnRefunds } from './flowPayments';

function FlowFilterControls({
  filters,
  onChange,
  onReset,
  options,
  summary,
}: {
  filters: FlowFilterState;
  onChange: (filters: FlowFilterState) => void;
  onReset: () => void;
  options: FlowFilterOptions;
  summary: string;
}) {
  const hasActiveFilter = filters.campaign !== flowAllFilterValue || filters.lead !== flowAllFilterValue || filters.sales !== flowAllFilterValue;
  const updateFilter = (key: keyof FlowFilterState, value: string) => onChange({ ...filters, [key]: value });

  return (
    <div className="adpulse-flow-filter-bar">
      <label>
        <span>Campaigns</span>
        <select aria-label="Filter campaigns" onChange={(event) => updateFilter('campaign', event.target.value)} value={filters.campaign}>
          {options.campaigns.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <label>
        <span>Channels</span>
        <select aria-label="Filter channels" onChange={(event) => updateFilter('lead', event.target.value)} value={filters.lead}>
          {options.intentSignals.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <label>
        <span>Sales</span>
        <select aria-label="Filter sales" onChange={(event) => updateFilter('sales', event.target.value)} value={filters.sales}>
          {options.sales.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <button disabled={!hasActiveFilter} onClick={onReset} type="button">Reset</button>
      <p>{summary}</p>
    </div>
  );
}

export function FlowBlock({
  allowRowScopedMismatch = false,
  displaySummary,
  error,
  isRangeValid = true,
  loading,
  payerCount = null,
  reportCurrency,
  response,
  rows,
}: {
  allowRowScopedMismatch?: boolean;
  displaySummary: Partial<Record<ReportMetricKey, number | null | undefined>>;
  error: string | null;
  /** The page explains an invalid range at the top, so nothing was requested. */
  isRangeValid?: boolean;
  loading: boolean;
  payerCount?: number | null;
  reportCurrency?: string | null;
  response: CoreFunnelDashboardResponse | null;
  rows: CampaignRow[];
}) {
  const [flowFilters, setFlowFilters] = useState<FlowFilterState>(defaultFlowFilters);
  const flowFilterOptions = useMemo(
    () => buildFlowFilterOptions({ allowRowScopedMismatch, displaySummary, reportCurrency, response, rows }),
    [allowRowScopedMismatch, displaySummary, reportCurrency, response, rows],
  );
  const flowData = useMemo(
    () => buildFlowGraphData({ allowRowScopedMismatch, displaySummary, filters: flowFilters, payerCount, reportCurrency, response, rows }),
    [allowRowScopedMismatch, displaySummary, flowFilters, payerCount, reportCurrency, response, rows],
  );

  const cashStage = getStage(response, 'payments');
  const cash = cashStage?.value;
  const currency = response?.currency ?? reportCurrency ?? undefined;
  const undrawnRefunds = getUndrawnRefunds(response);
  const hasSources = Boolean(response?.stages.some(({ hasData, status }) => hasData || status === 'partial')
    || response?.cashAvailability?.current.configuredCount
    || (response?.adData?.current && response.adData.current !== 'not_connected')
    || (response?.audienceMovement && response.stages.some(({ key }) => key === 'audience')));

  return (
    <section className="adpulse-card adpulse-funnel-block adpulse-flow-block">
      <div className="adpulse-section-header">
        <div>
          <h2>Flow Overview</h2>
          <p>Explore campaign spend, channel activity and recorded payment paths.</p>
        </div>
      </div>
      {!isRangeValid ? (
        <div className="adpulse-empty-panel">Choose a valid date range to see your flow.</div>
      ) : loading ? (
        <ChartSkeleton ariaLabel="Loading flow" />
      ) : error ? (
        <div className="adpulse-empty-panel">Flow unavailable: {endSentence(error)}</div>
      ) : !hasSources && !flowData ? (
        <div className="adpulse-empty-panel">Connect campaign, channel, and payment sources to see your flow.</div>
      ) : (
        <>
          {cash != null && (!flowData || cash <= 0 || undrawnRefunds > 0) ? (
            <p className="adpulse-empty-panel">
              {cashStage?.status === 'partial' ? 'Measured net cash revenue' : 'Net cash revenue'} {formatMoney(cash, currency)}.
              {cash < 0 && response?.paybackSignal?.metrics.paymentsCount === 0 ? ' Only settled refunds were measured in this period.' : null}
              {cash < 0 && response?.paybackSignal?.metrics.paymentsCount !== 0 ? ' Settled refunds exceeded charges in this period.' : null}
              {cash === 0 && response?.cashAvailability?.current.measuredMovements ? ' Charges and settled refunds net to zero.' : null}
              {describeUndrawnRefunds(undrawnRefunds, currency ?? 'EUR')}
            </p>
          ) : null}
          {flowData ? (
            <FlowGraph
              columnSummaries={flowData.columnSummaries}
              controls={(
                <FlowFilterControls
                  filters={flowFilters}
                  onChange={setFlowFilters}
                  onReset={() => setFlowFilters(defaultFlowFilters)}
                  options={flowFilterOptions}
                  summary={flowData.filterSummary}
                />
              )}
              flows={flowData.flows}
              metrics={flowData.metrics}
              nodes={flowData.nodes}
              note="Hover a node or line to isolate upstream and downstream paths. Attributed sales stay connected to their recorded source; sales without a known source are Not Attributed. A sale with a known source can still have no ad campaign, so the attribution table can show more unassigned revenue."
            />
          ) : (
            <>
              <FlowFilterControls
                filters={flowFilters}
                onChange={setFlowFilters}
                onReset={() => setFlowFilters(defaultFlowFilters)}
                options={flowFilterOptions}
                summary="No matching positive payment path for these filters."
              />
            </>
          )}
        </>
      )}
    </section>
  );
}
