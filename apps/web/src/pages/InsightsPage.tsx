import { formatRelativeDate } from '../lib/formatters';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChangeMarkerDialog, type ChangeMarkerFormState } from '../components/ChangeMarkerDialog';
import { AccountMultiSelect, type AccountMultiSelectOption } from '../components/filters/AccountMultiSelect';
import { CommandCenter } from '../components/insights/CommandCenter';
import { InsightsChangesCard } from '../components/insights/InsightsChangesCard';
import { InsightsEmptyStateCard } from '../components/insights/InsightsEmptyStateCard';
import { InsightsPaymentsCard } from '../components/insights/InsightsPaymentsCard';
import { useAuth } from '../context/AuthContext';
import { useTopNavActionControl, useTopNavDateRangeControl } from '../context/TopNavContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { usePaymentsReport } from '../hooks/usePaymentsReport';
import { useScopedInsights } from '../hooks/useScopedInsights';
import { adPulseApi } from '../lib/api';
import { buildInsightChangeOutcomes } from '../lib/changeMarkers';
import { type DateRangeValue, getDefaultChangeDateForRange, writeStoredSharedDateRange } from '../lib/dateRanges';
import { filterAccountAggregateDataIssueInsights } from '../lib/insightsCommandCenter/compiledInsight';
import { buildInsightsCommandCenterViewModel } from '../lib/insightsCommandCenter/viewModel';
import {
  buildAccountSynthesis,
  buildActionCenterInsights,
  buildInsightCoverageLabel,
  buildInsightFreshnessLabel,
  getInsightSectionKey,
  rankInsights,
} from '../lib/insightsPresentation';
import {
  buildInsightsSearchParams,
  buildInsightsTabTo,
  getActiveInsightsTab,
  getSelectedAccountIdsFromSearch,
  INSIGHTS_PAGE_TABS,
  readInitialInsightsViewState,
  storeInsightsAccountSelection,
} from '../lib/insightsViewState';
import { WorkspaceAccessPrompt } from '../components/WorkspaceAccessPrompt';
import { buildReportAccountSelection } from '../lib/reportAccounts';
import { describeFinality, describeReportDataSource } from '../lib/reportDataSource';
import { validateReportDateRange } from '../lib/reportDateRange';
import { getPlatformLabel } from '../lib/reportTable';
import { captureFrontendException, trackEvent } from '../lib/telemetry';
import type { ChangeMarkerInput, InsightItem, IntegrationItem, ReportConfig } from '../lib/types';

type InsightsAccountOption = Omit<AccountMultiSelectOption, 'platform'> & {
  externalAccountId: string;
  platform: Exclude<IntegrationItem['platform'], 'telegram'>;
};

function buildInsightTelemetryPayload(
  insight: InsightItem,
  input: { rank: number; section: string | null; featured: boolean },
) {
  return {
    insightId: insight.id,
    insightType: insight.type,
    entityLevel: insight.entityLevel,
    entityId: insight.entityId,
    accountId: insight.accountId,
    rank: input.rank,
    section: input.section,
    featured: input.featured,
    priorityScore: insight.priority?.score ?? insight.score,
    priorityTier: insight.priority?.tier || insight.priorityGroup || null,
    prioritySummary: insight.priority?.summary || null,
    priorityReasons: insight.priority?.reasons || [],
    priorityInputs: insight.priority?.inputs || null,
    confidence: insight.confidence,
    confidenceLevel: insight.priority?.confidenceLevel || null,
    decisionReadiness: insight.decisionReadiness || null,
    evidenceStrength: insight.evidenceStrength || null,
    isProvisional: Boolean(insight.isProvisional),
    isOngoing: Boolean(insight.isOngoing),
  };
}

