import { readStoredSharedDateRangeState } from './dateRanges';
import { readStoredAudienceCalculationMode } from './audienceCalculationPreference';
import { parseReportFocusQuery, type ReportFocusQueryState } from './reportFocus';
import { isReportDateValue, toDateInputValue } from './reportDateRange';
import { visibleCampaignSortColumns, type CampaignSortColumn, type CampaignSortDirection, type CampaignStatusFilter } from './reportTable';
import type { LatestReport } from './types';
import { defaultReportAttributionModel, isReportAttributionModel, type ReportAttributionModel } from './reportAttribution';
import { defaultAudienceCalculationMode, isAudienceCalculationMode } from '../services/reports/funnelAudienceCalculation';
import type { AudienceCalculationMode } from '../services/reports/funnelImpactModels';

export type ReportViewState = {
  collapsedSections: ReportSectionKey[];
  selectedPlatform: string;
  selectedAccountId: string;
  selectedStatus: CampaignStatusFilter;
  sortColumn: CampaignSortColumn;
  sortDirection: CampaignSortDirection;
};

export type InitialReportQueryState = {
  audienceCalculationMode: AudienceCalculationMode;
  attributionModel: ReportAttributionModel;
  focus: ReportFocusQueryState;
  hasDateOverride: boolean;
  hasStoredDateRange: boolean;
  runId: string | null;
  searchQuery: string;
  startDate: string;
  endDate: string;
  viewStateOverrides: Partial<ReportViewState>;
};

export const REPORT_VIEW_STORAGE_KEY = 'ad-pulse-reports-view';
export const reportSectionKeys = [
  'currentReport',
  'conversionBreakdown',
  'telegramAcquisition',
  'organicSocial',
  'funnelSignals',
  'mobileAttribution',
  'paymentsReceived',
  'businessImpact',
  'directionalView',
  'mainTrend',
  'spendDistribution',
  'campaignEfficiency',
  'diagnostics',
  'campaignLeaderboard',
  'deliveryPreview',
  'recentRuns',
] as const;

export type ReportSectionKey = typeof reportSectionKeys[number];

const sortableColumns = new Set<CampaignSortColumn>(visibleCampaignSortColumns);
const reportSectionKeySet = new Set<ReportSectionKey>(reportSectionKeys);

export const defaultReportViewState: ReportViewState = {
  collapsedSections: [],
  selectedPlatform: 'all',
  selectedAccountId: 'all',
  selectedStatus: 'all',
  sortColumn: 'spend',
  sortDirection: 'desc',
};

const newUserDefaultCollapsedSections: ReportSectionKey[] = [
  'spendDistribution',
  'campaignEfficiency',
  'diagnostics',
  'currentReport',
  'conversionBreakdown',
  'mobileAttribution',
  'telegramAcquisition',
  'organicSocial',
];

const newUserDefaultReportViewState: ReportViewState = {
  ...defaultReportViewState,
  collapsedSections: newUserDefaultCollapsedSections,
};

function parseStoredCollapsedSections(value: unknown): ReportSectionKey[] {
  if (!Array.isArray(value)) {
    return defaultReportViewState.collapsedSections;
  }

  return Array.from(new Set(
    value.filter((section): section is ReportSectionKey => reportSectionKeySet.has(section as ReportSectionKey)),
  ));
}

export function readInitialReportQueryState(defaultDateRange: { startDate: string; endDate: string }): InitialReportQueryState {
  if (typeof window === 'undefined') {
    return {
      hasDateOverride: false,
      hasStoredDateRange: false,
      focus: {
        campaignId: null,
        campaignName: null,
        entityId: null,
        entityLevel: null,
        entityName: null,
      },
      audienceCalculationMode: defaultAudienceCalculationMode,
      attributionModel: defaultReportAttributionModel,
      runId: null,
      searchQuery: '',
      startDate: defaultDateRange.startDate,
      endDate: defaultDateRange.endDate,
      viewStateOverrides: {},
    };
  }

  const searchParams = new URLSearchParams(window.location.search);
  const storedDateRangeState = readStoredSharedDateRangeState(defaultDateRange);
  const startDates = searchParams.getAll('startDate');
  const endDates = searchParams.getAll('endDate');
  const hasDateOverride = startDates.length + endDates.length > 0;
  const selectedStatus = searchParams.get('selectedStatus');
  const audienceCalc = searchParams.get('audienceCalc');
  const storedAudienceCalculationMode = readStoredAudienceCalculationMode();
  const attributionModel = searchParams.get('attributionModel');

  return {
    audienceCalculationMode: isAudienceCalculationMode(audienceCalc) ? audienceCalc : storedAudienceCalculationMode,
    attributionModel: isReportAttributionModel(attributionModel) ? attributionModel : defaultReportAttributionModel,
    hasDateOverride,
    hasStoredDateRange: storedDateRangeState.hasStoredSelection,
    focus: parseReportFocusQuery(searchParams),
    runId: searchParams.get('runId')?.trim() || null,
    searchQuery: searchParams.get('searchQuery')?.trim() || '',
    startDate: hasDateOverride ? (startDates.length === 1 ? startDates[0] : '') : storedDateRangeState.range.startDate,
    endDate: hasDateOverride ? (endDates.length === 1 ? endDates[0] : '') : storedDateRangeState.range.endDate,
    viewStateOverrides: {
      ...(searchParams.get('selectedPlatform') ? { selectedPlatform: String(searchParams.get('selectedPlatform')) } : {}),
      ...(searchParams.get('selectedAccountId') ? { selectedAccountId: String(searchParams.get('selectedAccountId')) } : {}),
      ...(selectedStatus === 'enabled' || selectedStatus === 'paused' || selectedStatus === 'removed'
        ? { selectedStatus: selectedStatus as CampaignStatusFilter }
        : {}),
    },
  };
}

