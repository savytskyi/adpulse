import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { adPulseApi } from '../lib/api';
import type { ReportDataset } from '../lib/reportTabData';
import { useReportRequest } from './useReportRequest';
import { type AudienceCalculationMode } from '../services/reports/funnelImpactModels';
import { type ReportFocusQueryState } from '../lib/reportFocus';
import { buildReportUrlSearch } from '../lib/reportUrlState';
import { getSelectedRunDateRange, type ReportViewState } from '../lib/reportViewState';
import { captureFrontendException, trackEvent } from '../lib/telemetry';
import { validateReportDateRange } from '../lib/reportDateRange';
import { defaultReportAttributionModel, type ReportAttributionModel } from '../lib/reportAttribution';
import { resolveReportAccountScope } from '../lib/reportAccounts';
import { getDefaultLastTwoWeeksDateRange, readStoredSharedDateRangeState, type DateRangeValue } from '../lib/dateRanges';
import type {
  IntegrationItem,
  LatestReport,
  ReportConfig,
  ReportGenerationOptions,
} from '../lib/types';

interface InitialReportQueryState {
  hasDateOverride: boolean;
  hasStoredDateRange: boolean;
  runId: string | null;
}

interface UseReportsPageDataParams {
  audienceCalculationMode: AudienceCalculationMode;
  datasets: ReadonlySet<ReportDataset>;
  endDate: string;
  initialQueryState: InitialReportQueryState;
  reportFocus: ReportFocusQueryState;
  searchQuery: string;
  selectedAttributionModel: ReportAttributionModel;
  selectedReportAdAccountIds?: string[];
  selectedPlatform: ReportViewState['selectedPlatform'];
  selectedStatus: ReportViewState['selectedStatus'];
  canWrite?: boolean;
  setDateRange: Dispatch<SetStateAction<DateRangeValue | null>>;
  startDate: string;
  token: string | null;
  workspaceId?: string | null;
}

const emptyIntegrations: IntegrationItem[] = [];

function buildLoadNotice(label: string, loadError: unknown, fallbackMessage: string) {
  return `${label} unavailable: ${loadError instanceof Error ? loadError.message : fallbackMessage}.`;
}

