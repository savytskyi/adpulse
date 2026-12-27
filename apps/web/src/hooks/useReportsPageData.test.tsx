import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportDataset } from '../lib/reportTabData';
import { useReportsPageData } from './useReportsPageData';
import type { IntegrationItem, LatestReport, ReportConfig, ReportRunListItem } from '../lib/types';

const { adPulseApiMock, captureFrontendExceptionMock, trackEventMock } = vi.hoisted(() => ({
  adPulseApiMock: {
    getIntegrations: vi.fn(),
    getAudienceConnectionsOverview: vi.fn(),
    getOrganicSocialConnections: vi.fn(),
    getPaymentConnectionsOverview: vi.fn(),
    getLatestReport: vi.fn(),
    getReportAdStatus: vi.fn(),
    getReportConfig: vi.fn(),
    getReportRun: vi.fn(),
    listReportRuns: vi.fn(),
    previewReport: vi.fn(),
    resendLatestReport: vi.fn(),
    sendReportNow: vi.fn(),
    downloadReportCsv: vi.fn(),
  },
  captureFrontendExceptionMock: vi.fn(),
  trackEventMock: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  adPulseApi: adPulseApiMock,
}));

vi.mock('../lib/telemetry', () => ({
  captureFrontendException: captureFrontendExceptionMock,
  trackEvent: trackEventMock,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

function buildRun(id: string): LatestReport {
  return {
    id,
    createdAt: `2026-04-${id === 'run-b' ? '12' : '11'}T10:00:00.000Z`,
    currency: 'USD',
    summary: { spend: 0 } as any,
    message: null,
    rows: [],
    issues: [],
    topCampaigns: [],
    periodStart: '2026-04-01T00:00:00.000Z',
    periodEnd: '2026-04-07T00:00:00.000Z',
    comparisonStart: null,
    comparisonEnd: null,
  } as LatestReport;
}

const testDatasets = new Set<ReportDataset>(['savedRuns', 'audienceConnections', 'paymentConnections']);

function renderReportsHook(overrides: Partial<Parameters<typeof useReportsPageData>[0]> = {}) {
  const setDateRange = vi.fn();
  const hook = renderHook(() => useReportsPageData({
    audienceCalculationMode: 'new_audience',
    canWrite: overrides.canWrite,
    datasets: overrides.datasets ?? testDatasets,
    endDate: overrides.endDate ?? '2026-04-14',
    initialQueryState: {
      hasDateOverride: false,
      hasStoredDateRange: false,
      runId: null,
      ...overrides.initialQueryState,
    },
    reportFocus: overrides.reportFocus ?? { campaignId: null, campaignName: null, entityId: null, entityLevel: null, entityName: null },
    searchQuery: overrides.searchQuery ?? '',
    selectedAttributionModel: overrides.selectedAttributionModel ?? 'last_click',
    selectedPlatform: overrides.selectedPlatform ?? 'all',
    selectedStatus: overrides.selectedStatus ?? 'all',
    setDateRange: overrides.setDateRange ?? setDateRange,
    startDate: overrides.startDate ?? '2026-04-01',
    token: overrides.token === undefined ? 'token-1' : overrides.token,
    workspaceId: overrides.workspaceId ?? 'workspace-1',
  }));

  return {
    ...hook,
    setDateRange,
  };
}

describe('useReportsPageData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adPulseApiMock.getLatestReport.mockResolvedValue(buildRun('latest'));
    adPulseApiMock.listReportRuns.mockResolvedValue([]);
    adPulseApiMock.getIntegrations.mockResolvedValue([]);
    adPulseApiMock.getAudienceConnectionsOverview.mockResolvedValue({ statuses: [], sources: [] });
    adPulseApiMock.getOrganicSocialConnections.mockResolvedValue({ statuses: [], connections: [] });
    adPulseApiMock.getPaymentConnectionsOverview.mockResolvedValue({ statuses: [] });
    adPulseApiMock.getReportConfig.mockResolvedValue({
      comparisonMode: 'previousPeriod',
      deliveryChannels: [],
    });
    adPulseApiMock.previewReport.mockResolvedValue(buildRun('preview'));
    adPulseApiMock.sendReportNow.mockResolvedValue(buildRun('sent'));
    adPulseApiMock.resendLatestReport.mockResolvedValue(undefined);
    adPulseApiMock.downloadReportCsv.mockResolvedValue(undefined);
    window.history.replaceState(null, '', '/reports');
  });

  it('blocks report delivery mutations for read-only guests', async () => {
    const { result } = renderReportsHook({ canWrite: false });

    await act(async () => {
      await result.current.handlePreview();
    });
    expect(result.current.actionError).toBe('Only the workspace owner can preview report delivery.');

    await act(async () => {
      await result.current.handleSendNow();
    });
    expect(result.current.actionError).toBe('Only the workspace owner can send reports.');

    await act(async () => {
      await result.current.handleResendLast();
    });
    expect(result.current.actionError).toBe('Only the workspace owner can resend reports.');

    expect(adPulseApiMock.previewReport).not.toHaveBeenCalled();
    expect(adPulseApiMock.sendReportNow).not.toHaveBeenCalled();
    expect(adPulseApiMock.resendLatestReport).not.toHaveBeenCalled();
  });

  it('keeps available report shell data when non-critical report loads fail', async () => {
    adPulseApiMock.listReportRuns.mockRejectedValueOnce(new Error('History offline'));
    adPulseApiMock.getIntegrations.mockRejectedValueOnce('integration timeout');
    adPulseApiMock.getReportConfig.mockRejectedValueOnce(new Error('Config offline'));

    const { result } = renderReportsHook();

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    expect(result.current.selectedRun).toBeNull();
    expect(result.current.runs).toEqual([]);
    expect(result.current.integrations).toEqual([]);
    expect(result.current.reportConfig).toBeNull();
    expect(result.current.deliveryChannels).toEqual([]);
    expect(result.current.loadNotices).toEqual([
      'Report settings unavailable: Config offline.',
      'Recent runs unavailable: History offline',
      'Account options unavailable: Unable to load connected account options',
    ]);
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), { area: 'reports_history_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('integration timeout', { area: 'reports_integrations_load' });
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), { area: 'reports_config_load' });
  });

  it('reloads report shell data when the active workspace changes', async () => {
    const overrides = { workspaceId: 'workspace-1' };
    const { rerender, result } = renderReportsHook(overrides);

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));
    expect(adPulseApiMock.getLatestReport).not.toHaveBeenCalled();
    expect(adPulseApiMock.listReportRuns).toHaveBeenNthCalledWith(1, 'token-1', 'workspace-1', expect.any(AbortSignal));
    expect(adPulseApiMock.getReportConfig).toHaveBeenNthCalledWith(1, 'token-1', 'workspace-1');

    overrides.workspaceId = 'workspace-2';
    rerender();

    await waitFor(() => expect(adPulseApiMock.listReportRuns).toHaveBeenCalledTimes(2));
    expect(adPulseApiMock.listReportRuns).toHaveBeenCalledTimes(2);
    expect(adPulseApiMock.getReportConfig).toHaveBeenCalledTimes(2);
    expect(adPulseApiMock.listReportRuns).toHaveBeenNthCalledWith(2, 'token-1', 'workspace-2', expect.any(AbortSignal));
    expect(adPulseApiMock.getReportConfig).toHaveBeenNthCalledWith(2, 'token-1', 'workspace-2');
  });

  it('loads settings without waiting for the saved list or retrieving detail', async () => {
    const history = deferred<ReportRunListItem[]>();
    adPulseApiMock.listReportRuns.mockReturnValueOnce(history.promise);
    const { result } = renderReportsHook();

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));
    expect(result.current.runsLoading).toBe(true);
    expect(adPulseApiMock.getReportRun).not.toHaveBeenCalled();
    expect(adPulseApiMock.getLatestReport).not.toHaveBeenCalled();
    await act(async () => history.resolve([]));
    expect(result.current.runsLoading).toBe(false);
  });

  it('ignores saved-run responses from the previous workspace after a workspace switch', async () => {
    const staleRun = deferred<LatestReport>();
    adPulseApiMock.getReportRun.mockReturnValueOnce(staleRun.promise);
    const overrides = { workspaceId: 'workspace-1' };
    const { rerender, result } = renderReportsHook(overrides);

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    let staleRequest!: Promise<void>;
    act(() => {
      staleRequest = result.current.handleOpenRun('run-from-workspace-1');
    });

    overrides.workspaceId = 'workspace-2';
    rerender();

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    await act(async () => {
      staleRun.resolve(buildRun('run-from-workspace-1'));
      await staleRequest;
    });

    expect(result.current.selectedRun).toBeNull();
    expect(result.current.linkedRunId).toBeNull();
    expect(trackEventMock).not.toHaveBeenCalledWith('report_run_opened', { runId: 'run-from-workspace-1' });
  });

  it('preserves the original saved-report URL while its detail is still pending', async () => {
    const linkedRun = deferred<LatestReport>();
    adPulseApiMock.getReportRun.mockReturnValueOnce(linkedRun.promise);
    window.history.replaceState(null, '', '/reports?runId=run-linked');
    const { result, setDateRange } = renderReportsHook({
      initialQueryState: { hasDateOverride: false, hasStoredDateRange: true, runId: 'run-linked' },
    });

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));
    expect(result.current.loadingRunId).toBe('run-linked');
    expect(window.location.search).toBe('?runId=run-linked');
    await act(async () => linkedRun.resolve(buildRun('run-linked')));
    expect(setDateRange).toHaveBeenCalledWith({ startDate: '2026-04-01', endDate: '2026-04-07' });
    expect(result.current.selectedRun?.id).toBe('run-linked');
  });

  it('opens a linked saved run on initial load and syncs its report period when no date override exists', async () => {
    const linkedRun = buildRun('run-linked');
    const reportRuns: ReportRunListItem[] = [{ id: 'run-linked' } as ReportRunListItem];
    const integrations: IntegrationItem[] = [{
      platform: 'google',
      status: 'CONNECTED',
      accountCount: 0,
      selectedAccountIds: [],
      accounts: [],
    }];
    const reportConfig: ReportConfig = {
      comparisonMode: 'previousDay',
      deliveryChannels: ['telegram'],
    } as ReportConfig;
    adPulseApiMock.getReportRun.mockResolvedValueOnce(linkedRun);
    adPulseApiMock.listReportRuns.mockResolvedValueOnce(reportRuns);
    adPulseApiMock.getIntegrations.mockResolvedValueOnce(integrations);
    adPulseApiMock.getReportConfig.mockResolvedValueOnce(reportConfig);

    const { result, setDateRange } = renderReportsHook({
      initialQueryState: {
        hasDateOverride: false,
        hasStoredDateRange: false,
        runId: 'run-linked',
      },
    });

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    expect(adPulseApiMock.getReportRun).toHaveBeenCalledWith('token-1', 'run-linked', 'workspace-1');
    expect(result.current.selectedRun?.id).toBe('run-linked');
    expect(result.current.linkedRunId).toBe('run-linked');
    expect(result.current.runs).toBe(reportRuns);
    expect(result.current.integrations).toBe(integrations);
    expect(result.current.reportConfig).toBe(reportConfig);
    expect(result.current.deliveryChannels).toEqual(['telegram']);
    expect(result.current.reportConfig?.comparisonMode).toBe('previousDay');
    expect(setDateRange).toHaveBeenCalledWith({ startDate: '2026-04-01', endDate: '2026-04-07' });
  });

  it('shows a link-specific error without requesting unrelated report detail', async () => {
    adPulseApiMock.getReportRun.mockRejectedValueOnce(new Error('Run expired'));

    const { result, setDateRange } = renderReportsHook({
      initialQueryState: {
        hasDateOverride: false,
        hasStoredDateRange: false,
        runId: 'missing-run',
      },
    });

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    expect(result.current.selectedRun).toBeNull();
    expect(result.current.linkedRunId).toBeNull();
    expect(result.current.loadNotices).toContain('Linked report snapshot unavailable: Run expired.');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), {
      area: 'reports_selected_run_load',
      runId: 'missing-run',
    });
    expect(setDateRange).not.toHaveBeenCalledWith(expect.objectContaining({ startDate: '2026-04-01' }));
  });

  it('blocks report generation when the selected date range is incomplete', async () => {
    const { result } = renderReportsHook({ startDate: '' });

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));
    await act(async () => {
      await result.current.handlePreview();
    });

    expect(result.current.actionError).toBe('Select both start and end dates before generating a report');
    expect(result.current.actionMessage).toBeNull();
    expect(result.current.reportActionState).toBe('idle');
    expect(adPulseApiMock.previewReport).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalledWith('report_preview_requested');
  });

  it('previews a report, links the generated run, refreshes recent runs, and emits telemetry', async () => {
    const preview = buildRun('preview');
    const refreshedRuns = [preview as unknown as ReportRunListItem];
    adPulseApiMock.previewReport.mockResolvedValueOnce(preview);
    adPulseApiMock.listReportRuns
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(refreshedRuns);

    const { result } = renderReportsHook();
    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    await act(async () => {
      await result.current.handlePreview();
    });

    expect(adPulseApiMock.previewReport).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-01',
      endDate: '2026-04-14',
    }, 'workspace-1');
    expect(result.current.selectedRun).toBe(preview);
    expect(result.current.linkedRunId).toBe('preview');
    await waitFor(() => expect(result.current.runs).toBe(refreshedRuns));
    expect(result.current.actionMessage).toBe('Preview ready.');
    expect(trackEventMock).toHaveBeenCalledWith('report_preview_requested');
  });

  it('ignores preview results after a workspace switch without issuing a stale history refresh', async () => {
    const previewRequest = deferred<LatestReport>();
    adPulseApiMock.previewReport.mockReturnValueOnce(previewRequest.promise);
    const overrides = { workspaceId: 'workspace-1' };
    const { rerender, result } = renderReportsHook(overrides);

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    let previewAction!: Promise<void>;
    act(() => {
      previewAction = result.current.handlePreview();
    });

    expect(adPulseApiMock.previewReport).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-01',
      endDate: '2026-04-14',
    }, 'workspace-1');

    overrides.workspaceId = 'workspace-2';
    rerender();

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    await act(async () => {
      previewRequest.resolve(buildRun('preview'));
      await previewAction;
    });

    expect(adPulseApiMock.listReportRuns).toHaveBeenCalledTimes(2);
    expect(result.current.selectedRun).toBeNull();
    expect(trackEventMock).not.toHaveBeenCalledWith('report_preview_requested');
  });

  it('does not refresh report history when a preview finishes after unmount', async () => {
    const previewRequest = deferred<LatestReport>();
    adPulseApiMock.previewReport.mockReturnValueOnce(previewRequest.promise);
    const { result, unmount } = renderReportsHook();

    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    let previewAction!: Promise<void>;
    act(() => {
      previewAction = result.current.handlePreview();
    });

    act(() => {
      unmount();
    });

    await act(async () => {
      previewRequest.resolve(buildRun('preview'));
      await previewAction;
    });

    expect(adPulseApiMock.listReportRuns).toHaveBeenCalledTimes(1);
    expect(trackEventMock).not.toHaveBeenCalledWith('report_preview_requested');
  });

  it('includes non-default attribution model when generating a preview', async () => {
    const { result } = renderReportsHook({ selectedAttributionModel: 'community_aware' });
    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    await act(async () => {
      await result.current.handlePreview();
    });

    expect(adPulseApiMock.previewReport).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-01',
      endDate: '2026-04-14',
      attributionModel: 'community_aware',
    }, 'workspace-1');
  });

  it('says so when the report reached nobody', async () => {
    adPulseApiMock.sendReportNow.mockResolvedValueOnce({ ...buildRun('sent'), deliveryChannels: ['email'], deliveredChannels: [] });
    adPulseApiMock.listReportRuns.mockResolvedValue([]);
    const { result } = renderReportsHook();
    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    await act(async () => { await result.current.handleSendNow(); });

    expect(result.current.actionMessage).toBeNull();
    expect(result.current.actionError).toContain('not delivered by email');
  });

  it('sends the selected range now, links the sent run, refreshes history, and emits telemetry', async () => {
    const sentRun = buildRun('sent');
    const refreshedRuns = [sentRun as unknown as ReportRunListItem];
    adPulseApiMock.sendReportNow.mockResolvedValueOnce(sentRun);
    adPulseApiMock.listReportRuns
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(refreshedRuns);

    const { result, setDateRange } = renderReportsHook();
    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    await act(async () => {
      await result.current.handleSendNow();
    });

    expect(adPulseApiMock.sendReportNow).toHaveBeenCalledWith('token-1', {
      startDate: '2026-04-01',
      endDate: '2026-04-14',
    }, 'workspace-1');
    expect(result.current.selectedRun).toBe(sentRun);
    expect(result.current.linkedRunId).toBe('sent');
    await waitFor(() => expect(result.current.runs).toBe(refreshedRuns));
    expect(result.current.actionMessage).toBe('Report sent.');
    expect(result.current.actionError).toBeNull();
    expect(result.current.reportActionState).toBe('idle');
    expect(setDateRange).toHaveBeenCalledWith({ startDate: '2026-04-01', endDate: '2026-04-07' });
    expect(trackEventMock).toHaveBeenCalledWith('report_send_now_requested');
  });

  it('surfaces resend failures with a safe fallback and leaves report data untouched', async () => {
    adPulseApiMock.resendLatestReport.mockRejectedValueOnce('mail queue timeout');

    const { result } = renderReportsHook();
    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));
    const selectedRunBeforeResend = result.current.selectedRun;

    await act(async () => {
      await result.current.handleResendLast();
    });

    expect(adPulseApiMock.resendLatestReport).toHaveBeenCalledWith('token-1', 'workspace-1');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith('mail queue timeout', { area: 'report_resend_latest' });
    expect(result.current.actionError).toBe('Unable to resend the last report');
    expect(result.current.actionMessage).toBeNull();
    expect(result.current.reportActionState).toBe('idle');
    expect(result.current.selectedRun).toBe(selectedRunBeforeResend);
    expect(trackEventMock).not.toHaveBeenCalledWith('report_resend_requested');
  });

  it('surfaces CSV export failures without changing the selected report run', async () => {
    adPulseApiMock.downloadReportCsv.mockRejectedValueOnce(new Error('CSV export offline'));

    const { result } = renderReportsHook();
    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));
    const selectedRunBeforeExport = result.current.selectedRun;

    await act(async () => {
      await result.current.handleExport('run-1');
    });

    expect(adPulseApiMock.downloadReportCsv).toHaveBeenCalledWith('token-1', 'run-1', 'workspace-1');
    expect(captureFrontendExceptionMock).toHaveBeenCalledWith(expect.any(Error), { area: 'report_csv_export', runId: 'run-1' });
    expect(result.current.actionError).toBe('CSV export offline');
    expect(result.current.selectedRun).toBe(selectedRunBeforeExport);
    expect(trackEventMock).not.toHaveBeenCalledWith('report_csv_exported', expect.anything());
  });

  it('keeps stale saved-run responses from replacing the latest opened run', async () => {
    const firstRun = deferred<LatestReport>();
    const secondRun = deferred<LatestReport>();
    adPulseApiMock.getReportRun
      .mockReturnValueOnce(firstRun.promise)
      .mockReturnValueOnce(secondRun.promise);

    const { result } = renderReportsHook();
    await waitFor(() => expect(result.current.reportsLoaded).toBe(true));

    let firstRequest!: Promise<void>;
    let secondRequest!: Promise<void>;
    act(() => {
      firstRequest = result.current.handleOpenRun('run-a');
      secondRequest = result.current.handleOpenRun('run-b');
    });

    await act(async () => {
      secondRun.resolve(buildRun('run-b'));
      await secondRequest;
    });

    expect(result.current.selectedRun?.id).toBe('run-b');
    expect(result.current.linkedRunId).toBe('run-b');

    await act(async () => {
      firstRun.resolve(buildRun('run-a'));
      await firstRequest;
    });

    expect(result.current.selectedRun?.id).toBe('run-b');
    expect(result.current.linkedRunId).toBe('run-b');
    expect(trackEventMock).toHaveBeenCalledTimes(1);
    expect(trackEventMock).toHaveBeenCalledWith('report_run_opened', { runId: 'run-b' });
  });
});