function buildInsightsAccountOptions(integrations: IntegrationItem[], reportConfig: ReportConfig | null): InsightsAccountOption[] {
  const includedPlatforms = new Set(reportConfig?.includedPlatforms || []);
  const includedAccountIds = new Set(reportConfig?.includedAccountIds || []);
  const accountOptions = integrations
    .filter((integration): integration is IntegrationItem & { platform: 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit' } => integration.platform !== 'telegram')
    .flatMap((integration) => integration.accounts.map((account) => ({
      description: account.currency || account.timezone || undefined,
      externalAccountId: account.externalAccountId,
      id: account.id,
      label: account.name,
      platform: integration.platform,
    })));
  const platformScopedOptions = includedPlatforms.size > 0
    ? accountOptions.filter((account) => includedPlatforms.has(account.platform))
    : accountOptions;
  // An unavailable saved scope stays empty. It must not turn into other accounts.
  return includedAccountIds.size > 0
    ? platformScopedOptions.filter((account) => includedAccountIds.has(account.id))
    : platformScopedOptions;
}

function resolveInsightsSelectedAccountIds(selectedAccountIds: string[], accountOptions: InsightsAccountOption[]) {
  const availableAccountIds = accountOptions.map((account) => account.id);

  if (availableAccountIds.length === 0 || selectedAccountIds.length === 0) {
    return [] as string[];
  }

  const availableAccountIdSet = new Set(availableAccountIds);
  const filteredAccountIds = selectedAccountIds.filter((accountId) => availableAccountIdSet.has(accountId));

  return filteredAccountIds;
}

function areAccountSelectionsEqual(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function buildDefaultBusinessChangeFormState(date: string): ChangeMarkerFormState {
  return {
    accountSelection: '',
    campaignId: '',
    category: '',
    date,
    note: '',
    scope: 'global',
    type: 'other',
  };
}

export function InsightsPage() {
  const { selectedWorkspace, workspaces, selectWorkspace, loading } = useWorkspace();
  const [search] = useSearchParams();
  const linkedWorkspaceId = search.get('workspaceId');
  if (linkedWorkspaceId && linkedWorkspaceId !== selectedWorkspace?.id) {
    const linkedWorkspace = workspaces?.find((workspace) => workspace.id === linkedWorkspaceId);
    return (
      <section className="panel-card" role="status">
        <h2>Insights workspace</h2>
        {linkedWorkspace ? (
          <button className="secondary-button" onClick={() => selectWorkspace(linkedWorkspace.id)} type="button">
            Open {linkedWorkspace.name}
          </button>
        ) : <p>{loading ? 'Loading the linked workspace…' : 'The workspace for this brief is unavailable.'}</p>}
      </section>
    );
  }
  return <InsightsExperience />;
}

function InsightsExperience() {
  const { token } = useAuth();
  const { selectedWorkspace } = useWorkspace();
  const selectedWorkspaceId = selectedWorkspace?.id || null;
  const [searchParams, setSearchParams] = useSearchParams();
  const activeInsightsTab = getActiveInsightsTab(searchParams);
  const [initialSearch] = useState(() => new URLSearchParams(searchParams));
  const initialViewState = useMemo(() => readInitialInsightsViewState(initialSearch), [initialSearch]);
  const [selectedRange, setSelectedRange] = useState<DateRangeValue>(initialViewState.selectedRange);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(initialViewState.selectedAccountIds);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [reportConfig, setReportConfig] = useState<ReportConfig | null>(null);
  const reportingTimezone = reportConfig?.timezone || 'UTC';
  const [integrationsLoading, setIntegrationsLoading] = useState(true);
  const [reportConfigLoading, setReportConfigLoading] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [changeDialogOpen, setChangeDialogOpen] = useState(false);
  const [changeMarkerFormState, setChangeMarkerFormState] = useState<ChangeMarkerFormState>(() => buildDefaultBusinessChangeFormState(getDefaultChangeDateForRange(initialViewState.selectedRange)));
  const [changeMarkerActionError, setChangeMarkerActionError] = useState<string | null>(null);
  const [changeMarkerActionMessage, setChangeMarkerActionMessage] = useState<string | null>(null);
  const [changeMarkerActionLoading, setChangeMarkerActionLoading] = useState<'idle' | 'saving' | 'deleting'>('idle');
  const activeWorkspaceIdRef = useRef<string | null>(selectedWorkspaceId);
  const latestIntegrationsRequestId = useRef(0);
  const latestReportConfigRequestId = useRef(0);
  const latestInsightsTelemetrySignature = useRef<string | null>(null);
  activeWorkspaceIdRef.current = selectedWorkspaceId;
  const isWorkspaceReadOnly = selectedWorkspace ? !selectedWorkspace.canWrite : false;
  const workspaceReadOnlyMessage = 'Only the workspace owner can log changes. Guests can view insights.';
  const {
    error: paymentsReportError,
    loading: paymentsReportLoading,
    response: paymentsReportResponse,
  } = usePaymentsReport({
    endDate: selectedRange.endDate,
    startDate: selectedRange.startDate,
    token,
    workspaceId: selectedWorkspaceId,
  });

  const {
    accessRequired, addChangeMarker, changeMarkers, changeMarkersError, changeMarkersLoading,
    error: queryError, loading, loadInsights, loadMemory, response: scopedInsights,
  } = useScopedInsights({ accountIds: selectedAccountIds, range: selectedRange, workspaceId: selectedWorkspaceId }, token);
  const error = validationError || queryError;

  const accountOptions = useMemo(() => buildInsightsAccountOptions(integrations, reportConfig), [integrations, reportConfig]);
  const selectedReportAccount = useMemo(
    () => (selectedAccountIds.length === 1 ? accountOptions.find((account) => account.id === selectedAccountIds[0]) || null : null),
    [accountOptions, selectedAccountIds],
  );
  const visibleInsights = accessRequired ? null : scopedInsights;
  const paymentsMatchCalendar = !visibleInsights?.provenance || !paymentsReportResponse
    || visibleInsights.provenance.timezone === paymentsReportResponse.timezone;
  const commandCenterPaymentsError = accessRequired ? null
    : paymentsMatchCalendar ? paymentsReportError : 'Workspace payments use a different reporting timezone.';
  const commandCenterPaymentsResponse = !accessRequired && paymentsMatchCalendar ? paymentsReportResponse : null;
  const presentableInsights = useMemo(() => filterAccountAggregateDataIssueInsights(visibleInsights?.insights || []), [visibleInsights?.insights]);
  const hasServerRanking = Boolean(visibleInsights?.provenance);
  const rankedInsights = useMemo(
    () => hasServerRanking ? presentableInsights : rankInsights(presentableInsights),
    [hasServerRanking, presentableInsights],
  );
  const accountSynthesis = useMemo(() => buildAccountSynthesis(rankedInsights, visibleInsights?.accountDecisionSummary, hasServerRanking), [hasServerRanking, rankedInsights, visibleInsights?.accountDecisionSummary]);
  const rawPrimaryRecommendation = visibleInsights?.primaryRecommendation || visibleInsights?.topPriority || null;
  const primaryRecommendation = useMemo(() => {
    if (!rawPrimaryRecommendation) {
      return null;
    }

    const matchesResponseInsight = visibleInsights?.insights.some((insight) => insight.id === rawPrimaryRecommendation.id);
    return !matchesResponseInsight || rankedInsights.some((insight) => insight.id === rawPrimaryRecommendation.id)
      ? rawPrimaryRecommendation
      : null;
  }, [rankedInsights, rawPrimaryRecommendation, visibleInsights?.insights]);
  const primaryInsight = useMemo(() => (
    primaryRecommendation
      ? rankedInsights.find((insight) => insight.id === primaryRecommendation.id) || null
      : null
  ), [primaryRecommendation, rankedInsights]);
  const primarySynthesisSiblingIds = useMemo(() => {
    if (!accountSynthesis || !primaryInsight) {
      return new Set<string>();
    }

    const primaryGroup = accountSynthesis.groups.find((group) => (
      (group.key === 'bestTrafficSignal' || group.key === 'mostUnproven' || group.key === 'lowVolume')
      && group.insightIds.includes(primaryInsight.id)
    ));

    return new Set(primaryGroup?.insightIds.filter((insightId) => insightId !== primaryInsight.id) || []);
  }, [accountSynthesis, primaryInsight]);
  const actionCenterSourceInsights = useMemo(() => {
    const collapsedInsightIds = new Set(accountSynthesis?.collapsedInsightIds || []);
    if (collapsedInsightIds.size === 0 && primarySynthesisSiblingIds.size === 0) {
      return rankedInsights;
    }

    return rankedInsights.filter((insight) => (
      insight.id === primaryInsight?.id
      || (!collapsedInsightIds.has(insight.id) && !primarySynthesisSiblingIds.has(insight.id))
    ));
  }, [accountSynthesis?.collapsedInsightIds, primaryInsight?.id, primarySynthesisSiblingIds, rankedInsights]);
  const actionCenterInsights = useMemo(
    () => hasServerRanking ? actionCenterSourceInsights.slice(0, 4) : buildActionCenterInsights(actionCenterSourceInsights),
    [actionCenterSourceInsights, hasServerRanking],
  );

  const visibleAccountCount = useMemo(() => new Set(
    rankedInsights
      .map((insight) => {
        if (insight.accountId) {
          return `${insight.platform || 'unknown'}:${insight.accountId}`;
        }

        if (insight.accountName) {
          return `${insight.platform || 'unknown'}:${insight.accountName}`;
        }

        return null;
      })
      .filter((value): value is string => Boolean(value)),
  ).size, [rankedInsights]);
  const showAccountContext = selectedAccountIds.length !== 1 && visibleAccountCount > 1;
  const calculatedAt = visibleInsights?.provenance?.generatedAt;
  const freshnessLabel = calculatedAt
    ? `Calculated ${formatRelativeDate(calculatedAt, visibleInsights.provenance?.timezone)} (${visibleInsights.provenance?.timezone})${describeFinality(visibleInsights.provenance) ? ` · ${describeFinality(visibleInsights.provenance)}` : ''}`
    : visibleInsights ? buildInsightFreshnessLabel(visibleInsights) : null;
  const coverageLabel = visibleInsights ? buildInsightCoverageLabel(visibleInsights) : null;
  const insightsScopeLabel = selectedAccountIds.length === 0
    ? 'Full reporting scope'
    : selectedAccountIds.length === 1
      ? 'Selected ad account'
      : 'Selected ad accounts';
  const changeOutcomes = useMemo(() => buildInsightChangeOutcomes(changeMarkers), [changeMarkers]);
  const insightRelatedChanges = useMemo(() => (
    visibleInsights?.insights.flatMap((insight) => insight.relatedChanges || []) || []
  ), [visibleInsights?.insights]);
  const shouldPromoteChangeLogging = !changeMarkersLoading && !changeMarkersError && changeOutcomes.length === 0;
  const calmStateReportHref = useMemo(() => {
    const search = new URLSearchParams({
      startDate: selectedRange.startDate,
      endDate: selectedRange.endDate,
    });

    if (selectedReportAccount) {
      search.set('selectedPlatform', selectedReportAccount.platform);
      search.set('selectedAccountId', buildReportAccountSelection(selectedReportAccount.platform, selectedReportAccount.externalAccountId));
    }

    return `/app/reports/business?${search.toString()}`;
  }, [selectedRange.endDate, selectedRange.startDate, selectedReportAccount]);
  const calmStateTitle = visibleInsights?.meta.availableDataDays
    ? 'No spend or delivery landed in this range'
    : 'Waiting for fresh ad activity';
  const calmStateDetail = visibleInsights?.meta.availableDataDays
    ? 'Open Reports for supporting history, or widen the range for a broader read.'
    : 'Refresh after the next sync, or widen the range to include earlier activity.';
  const showInsightsUnavailableState = Boolean(error && !loading && !visibleInsights);
  const changeOutcomesSection = (
    <InsightsChangesCard
      error={changeMarkersError}
      hasInsightContext={Boolean(visibleInsights)}
      isLoading={changeMarkersLoading}
      markers={changeMarkers}
      onLogChange={isWorkspaceReadOnly ? undefined : () => openBusinessChangeDialog()}
      promoteChangeLogging={shouldPromoteChangeLogging}
      readOnly={isWorkspaceReadOnly}
      readOnlyMessage={workspaceReadOnlyMessage}
      relatedChanges={insightRelatedChanges}
      reportHref={calmStateReportHref}
    />
  );
  const paymentsInsightsSection = (
    <InsightsPaymentsCard
      error={commandCenterPaymentsError}
      isLoading={paymentsReportLoading}
      reportHref={calmStateReportHref}
      response={commandCenterPaymentsResponse}
    />
  );
  const commandCenterAccountName = selectedReportAccount?.label
    || selectedWorkspace?.name
    || (selectedAccountIds.length === 1 ? 'Selected ad account' : 'All accounts');
  const commandCenterAccountPlatform = selectedReportAccount ? getPlatformLabel(selectedReportAccount.platform) : undefined;
  const insightsCommandCenterViewModel = useMemo(() => buildInsightsCommandCenterViewModel({
    accountName: commandCenterAccountName,
    accountPlatform: commandCenterAccountPlatform,
    coverageLabel,
    freshnessLabel,
    insightsScopeLabel,
    paymentsError: commandCenterPaymentsError,
    paymentsReportHref: calmStateReportHref,
    paymentsResponse: commandCenterPaymentsResponse,
    rankedInsights,
    response: visibleInsights || null,
    selectedRange,
    showAccountContext,
  }), [
    calmStateReportHref,
    commandCenterAccountName,
    commandCenterAccountPlatform,
    coverageLabel,
    freshnessLabel,
    insightsScopeLabel,
    commandCenterPaymentsError,
    commandCenterPaymentsResponse,
    rankedInsights,
    selectedRange,
    showAccountContext,
    visibleInsights,
  ]);
  const commandCenterControls = (
    <div className="filter-control insights-home-card__control">
      <span className="filter-control__label">Ad accounts</span>
      <AccountMultiSelect
        disabled={integrationsLoading || reportConfigLoading}
        emptyLabel="Full reporting scope"
        label="Ad accounts"
        onChange={setSelectedAccountIds}
        options={accountOptions}
        selectedIds={selectedAccountIds}
      />
    </div>
  );
  const accessRequiredEmptyState = <WorkspaceAccessPrompt readOnly={isWorkspaceReadOnly} />;
  const commandCenterEmptyState = accessRequired ? accessRequiredEmptyState : showInsightsUnavailableState ? (
    <InsightsEmptyStateCard
      detail="We could not load the latest insight view for this range. Retry from the controls above, or open Reports while this refresh issue is being resolved."
      isLoading={loading}
      onRefresh={() => void handleApplyFilters()}
      reportHref={calmStateReportHref}
      title="Insights are temporarily unavailable"
    />
  ) : (
    <InsightsEmptyStateCard
      detail={calmStateDetail}
      isLoading={loading}
      onRefresh={() => void handleApplyFilters()}
      reportHref={calmStateReportHref}
      title={calmStateTitle}
    />
  );
  const paymentAlertsSection = !accessRequired && !paymentsReportLoading && commandCenterPaymentsResponse?.insights.length ? paymentsInsightsSection : null;
  const insightsTabs = (
    <nav aria-label="Insights sections" className="business-report-tabs">
      <div className="business-report-tabs__links">
        {INSIGHTS_PAGE_TABS.map((tab) => {
          const isActive = tab.id === activeInsightsTab;

          return (
            <Link
              aria-current={isActive ? 'page' : undefined}
              className={isActive ? 'is-active' : ''}
              key={tab.id}
              to={buildInsightsTabTo(tab.id, searchParams)}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );

  async function loadInsightsExperience(accountIds: string[], range: DateRangeValue, forceFresh = false) {
    setValidationError(null);
    storeInsightsAccountSelection(accountIds);
    await Promise.all([loadInsights(accountIds, range, forceFresh), loadMemory()]);
  }

  async function loadIntegrations() {
    const requestWorkspaceId = selectedWorkspaceId;

    if (!token || requestWorkspaceId !== activeWorkspaceIdRef.current) {
      return [] as IntegrationItem[];
    }

    const requestId = latestIntegrationsRequestId.current + 1;
    latestIntegrationsRequestId.current = requestId;
    const canApplyResult = () => requestId === latestIntegrationsRequestId.current && requestWorkspaceId === activeWorkspaceIdRef.current;

    setIntegrationsLoading(true);
    try {
      const nextIntegrations = await adPulseApi.getIntegrations(token, requestWorkspaceId);
      if (!canApplyResult()) {
        return [] as IntegrationItem[];
      }

      setIntegrations(nextIntegrations);
      return nextIntegrations;
    } catch (loadError) {
      if (canApplyResult()) {
        captureFrontendException(loadError, { area: 'insights_integrations_load' });
      }
      return [] as IntegrationItem[];
    } finally {
      if (canApplyResult()) {
        setIntegrationsLoading(false);
      }
    }
  }

  async function loadReportConfig() {
    const requestWorkspaceId = selectedWorkspaceId;

    if (!token || requestWorkspaceId !== activeWorkspaceIdRef.current) {
      return null;
    }

    const requestId = latestReportConfigRequestId.current + 1;
    latestReportConfigRequestId.current = requestId;
    const canApplyResult = () => requestId === latestReportConfigRequestId.current && requestWorkspaceId === activeWorkspaceIdRef.current;

    setReportConfigLoading(true);
    try {
      const nextReportConfig = await adPulseApi.getReportConfig(token, requestWorkspaceId);
      if (!canApplyResult()) {
        return null;
      }

      setReportConfig(nextReportConfig);
      return nextReportConfig;
    } catch (loadError) {
      if (canApplyResult()) {
        captureFrontendException(loadError, { area: 'insights_report_config_load' });
        setReportConfig(null);
      }
      return null;
    } finally {
      if (canApplyResult()) {
        setReportConfigLoading(false);
      }
    }
  }

  function openBusinessChangeDialog(date = getDefaultChangeDateForRange(selectedRange, reportingTimezone)) {
    if (isWorkspaceReadOnly) {
      setChangeMarkerActionError(workspaceReadOnlyMessage);
      setChangeMarkerActionMessage(null);
      return;
    }

    setChangeMarkerFormState(buildDefaultBusinessChangeFormState(date));
    setChangeMarkerActionError(null);
    setChangeMarkerActionMessage(null);
    setChangeDialogOpen(true);
  }

  function closeBusinessChangeDialog() {
    if (changeMarkerActionLoading !== 'idle') {
      return;
    }

    setChangeDialogOpen(false);
    setChangeMarkerActionError(null);
  }

  function buildBusinessChangePayload(): ChangeMarkerInput | null {
    if (!changeMarkerFormState.date) {
      setChangeMarkerActionError('Choose a date for this change');
      return null;
    }

    return {
      category: changeMarkerFormState.category || null,
      date: changeMarkerFormState.date,
      note: changeMarkerFormState.note.trim() || null,
      type: changeMarkerFormState.type,
    };
  }

  async function saveBusinessChange() {
    if (isWorkspaceReadOnly) {
      setChangeMarkerActionError(workspaceReadOnlyMessage);
      setChangeMarkerActionMessage(null);
      return;
    }

    if (!token) {
      return;
    }

    const payload = buildBusinessChangePayload();
    if (!payload) {
      return;
    }

    try {
      setChangeMarkerActionLoading('saving');
      setChangeMarkerActionError(null);
      setChangeMarkerActionMessage(null);
      const marker = await adPulseApi.createChangeMarker(token, payload, selectedWorkspaceId);
      if (selectedWorkspaceId !== activeWorkspaceIdRef.current) return;
      addChangeMarker(marker);
      setChangeDialogOpen(false);
      setChangeMarkerActionMessage('Change saved.');
      trackEvent('change_marker_created', { source: 'insights_top_nav', type: payload.type, category: payload.category });
    } catch (saveError) {
      captureFrontendException(saveError, { area: 'insights_change_marker_create' });
      setChangeMarkerActionError(saveError instanceof Error ? saveError.message : 'Unable to save the change');
      setChangeMarkerActionMessage(null);
    } finally {
      setChangeMarkerActionLoading('idle');
    }
  }

  useEffect(() => {
    const requestWorkspaceId = selectedWorkspaceId;
    let isActive = true;
    const hasExplicitRange = initialSearch.has('startDate') || initialSearch.has('endDate');
    if (hasExplicitRange && initialViewState.selectedAccountIds.length === 0) {
      void loadInsightsExperience([], initialViewState.selectedRange);
      void loadIntegrations();
      void loadReportConfig();
      return;
    }

    void (async () => {
      const [nextIntegrations, nextReportConfig] = await Promise.all([loadIntegrations(), loadReportConfig()]);
      if (!isActive || requestWorkspaceId !== activeWorkspaceIdRef.current) return;

      const nextRange = hasExplicitRange ? initialViewState.selectedRange
        : readInitialInsightsViewState(initialSearch, nextReportConfig?.timezone || 'UTC').selectedRange;
      const hasLinkedScope = initialSearch.has('workspaceId') || getSelectedAccountIdsFromSearch(initialSearch).length > 0;
      const nextSelectedAccountIds = hasLinkedScope ? initialViewState.selectedAccountIds : resolveInsightsSelectedAccountIds(
        initialViewState.selectedAccountIds, buildInsightsAccountOptions(nextIntegrations, nextReportConfig),
      );
      setSelectedRange(nextRange);
      setSelectedAccountIds((current) => (
        areAccountSelectionsEqual(current, nextSelectedAccountIds) ? current : nextSelectedAccountIds
      ));
      await loadInsightsExperience(nextSelectedAccountIds, nextRange);
    })();
    return () => {
      isActive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per workspace and session; the loader is a new function on each render
  }, [initialSearch, initialViewState, selectedWorkspaceId, token]);

  async function applyInsightsRange(nextRange: DateRangeValue) {
    if (!token) {
      return;
    }

    const validationError = validateReportDateRange(nextRange.startDate, nextRange.endDate, {
      missingDatesMessage: 'Select both start and end dates',
    });
    if (validationError) {
      setValidationError(validationError);
      return;
    }

    const nextSearchParams = buildInsightsSearchParams(nextRange, selectedAccountIds, activeInsightsTab);

    setSelectedRange(nextRange);
    writeStoredSharedDateRange(nextRange, reportingTimezone);
    setSearchParams(nextSearchParams, { replace: true });
    trackEvent('insights_filters_applied', {
      startDate: nextRange.startDate,
      endDate: nextRange.endDate,
      accountIds: selectedAccountIds,
    });
    await loadInsightsExperience(selectedAccountIds, nextRange, true);
  }

  async function handleApplyFilters() {
    await applyInsightsRange(selectedRange);
  }

  useTopNavDateRangeControl({
    disabled: loading,
    id: 'insights',
    label: 'Global date range',
    onApply: (range) => void applyInsightsRange(range),
    timezone: reportingTimezone,
    value: selectedRange,
  });

  useTopNavActionControl({
    disabled: changeMarkerActionLoading !== 'idle' || isWorkspaceReadOnly,
    id: 'insights',
    label: isWorkspaceReadOnly ? 'Read-only' : '+ Change',
    onClick: () => openBusinessChangeDialog(),
  });

  useEffect(() => {
    if (!visibleInsights || loading || rankedInsights.length === 0) {
      return;
    }

    const insightPayload = rankedInsights.slice(0, 5).map((insight, index) => buildInsightTelemetryPayload(insight, {
      rank: index + 1,
      section: index < actionCenterInsights.length ? 'action_center' : getInsightSectionKey(insight),
      featured: index < actionCenterInsights.length,
    }));
    const signature = JSON.stringify({
      start: visibleInsights.range.start,
      end: visibleInsights.range.end,
      insightKeys: insightPayload.map((entry) => `${entry.insightId}:${entry.priorityScore}:${entry.rank}:${entry.section}`),
    });

    if (latestInsightsTelemetrySignature.current === signature) {
      return;
    }

    latestInsightsTelemetrySignature.current = signature;
    trackEvent('insights_ranked_viewed', {
      startDate: visibleInsights.range.start,
      endDate: visibleInsights.range.end,
      selectedAccountCount: selectedAccountIds.length,
      totalInsights: rankedInsights.length,
      topInsightId: rankedInsights[0]?.id || null,
      insights: insightPayload,
    });
  }, [actionCenterInsights.length, loading, rankedInsights, selectedAccountIds.length, visibleInsights]);

  return (
    <div className="page-stack insights-dashboard-page">
      <CommandCenter
        dataSourceLabel={describeReportDataSource(visibleInsights?.provenance)}
        dataWarnings={visibleInsights?.provenance?.warnings}
        controls={commandCenterControls}
        emptyState={commandCenterEmptyState}
        error={!accessRequired ? error : null}
        isLoading={loading && !visibleInsights}
        onRefresh={() => void handleApplyFilters()}
        paymentAlertsSection={activeInsightsTab === 'general' ? paymentAlertsSection : null}
        tabs={insightsTabs}
        viewModel={insightsCommandCenterViewModel}
      >
        {activeInsightsTab === 'business-memory' ? (
          <div className="insights-anchor" id="insights-changes">{changeOutcomesSection}</div>
        ) : undefined}
      </CommandCenter>
      <ChangeMarkerDialog
        accountOptions={[]}
        activeMarker={null}
        activeMarkerScopeSummary={null}
        editingMarker={false}
        endDate={selectedRange.endDate}
        isOpen={changeDialogOpen}
        markerActionError={changeMarkerActionError}
        markerActionLoading={changeMarkerActionLoading}
        markerActionMessage={changeMarkerActionMessage}
        markerCampaignOptions={[]}
        markerFormState={changeMarkerFormState}
        onClose={closeBusinessChangeDialog}
        onDelete={() => undefined}
        onEdit={() => undefined}
        onFormStateChange={(next) => setChangeMarkerFormState((current) => ({ ...current, ...next }))}
        onSave={() => void saveBusinessChange()}
        onSelectMarker={() => undefined}
        selectedMarkerPeers={[]}
        showAccountField={false}
        showCampaignField
        startDate={selectedRange.startDate}
      />
    </div>
  );
}
