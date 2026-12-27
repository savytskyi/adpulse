import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  REPORT_VIEW_STORAGE_KEY,
  applyReportViewStateOverrides,
  defaultReportViewState,
  getSelectedRunDateRange,
  hasReportViewStateOverrides,
  loadStoredReportViewState,
  readInitialReportQueryState,
  shouldIgnoreStoredReportViewState,
} from './reportViewState';

describe('reportViewState helpers', () => {
  afterEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, '', '/app/reports');
  });

  it('reads initial query state with URL overrides', () => {
    window.history.replaceState({}, '', '/app/reports?startDate=2026-04-10&endDate=2026-04-12&selectedPlatform=google&selectedAccountId=acct-1&selectedStatus=paused&runId=run-1&searchQuery=brand&audienceCalc=net_growth&attributionModel=community_aware');

    expect(readInitialReportQueryState({ startDate: '2026-04-01', endDate: '2026-04-01' })).toMatchObject({
      audienceCalculationMode: 'net_growth',
      attributionModel: 'community_aware',
      hasDateOverride: true,
      runId: 'run-1',
      searchQuery: 'brand',
      startDate: '2026-04-10',
      endDate: '2026-04-12',
      viewStateOverrides: {
        selectedPlatform: 'google',
        selectedAccountId: 'acct-1',
        selectedStatus: 'paused',
      },
    });
  });

  it('keeps invalid explicit dates available for validation', () => {
    window.localStorage.setItem('ad-pulse-shared-date-range', JSON.stringify({
      startDate: '2026-03-01',
      endDate: '2026-03-14',
    }));
    window.history.replaceState({}, '', '/app/reports?startDate=not-a-date&endDate=2026-04-99&selectedStatus=deleted&runId=%20&searchQuery=%20%20&audienceCalc=invalid');

    expect(readInitialReportQueryState({ startDate: '2026-04-01', endDate: '2026-04-14' })).toMatchObject({
      audienceCalculationMode: 'new_audience',
      hasDateOverride: true,
      hasStoredDateRange: true,
      runId: null,
      searchQuery: '',
      startDate: 'not-a-date',
      endDate: '2026-04-99',
      viewStateOverrides: {},
    });
  });

  it('uses the stored audience calculation mode when the URL does not override it', () => {
    window.localStorage.setItem('ad-pulse-audience-calculation-mode', JSON.stringify('net_growth'));
    window.history.replaceState({}, '', '/app/reports?startDate=2026-04-10&endDate=2026-04-12');

    expect(readInitialReportQueryState({ startDate: '2026-04-01', endDate: '2026-04-14' })).toMatchObject({
      audienceCalculationMode: 'net_growth',
      startDate: '2026-04-10',
      endDate: '2026-04-12',
    });
  });

  it('keeps URL audience calculation mode above the stored preference', () => {
    window.localStorage.setItem('ad-pulse-audience-calculation-mode', JSON.stringify('net_growth'));
    window.history.replaceState({}, '', '/app/reports?audienceCalc=new_audience');

    expect(readInitialReportQueryState({ startDate: '2026-04-01', endDate: '2026-04-14' })).toMatchObject({
      audienceCalculationMode: 'new_audience',
    });
  });

  it('keeps an invalid end date instead of pairing it with a default date', () => {
    window.localStorage.setItem('ad-pulse-shared-date-range', JSON.stringify({
      startDate: '2026-03-01',
      endDate: '2026-03-14',
    }));
    window.history.replaceState({}, '', '/app/reports?startDate=2026-04-10&endDate=not-a-date');

    expect(readInitialReportQueryState({ startDate: '2026-04-01', endDate: '2026-04-14' })).toMatchObject({
      hasDateOverride: true,
      hasStoredDateRange: true,
      startDate: '2026-04-10',
      endDate: 'not-a-date',
    });
  });

  it('returns a safe default query state when window is unavailable', () => {
    vi.stubGlobal('window', undefined);

    try {
      expect(readInitialReportQueryState({ startDate: '2026-04-01', endDate: '2026-04-14' })).toEqual({
        audienceCalculationMode: 'new_audience',
        attributionModel: 'last_click',
        hasDateOverride: false,
        hasStoredDateRange: false,
        focus: {
          campaignId: null,
          campaignName: null,
          entityId: null,
          entityLevel: null,
          entityName: null,
        },
        runId: null,
        searchQuery: '',
        startDate: '2026-04-01',
        endDate: '2026-04-14',
        viewStateOverrides: {},
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('detects when stored report view state should be ignored', () => {
    expect(shouldIgnoreStoredReportViewState({
      focus: { campaignId: null, campaignName: null, entityId: 'entity-1', entityLevel: 'ad', entityName: 'Ad 1' },
      hasDateOverride: false,
      runId: null,
      searchQuery: '',
      viewStateOverrides: {},
    })).toBe(true);
  });

  it('applies valid overrides and ignores invalid sort overrides', () => {
    expect(applyReportViewStateOverrides(defaultReportViewState, {
      selectedPlatform: 'google',
      selectedAccountId: 'acct-1',
      selectedStatus: 'paused',
      sortColumn: 'not-real' as never,
      sortDirection: 'asc',
    })).toEqual({
      ...defaultReportViewState,
      selectedPlatform: 'google',
      selectedAccountId: 'acct-1',
      selectedStatus: 'paused',
    });
  });

  it('only applies sort direction overrides when the sort column override is valid', () => {
    expect(applyReportViewStateOverrides(defaultReportViewState, {
      sortColumn: 'campaignName',
      sortDirection: 'asc',
    })).toEqual({
      ...defaultReportViewState,
      sortColumn: 'campaignName',
      sortDirection: 'asc',
    });

    expect(applyReportViewStateOverrides(defaultReportViewState, {
      sortColumn: 'campaignName',
      sortDirection: 'sideways' as never,
    })).toEqual({
      ...defaultReportViewState,
      sortColumn: 'campaignName',
    });
  });

  it('defaults low-priority report details to collapsed only when no view state exists', () => {
    expect(loadStoredReportViewState()).toEqual({
      ...defaultReportViewState,
      collapsedSections: [
        'spendDistribution',
        'campaignEfficiency',
        'diagnostics',
        'currentReport',
        'conversionBreakdown',
        'mobileAttribution',
        'telegramAcquisition',
        'organicSocial',
      ],
    });
  });

  it('loads stored sort state while ignoring stored filters when requested', () => {
    window.localStorage.setItem(REPORT_VIEW_STORAGE_KEY, JSON.stringify({
      collapsedSections: ['mainTrend', 'campaignLeaderboard'],
      selectedPlatform: 'meta',
      selectedAccountId: 'acct-2',
      selectedStatus: 'removed',
      sortColumn: 'campaignName',
      sortDirection: 'asc',
    }));

    expect(loadStoredReportViewState({}, true)).toEqual({
      ...defaultReportViewState,
      collapsedSections: ['mainTrend', 'campaignLeaderboard'],
      sortColumn: 'campaignName',
      sortDirection: 'asc',
    });
  });

  it('ignores unknown stored collapsed section keys', () => {
    window.localStorage.setItem(REPORT_VIEW_STORAGE_KEY, JSON.stringify({
      collapsedSections: ['mainTrend', 'not-real'],
    }));

    expect(loadStoredReportViewState()).toEqual({
      ...defaultReportViewState,
      collapsedSections: ['mainTrend'],
    });
  });

  it('sanitizes malformed stored filters, collapsed sections, and sort state', () => {
    window.localStorage.setItem(REPORT_VIEW_STORAGE_KEY, JSON.stringify({
      collapsedSections: ['mainTrend', 'mainTrend', 'not-real'],
      selectedPlatform: 'google',
      selectedAccountId: 'acct-1',
      selectedStatus: 'deleted',
      sortColumn: 'not-real',
      sortDirection: 'asc',
    }));

    expect(loadStoredReportViewState()).toEqual({
      ...defaultReportViewState,
      collapsedSections: ['mainTrend'],
      selectedPlatform: 'google',
      selectedAccountId: 'acct-1',
    });
  });

  it('falls back to defaults when persisted report view state is malformed', () => {
    window.localStorage.setItem(REPORT_VIEW_STORAGE_KEY, '{not-json');

    expect(loadStoredReportViewState({ selectedPlatform: 'google' })).toEqual({
      ...defaultReportViewState,
      selectedPlatform: 'google',
    });
  });

  it('detects report view overrides and selected run date ranges', () => {
    expect(hasReportViewStateOverrides({ selectedPlatform: 'google' })).toBe(true);
    expect(getSelectedRunDateRange({ periodStart: '2026-04-10T00:00:00.000Z', periodEnd: '2026-04-12T23:59:59.999Z' } as never)).toEqual({
      startDate: '2026-04-10',
      endDate: '2026-04-12',
    });
    expect(getSelectedRunDateRange(null)).toBeNull();
    expect(getSelectedRunDateRange({ periodStart: 'not-a-date', periodEnd: '2026-04-12T23:59:59.999Z' } as never)).toBeNull();
  });
});