export function useReportsPageData({
  audienceCalculationMode,
  datasets,
  endDate,
  initialQueryState,
  reportFocus,
  searchQuery,
  selectedAttributionModel,
  selectedReportAdAccountIds,
  selectedPlatform: preferredPlatform,
  selectedStatus,
  canWrite = true,
  setDateRange,
  startDate,
  token,
  workspaceId,
}: UseReportsPageDataParams) {
  const [selectedRun, setSelectedRun] = useState<LatestReport | null>(null);
  const [linkedRunId, setLinkedRunId] = useState<string | null>(initialQueryState.runId);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loadingRunId, setLoadingRunId] = useState<string | null>(initialQueryState.runId);
  const [reportActionState, setReportActionState] = useState<'idle' | 'preview' | 'resend' | 'send'>('idle');
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [reportsLoaded, setReportsLoaded] = useState(false);
  const [reportConfig, setReportConfig] = useState<ReportConfig | null>(null);
  const openRunRequestIdRef = useRef(0);
  const setupRequestId = useRef(0);
  const reportActionPending = useRef(false);
  const isMountedRef = useRef(true);
  const activeWorkspaceIdRef = useRef<string | null>(workspaceId ?? null);
  const dataWorkspaceIdRef = useRef<string | null>(null);
  activeWorkspaceIdRef.current = workspaceId ?? null;

  function isCurrentWorkspace(requestWorkspaceId: string | null) {
    return isMountedRef.current && activeWorkspaceIdRef.current === requestWorkspaceId;
  }

  function applySelectedRun(run: LatestReport | null, options?: { linkedRunId?: string | null; syncRange?: boolean }) {
    const syncRange = options?.syncRange ?? true;
    setSelectedRun(run);
    if (options && Object.prototype.hasOwnProperty.call(options, 'linkedRunId')) {
      setLinkedRunId(options.linkedRunId ?? null);
    } else if (!run) {
      setLinkedRunId(null);
    }

    const runDateRange = getSelectedRunDateRange(run);
    if (runDateRange && syncRange) {
      setDateRange(runDateRange);
    }
  }

  const requestScope = token ? JSON.stringify([token, workspaceId]) : null;
  const history = useReportRequest({
    key: requestScope && datasets.has('savedRuns') ? JSON.stringify([requestScope, historyRevision]) : null,
    load: (signal) => adPulseApi.listReportRuns(token!, workspaceId, signal),
    fallbackError: 'Unable to load recent runs',
    context: { area: 'reports_history_load' },
  });
  const integrations = useReportRequest({
    key: requestScope && (datasets.has('adAnalytics') || datasets.has('savedRuns')) ? requestScope : null,
    load: () => adPulseApi.getIntegrations(token!, workspaceId),
    fallbackError: 'Unable to load connected account options',
    context: { area: 'reports_integrations_load' },
  });
  const historicalScope = Boolean(linkedRunId || selectedRun || reportFocus.campaignId || reportFocus.entityId);
  const accountScope = useMemo(() => resolveReportAccountScope({
    platform: preferredPlatform,
    selections: selectedReportAdAccountIds ?? [],
    integrations: integrations.response,
    historical: historicalScope,
  }), [historicalScope, integrations.response, preferredPlatform, selectedReportAdAccountIds]);
  const { selectedAccountId, selectedPlatform } = accountScope;
  const audience = useReportRequest({
    key: requestScope && datasets.has('audienceConnections') ? requestScope : null,
    load: () => adPulseApi.getAudienceConnectionsOverview(token!, workspaceId),
    fallbackError: 'Unable to load connected audience options',
    context: { area: 'reports_audience_connections_load' },
  });
  const organicSocial = useReportRequest({
    key: requestScope && datasets.has('audienceConnections') ? requestScope : null,
    load: () => adPulseApi.getOrganicSocialConnections(token!, workspaceId),
    fallbackError: 'Unable to load connected audience channel options',
    context: { area: 'reports_organic_social_connections_load' },
  });
  const payment = useReportRequest({
    key: requestScope && datasets.has('paymentConnections') ? requestScope : null,
    load: () => adPulseApi.getPaymentConnectionsOverview(token!, workspaceId),
    fallbackError: 'Unable to load connected payment options',
    context: { area: 'reports_payment_connections_load' },
  });
  const adStatus = useReportRequest({
    key: requestScope && datasets.has('adStatus') ? requestScope : null,
    load: (signal) => adPulseApi.getReportAdStatus(token!, workspaceId, signal),
    fallbackError: 'Unable to load ad account status',
    context: { area: 'reports_status_load' },
  });
  const [setupNotices, setSetupNotices] = useState<string[]>([]);

  async function loadReports() {
    if (!token) return;
    const requestWorkspaceId = workspaceId ?? null;
    const setupId = ++setupRequestId.current;
    const workspaceChanged = dataWorkspaceIdRef.current !== requestWorkspaceId;
    if (workspaceChanged) {
      openRunRequestIdRef.current += 1;
      setReportConfig(null);
      setReportsLoaded(false);
      applySelectedRun(null, { linkedRunId: initialQueryState.runId, syncRange: false });
      setActionError(null);
      setActionMessage(null);
      setLoadingRunId(null);
    }
    const requestId = openRunRequestIdRef.current;
    const runId = initialQueryState.runId;
    const mayApply = () => setupRequestId.current === setupId && isCurrentWorkspace(requestWorkspaceId);
    setSetupNotices([]);

    // Dates and comparison depend on settings only. Account discovery and saved details
    // can finish independently of the visible data.
    const loadConfig = async () => {
      let timezone = 'UTC';
      try {
        const config = await adPulseApi.getReportConfig(token, requestWorkspaceId);
        if (!mayApply()) return;
        setReportConfig(config);
        timezone = config.timezone || 'UTC';
      } catch (error) {
        if (!mayApply()) return;
        captureFrontendException(error, { area: 'reports_config_load' });
        setSetupNotices((current) => [...current, buildLoadNotice('Report settings', error, 'Unable to load report settings')]);
      } finally {
        if (mayApply()) {
          if (!initialQueryState.hasDateOverride) {
            const { range } = readStoredSharedDateRangeState(getDefaultLastTwoWeeksDateRange(timezone), timezone);
            setDateRange((selected) => selected ?? range);
          }
          dataWorkspaceIdRef.current = requestWorkspaceId;
          setReportsLoaded(true);
        }
      }
    };
    const loadLinkedRun = async () => {
      if (!runId) return;
      setLoadingRunId(runId);
      try {
        const run = await adPulseApi.getReportRun(token, runId, requestWorkspaceId);
        if (mayApply() && openRunRequestIdRef.current === requestId) {
          applySelectedRun(run, { linkedRunId: runId, syncRange: !initialQueryState.hasDateOverride });
        }
      } catch (error) {
        if (mayApply() && openRunRequestIdRef.current === requestId) {
          captureFrontendException(error, { area: 'reports_selected_run_load', runId });
          setLinkedRunId(null);
          setSetupNotices((current) => [...current, buildLoadNotice('Linked report snapshot', error, 'Unable to load the linked saved report')]);
        }
      } finally {
        if (mayApply() && openRunRequestIdRef.current === requestId) setLoadingRunId(null);
      }
    };

    await Promise.all([loadConfig(), workspaceChanged || !reportsLoaded ? loadLinkedRun() : null]);
  }

  function getReportGenerationOptions(): ReportGenerationOptions | null {
    const validationMessage = validateReportDateRange(startDate, endDate, {
      missingDatesMessage: 'Select both start and end dates before generating a report',
    });

    if (validationMessage) {
      setActionError(validationMessage);
      setActionMessage(null);
      return null;
    }

    return {
      startDate,
      endDate,
      ...accountScope.request,
      ...(selectedStatus !== 'all' ? { status: selectedStatus } : {}),
      ...(selectedAttributionModel !== defaultReportAttributionModel ? { attributionModel: selectedAttributionModel } : {}),
    };
  }

  async function handlePreview() {
    if (!token || reportActionPending.current) {
      return;
    }

    const requestWorkspaceId = workspaceId ?? null;

    if (!canWrite) {
      setActionError('Only the workspace owner can preview report delivery.');
      setActionMessage(null);
      return;
    }

    try {
      reportActionPending.current = true;
      setReportActionState('preview');
      setActionError(null);
      setActionMessage(null);
      const options = getReportGenerationOptions();
      if (!options) {
        return;
      }

      const preview = await adPulseApi.previewReport(token, options, requestWorkspaceId);
      if (!isCurrentWorkspace(requestWorkspaceId)) {
        return;
      }

      trackEvent('report_preview_requested');
      openRunRequestIdRef.current += 1;
      setLoadingRunId(null);
      applySelectedRun(preview, { linkedRunId: preview.id });
      setHistoryRevision((current) => current + 1);
      setActionMessage('Preview ready.');
    } catch (previewError) {
      captureFrontendException(previewError, { area: 'report_preview' });
      if (isCurrentWorkspace(requestWorkspaceId)) {
        setActionError(previewError instanceof Error ? previewError.message : 'Unable to preview report');
        setActionMessage(null);
      }
    } finally {
      reportActionPending.current = false;
      if (isMountedRef.current) {
        setReportActionState('idle');
      }
    }
  }

  async function handleSendNow() {
    if (!token || reportActionPending.current) {
      return;
    }

    const requestWorkspaceId = workspaceId ?? null;

    if (!canWrite) {
      setActionError('Only the workspace owner can send reports.');
      setActionMessage(null);
      return;
    }

    try {
      reportActionPending.current = true;
      setReportActionState('send');
      setActionError(null);
      setActionMessage(null);
      const options = getReportGenerationOptions();
      if (!options) {
        return;
      }

      const run = await adPulseApi.sendReportNow(token, options, requestWorkspaceId);
      if (!isCurrentWorkspace(requestWorkspaceId)) {
        return;
      }

      trackEvent('report_send_now_requested');
      openRunRequestIdRef.current += 1;
      setLoadingRunId(null);
      applySelectedRun(run, { linkedRunId: run.id });
      setHistoryRevision((current) => current + 1);
      // The report is generated either way. Say so when it reached nobody, or only some of the channels.
      const requested = run.deliveryChannels || [];
      const delivered = run.deliveredChannels;
      if (delivered && delivered.length === 0) {
        setActionError(requested.length === 0
          ? 'The report was generated, but no delivery channel is enabled. Enable email or Telegram in Settings.'
          : `The report was generated, but not delivered by ${requested.join(' or ')}. Check report delivery in Settings.`);
      } else if (delivered && delivered.length < requested.length) {
        setActionMessage(`Report sent by ${delivered.join(' and ')} only.`);
      } else {
        setActionMessage('Report sent.');
      }
    } catch (sendError) {
      captureFrontendException(sendError, { area: 'report_send_now' });
      if (isCurrentWorkspace(requestWorkspaceId)) {
        setActionError(sendError instanceof Error ? sendError.message : 'Unable to send report');
        setActionMessage(null);
      }
    } finally {
      reportActionPending.current = false;
      if (isMountedRef.current) {
        setReportActionState('idle');
      }
    }
  }

  async function handleResendLast() {
    if (!token || reportActionPending.current) {
      return;
    }

    const requestWorkspaceId = workspaceId ?? null;

    if (!canWrite) {
      setActionError('Only the workspace owner can resend reports.');
      setActionMessage(null);
      return;
    }

    try {
      reportActionPending.current = true;
      setReportActionState('resend');
      setActionError(null);
      setActionMessage(null);
      await adPulseApi.resendLatestReport(token, requestWorkspaceId);
      if (!isCurrentWorkspace(requestWorkspaceId)) {
        return;
      }

      trackEvent('report_resend_requested');
      setActionMessage('Latest report resent.');
    } catch (resendError) {
      captureFrontendException(resendError, { area: 'report_resend_latest' });
      if (isCurrentWorkspace(requestWorkspaceId)) {
        setActionError(resendError instanceof Error ? resendError.message : 'Unable to resend the last report');
      }
    } finally {
      reportActionPending.current = false;
      if (isMountedRef.current) {
        setReportActionState('idle');
      }
    }
  }

  async function handleOpenRun(runId: string) {
    if (!token) {
      return;
    }

    const requestId = openRunRequestIdRef.current + 1;
    openRunRequestIdRef.current = requestId;
    const requestWorkspaceId = workspaceId ?? null;
    const canApplyOpenRunResult = () => openRunRequestIdRef.current === requestId && isCurrentWorkspace(requestWorkspaceId);

    setLoadingRunId(runId);
    try {
      setActionError(null);
      const run = await adPulseApi.getReportRun(token, runId, requestWorkspaceId);
      if (canApplyOpenRunResult()) {
        applySelectedRun(run, { linkedRunId: runId });
        trackEvent('report_run_opened', { runId });
      }
    } catch (loadError) {
      captureFrontendException(loadError, { area: 'report_run_open', runId });
      if (canApplyOpenRunResult()) {
        setActionError(loadError instanceof Error ? loadError.message : 'Unable to open report run');
      }
    } finally {
      if (canApplyOpenRunResult()) {
        setLoadingRunId(null);
      }
    }
  }

  async function handleExport(runId: string) {
    if (!token) {
      return;
    }

    const requestWorkspaceId = workspaceId ?? null;

    try {
      setActionError(null);
      await adPulseApi.downloadReportCsv(token, runId, requestWorkspaceId);
      if (isCurrentWorkspace(requestWorkspaceId)) {
        trackEvent('report_csv_exported', { runId });
      }
    } catch (downloadError) {
      captureFrontendException(downloadError, { area: 'report_csv_export', runId });
      if (isCurrentWorkspace(requestWorkspaceId)) {
        setActionError(downloadError instanceof Error ? downloadError.message : 'Unable to export the report CSV');
      }
    }
  }

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per workspace and session; the loader is a new function on each render
  }, [token, workspaceId]);

  // The tab links do not carry the current filters, so a tab change writes them to its URL again.
  const pathname = typeof window === 'undefined' ? '' : window.location.pathname;
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    if (!reportsLoaded || (initialQueryState.runId && loadingRunId)) {
      return;
    }

    const nextSearch = buildReportUrlSearch({
      audienceCalculationMode,
      attributionModel: selectedAttributionModel,
      endDate,
      focus: reportFocus,
      runId: linkedRunId,
      searchQuery,
      selectedAccountId,
      selectedPlatform,
      selectedStatus,
      startDate,
    });

    if (nextSearch === window.location.search) {
      return;
    }

    window.history.replaceState(window.history.state, '', `${window.location.pathname}${nextSearch}${window.location.hash}`);
  }, [audienceCalculationMode, endDate, initialQueryState.runId, linkedRunId, loadingRunId, pathname, reportFocus, reportsLoaded, searchQuery, selectedAccountId, selectedAttributionModel, selectedPlatform, selectedStatus, startDate]);

  const isSelectedWorkspace = dataWorkspaceIdRef.current === (workspaceId ?? null);
  const loadNotices = [
    ...setupNotices,
    ...([
      ['Recent runs', history.error],
      ['Account options', integrations.error],
      ['Audience account options', audience.error],
      ['Audience channel options', organicSocial.error],
      ['Payment account options', payment.error],
    ] as const).flatMap(([label, error]) => error ? [`${label} unavailable: ${error}`] : []),
  ];
  return {
    accountScope,
    adStatus: adStatus.response,
    actionError,
    actionMessage,
    applySelectedRun,
    audienceConnections: audience.response,
    deliveryChannels: reportConfig?.deliveryChannels ?? [],
    handleExport,
    handleOpenRun,
    handlePreview,
    handleResendLast,
    handleSendNow,
    integrations: integrations.response ?? emptyIntegrations,
    integrationsReady: integrations.response !== null,
    linkedRunId,
    loadNotices,
    loadReports,
    loadingRunId,
    organicSocialConnections: organicSocial.response,
    paymentConnections: payment.response,
    reportActionState,
    reportConfig,
    reportsLoaded: isSelectedWorkspace && reportsLoaded,
    runs: history.response ?? [],
    runsLoading: history.loading,
    selectedRun: isSelectedWorkspace ? selectedRun : null,
  };
}