export function hasReportViewStateOverrides(overrides: Partial<ReportViewState>) {
  return Boolean(overrides.selectedPlatform || overrides.selectedAccountId || overrides.selectedStatus);
}

export function shouldIgnoreStoredReportViewState(input: {
  focus: ReportFocusQueryState;
  hasDateOverride: boolean;
  runId: string | null;
  searchQuery: string;
  viewStateOverrides: Partial<ReportViewState>;
}) {
  return input.hasDateOverride
    || Boolean(input.runId)
    || Boolean(input.searchQuery)
    || Boolean(input.focus.entityLevel && input.focus.entityId)
    || hasReportViewStateOverrides(input.viewStateOverrides);
}

export function applyReportViewStateOverrides(baseState: ReportViewState, overrides: Partial<ReportViewState>) {
  const nextSortColumn = sortableColumns.has(overrides.sortColumn as CampaignSortColumn)
    ? overrides.sortColumn as CampaignSortColumn
    : baseState.sortColumn;
  const sortColumnWasOverridden = nextSortColumn !== baseState.sortColumn;

  return {
    ...baseState,
    ...(typeof overrides.selectedPlatform === 'string' && overrides.selectedPlatform ? { selectedPlatform: overrides.selectedPlatform } : {}),
    ...(typeof overrides.selectedAccountId === 'string' && overrides.selectedAccountId ? { selectedAccountId: overrides.selectedAccountId } : {}),
    ...(overrides.selectedStatus === 'enabled' || overrides.selectedStatus === 'paused' || overrides.selectedStatus === 'removed'
      ? { selectedStatus: overrides.selectedStatus }
      : {}),
    sortColumn: nextSortColumn,
    sortDirection: sortColumnWasOverridden && (overrides.sortDirection === 'asc' || overrides.sortDirection === 'desc')
      ? overrides.sortDirection
      : baseState.sortDirection,
  };
}

export function getSelectedRunDateRange(run: LatestReport | null) {
  if (!run) {
    return null;
  }

  const startDate = toDateInputValue(run.periodStart);
  const endDate = toDateInputValue(run.periodEnd);

  if (!isReportDateValue(startDate) || !isReportDateValue(endDate)) {
    return null;
  }

  return { startDate, endDate };
}

export function loadStoredReportViewState(overrides: Partial<ReportViewState> = {}, ignoreStoredState = false): ReportViewState {
  if (typeof window === 'undefined') {
    return applyReportViewStateOverrides(defaultReportViewState, overrides);
  }

  try {
    const rawValue = window.localStorage.getItem(REPORT_VIEW_STORAGE_KEY);
    if (!rawValue) {
      return applyReportViewStateOverrides(newUserDefaultReportViewState, overrides);
    }

    const parsed = JSON.parse(rawValue) as Partial<ReportViewState>;
    const hasStoredSortColumn = sortableColumns.has(parsed.sortColumn as CampaignSortColumn);
    const storedState = {
      collapsedSections: parseStoredCollapsedSections(parsed.collapsedSections),
      selectedPlatform: typeof parsed.selectedPlatform === 'string' ? parsed.selectedPlatform : defaultReportViewState.selectedPlatform,
      selectedAccountId: typeof parsed.selectedAccountId === 'string' ? parsed.selectedAccountId : defaultReportViewState.selectedAccountId,
      selectedStatus:
        parsed.selectedStatus === 'enabled' || parsed.selectedStatus === 'paused' || parsed.selectedStatus === 'removed'
          ? parsed.selectedStatus
          : defaultReportViewState.selectedStatus,
      sortColumn: hasStoredSortColumn ? parsed.sortColumn as CampaignSortColumn : defaultReportViewState.sortColumn,
      sortDirection: hasStoredSortColumn && (parsed.sortDirection === 'asc' || parsed.sortDirection === 'desc')
        ? parsed.sortDirection
        : defaultReportViewState.sortDirection,
    };

    const baseState = ignoreStoredState
        ? {
           ...defaultReportViewState,
           collapsedSections: storedState.collapsedSections,
           sortColumn: storedState.sortColumn,
           sortDirection: storedState.sortDirection,
         }
       : storedState;

    return applyReportViewStateOverrides(baseState, overrides);
  } catch {
    return applyReportViewStateOverrides(defaultReportViewState, overrides);
  }
}
