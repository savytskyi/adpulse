import { parseReportDateValue, validateReportDateRange } from './reportDateRange';
import { addUtcDays, formatInputDate } from './reportsDashboard';
import { readStoredJson, writeStoredJson } from './localStorage';

export type DateRangeValue = { startDate: string; endDate: string };
export type QuickDateRangePreset = 'yesterday' | 'lastWeek' | 'last2Weeks' | 'last30Days';

const SHARED_DATE_RANGE_STORAGE_KEY = 'ad-pulse-shared-date-range';

function isQuickDateRangePreset(value: unknown): value is QuickDateRangePreset {
  return value === 'yesterday' || value === 'lastWeek' || value === 'last2Weeks' || value === 'last30Days';
}

function parseQuickDateRangePreset(value: unknown): QuickDateRangePreset | null {
  if (value === 'lastMonth') {
    return 'last30Days';
  }

  return isQuickDateRangePreset(value) ? value : null;
}

export function toDateInputValue(value: string | null | undefined) {
  return value ? value.slice(0, 10) : '';
}


export const parseDateInputValue = parseReportDateValue;

export function getReportingToday(timezone = 'UTC', now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: 'year' | 'month' | 'day') => Number(parts.find((entry) => entry.type === type)?.value);
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day')));
}

export function getUtcToday() {
  return getReportingToday();
}

export function getDefaultLastTwoWeeksDateRange(timezone = 'UTC'): DateRangeValue {
  const endDate = addUtcDays(getReportingToday(timezone), -1);

  return {
    startDate: formatInputDate(addUtcDays(endDate, -13)),
    endDate: formatInputDate(endDate),
  };
}

export function getDefaultChangeDateForRange(range: DateRangeValue, timezone = 'UTC') {
  const today = formatInputDate(getReportingToday(timezone));
  return today >= range.startDate && today <= range.endDate ? today : range.endDate;
}

export function getQuickDateRange(preset: QuickDateRangePreset, timezone = 'UTC'): DateRangeValue {
  const today = getReportingToday(timezone);
  const endDate = addUtcDays(today, -1);

  if (preset === 'yesterday') {
    const yesterday = formatInputDate(endDate);
    return { startDate: yesterday, endDate: yesterday };
  }

  if (preset === 'lastWeek') {
    return {
      startDate: formatInputDate(addUtcDays(endDate, -6)),
      endDate: formatInputDate(endDate),
    };
  }

  if (preset === 'last2Weeks') {
    return getDefaultLastTwoWeeksDateRange(timezone);
  }

  return {
    startDate: formatInputDate(addUtcDays(endDate, -29)),
    endDate: formatInputDate(endDate),
  };
}

export function getMatchingQuickDateRangePreset(range: DateRangeValue, timezone = 'UTC') {
  const quickPresets: QuickDateRangePreset[] = ['yesterday', 'lastWeek', 'last2Weeks', 'last30Days'];

  for (const preset of quickPresets) {
    const presetRange = getQuickDateRange(preset, timezone);

    if (presetRange.startDate === range.startDate && presetRange.endDate === range.endDate) {
      return preset;
    }
  }

  return null;
}

function parseStoredSharedDateRange(value: unknown, timezone: string) {
  if (isValidDateRangeValue(value)) {
    return value;
  }

  if (!value || typeof value !== 'object') {
    return null;
  }

  const preset = parseQuickDateRangePreset((value as { preset?: unknown }).preset);
  return preset ? getQuickDateRange(preset, timezone) : null;
}

export function readStoredSharedDateRangeState(fallbackRange: DateRangeValue, timezone = 'UTC') {
  const storedRange = parseStoredSharedDateRange(readStoredJson<unknown>(SHARED_DATE_RANGE_STORAGE_KEY), timezone);

  return {
    hasStoredSelection: Boolean(storedRange),
    range: storedRange || fallbackRange,
  };
}

export function writeStoredSharedDateRange(range: DateRangeValue, timezone = 'UTC') {
  const preset = getMatchingQuickDateRangePreset(range, timezone);

  writeStoredJson(
    SHARED_DATE_RANGE_STORAGE_KEY,
    preset ? { preset } : range,
  );
}

export function getSafeDateRangeAnchor(range: DateRangeValue) {
  return parseDateInputValue(range.endDate) ?? parseDateInputValue(range.startDate) ?? addUtcDays(getUtcToday(), -1);
}

export function formatDateRangeLabel(startDate: string, endDate: string) {
  const start = parseDateInputValue(startDate);
  const end = parseDateInputValue(endDate);
  if (!start || !end) {
    return 'Select date range';
  }

  const formatter = new Intl.DateTimeFormat('en-IE', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const startLabel = formatter.format(start);
  const endLabel = formatter.format(end);
  return startDate === endDate ? startLabel : `${startLabel} to ${endLabel}`;
}

export function formatDateRangeSummary(startDate: string, endDate: string) {
  const start = parseDateInputValue(startDate);
  const end = parseDateInputValue(endDate);
  if (!start || !end) {
    return 'Date range unavailable';
  }

  const formatter = new Intl.DateTimeFormat('en-IE', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  const startLabel = formatter.format(start);
  const endLabel = formatter.format(end);
  return startDate === endDate ? startLabel : `${startLabel} to ${endLabel}`;
}

export function isValidDateRangeValue(value: unknown): value is DateRangeValue {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const range = value as Partial<DateRangeValue>;
  return typeof range.startDate === 'string'
    && typeof range.endDate === 'string'
    && validateReportDateRange(range.startDate, range.endDate) === null;
}
