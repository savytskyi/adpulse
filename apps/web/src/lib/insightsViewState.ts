import {
  getDefaultLastTwoWeeksDateRange,
  parseDateInputValue,
  readStoredSharedDateRangeState,
  type DateRangeValue,
} from './dateRanges';
import { readStoredJson, writeStoredJson } from './localStorage';

type InsightsViewState = {
  selectedAccountIds: string[];
  selectedRange: DateRangeValue;
};

type InsightsPageTabId = 'general' | 'business-memory';

const INSIGHTS_VIEW_STORAGE_KEY = 'ad-pulse-insights-view';
const INSIGHTS_TAB_PARAM = 'tab';

export const INSIGHTS_PAGE_TABS: Array<{ id: InsightsPageTabId; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'business-memory', label: 'Business memory' },
];

function loadStoredInsightsViewState(timezone = 'UTC'): InsightsViewState {
  const parsed = readStoredJson<Partial<InsightsViewState>>(INSIGHTS_VIEW_STORAGE_KEY);
  const storedRange =
    parsed?.selectedRange
    && typeof parsed.selectedRange === 'object'
    && parseDateInputValue(parsed.selectedRange.startDate)
    && parseDateInputValue(parsed.selectedRange.endDate)
    && parsed.selectedRange.endDate >= parsed.selectedRange.startDate
      ? parsed.selectedRange
      : getDefaultLastTwoWeeksDateRange(timezone);

  return {
    selectedAccountIds: Array.isArray(parsed?.selectedAccountIds)
      ? parsed.selectedAccountIds.filter((value): value is string => typeof value === 'string')
      : [],
    selectedRange: readStoredSharedDateRangeState(storedRange, timezone).range,
  };
}

export function getSelectedAccountIdsFromSearch(searchParams: URLSearchParams) {
  const nextAccountIds = searchParams.getAll('accountIds')
    .map((value) => value.trim())
    .filter(Boolean);

  if (nextAccountIds.length > 0) {
    return nextAccountIds;
  }

  const legacyAccountId = searchParams.get('accountId')?.trim();
  return legacyAccountId ? [legacyAccountId] : [];
}

export function readInitialInsightsViewState(searchParams: URLSearchParams, timezone = 'UTC'): InsightsViewState {
  const storedState = loadStoredInsightsViewState(timezone);
  const startDates = searchParams.getAll('startDate');
  const endDates = searchParams.getAll('endDate');
  const useLatestRange = searchParams.get('range') === 'latest';
  const useFullScope = useLatestRange || searchParams.get('scope') === 'full';
  const selectedRange = startDates.length + endDates.length > 0
    ? { startDate: startDates.length === 1 ? startDates[0] : '', endDate: endDates.length === 1 ? endDates[0] : '' }
    : useLatestRange ? getDefaultLastTwoWeeksDateRange(timezone) : storedState.selectedRange;
  const urlSelectedAccountIds = getSelectedAccountIdsFromSearch(searchParams);
  const selectedAccountIds = urlSelectedAccountIds.length > 0
    ? urlSelectedAccountIds
    : useFullScope
      ? []
      : storedState.selectedAccountIds;

  return {
    selectedAccountIds,
    selectedRange,
  };
}

export function getActiveInsightsTab(searchParams: URLSearchParams): InsightsPageTabId {
  return searchParams.get(INSIGHTS_TAB_PARAM) === 'business-memory' ? 'business-memory' : 'general';
}

function setInsightsTabParam(searchParams: URLSearchParams, tabId: InsightsPageTabId) {
  if (tabId === 'general') {
    searchParams.delete(INSIGHTS_TAB_PARAM);
    return;
  }

  searchParams.set(INSIGHTS_TAB_PARAM, tabId);
}

export function buildInsightsTabTo(tabId: InsightsPageTabId, currentSearchParams: URLSearchParams) {
  const searchParams = new URLSearchParams(currentSearchParams);
  setInsightsTabParam(searchParams, tabId);
  const queryString = searchParams.toString();

  return `/app/insights${queryString ? `?${queryString}` : ''}`;
}

export function buildInsightsSearchParams(
  selectedRange: DateRangeValue,
  selectedAccountIds: string[],
  activeTab: InsightsPageTabId,
) {
  const searchParams = new URLSearchParams({
    startDate: selectedRange.startDate,
    endDate: selectedRange.endDate,
  });
  if (selectedAccountIds.length > 0) {
    selectedAccountIds.forEach((accountId) => searchParams.append('accountIds', accountId));
  } else {
    searchParams.set('scope', 'full');
  }

  setInsightsTabParam(searchParams, activeTab);

  return searchParams;
}

export function storeInsightsAccountSelection(accountIds: string[]) {
  const existingView = readStoredJson<Partial<InsightsViewState>>(INSIGHTS_VIEW_STORAGE_KEY);
  writeStoredJson(INSIGHTS_VIEW_STORAGE_KEY, { ...existingView, selectedAccountIds: accountIds });
}
