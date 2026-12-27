import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatDateRangeLabel,
  formatDateRangeSummary,
  getDefaultChangeDateForRange,
  getDefaultLastTwoWeeksDateRange,
  getMatchingQuickDateRangePreset,
  getQuickDateRange,
  getSafeDateRangeAnchor,
  getUtcToday,
  isValidDateRangeValue,
  parseDateInputValue,
  readStoredSharedDateRangeState,
  toDateInputValue,
  writeStoredSharedDateRange,
} from './dateRanges';

describe('dateRanges', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-16T12:00:00.000Z'));
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('parses and formats date input values safely', () => {
    expect(toDateInputValue('2026-04-12T15:30:00.000Z')).toBe('2026-04-12');
    expect(toDateInputValue(null)).toBe('');
    expect(parseDateInputValue('2026-04-12')).toEqual(new Date('2026-04-12T00:00:00.000Z'));
    expect(parseDateInputValue('2026-02-30')).toBeNull();
    expect(parseDateInputValue(undefined)).toBeNull();
    expect(formatDateRangeLabel('2026-04-12', '2026-04-12')).toBe('12 Apr');
    expect(formatDateRangeLabel('invalid', '2026-04-12')).toBe('Select date range');
    expect(formatDateRangeSummary('2026-04-12', '2026-04-15')).toBe('12 Apr 2026 to 15 Apr 2026');
    expect(formatDateRangeSummary('invalid', '2026-04-15')).toBe('Date range unavailable');
  });

  it('builds quick presets from the current UTC date', () => {
    expect(getUtcToday()).toEqual(new Date('2026-04-16T00:00:00.000Z'));
    expect(getDefaultLastTwoWeeksDateRange()).toEqual({
      startDate: '2026-04-02',
      endDate: '2026-04-15',
    });
    expect(getQuickDateRange('yesterday')).toEqual({
      startDate: '2026-04-15',
      endDate: '2026-04-15',
    });
    expect(getQuickDateRange('lastWeek')).toEqual({
      startDate: '2026-04-09',
      endDate: '2026-04-15',
    });
    expect(getQuickDateRange('last2Weeks')).toEqual({
      startDate: '2026-04-02',
      endDate: '2026-04-15',
    });
    expect(getQuickDateRange('last30Days')).toEqual({
      startDate: '2026-03-17',
      endDate: '2026-04-15',
    });
  });

  it('resolves presets and stored relative ranges in the workspace timezone across DST', () => {
    vi.setSystemTime(new Date('2026-03-29T22:30:00Z'));
    const romeYesterday = { startDate: '2026-03-29', endDate: '2026-03-29' };
    expect(getQuickDateRange('yesterday', 'Europe/Rome')).toEqual(romeYesterday);
    expect(getQuickDateRange('yesterday', 'America/New_York')).toEqual({
      startDate: '2026-03-28', endDate: '2026-03-28',
    });
    writeStoredSharedDateRange(romeYesterday, 'Europe/Rome');
    expect(readStoredSharedDateRangeState(getDefaultLastTwoWeeksDateRange('Europe/Rome'), 'Europe/Rome').range)
      .toEqual(romeYesterday);

    vi.setSystemTime(new Date('2026-11-02T03:30:00Z'));
    expect(getQuickDateRange('yesterday', 'America/New_York').endDate).toBe('2026-10-31');
    expect(getQuickDateRange('yesterday', 'Europe/Rome').endDate).toBe('2026-11-01');
  });

  it('defaults a new change date to today when visible, otherwise the selected range end date', () => {
    expect(getDefaultChangeDateForRange({ startDate: '2026-04-10', endDate: '2026-04-20' })).toBe('2026-04-16');
    expect(getDefaultChangeDateForRange({ startDate: '2026-04-01', endDate: '2026-04-15' })).toBe('2026-04-15');
  });

  it('finds a safe date anchor and validates persisted range values', () => {
    expect(getSafeDateRangeAnchor({ startDate: '2026-04-08', endDate: '2026-04-10' })).toEqual(new Date('2026-04-10T00:00:00.000Z'));
    expect(getSafeDateRangeAnchor({ startDate: '2026-04-08', endDate: 'invalid' })).toEqual(new Date('2026-04-08T00:00:00.000Z'));
    expect(getSafeDateRangeAnchor({ startDate: 'invalid', endDate: 'invalid' })).toEqual(new Date('2026-04-15T00:00:00.000Z'));
    expect(isValidDateRangeValue({ startDate: '2026-04-08', endDate: '2026-04-10' })).toBe(true);
    expect(isValidDateRangeValue({ startDate: '2026-04-10', endDate: '2026-04-08' })).toBe(false);
    expect(isValidDateRangeValue({ startDate: 'invalid', endDate: '2026-04-10' })).toBe(false);
    expect(isValidDateRangeValue(null)).toBe(false);
  });

  it('stores matching quick presets as trailing shared date ranges', () => {
    const selectedRange = { startDate: '2026-04-09', endDate: '2026-04-15' };

    expect(getMatchingQuickDateRangePreset(selectedRange)).toBe('lastWeek');

    writeStoredSharedDateRange(selectedRange);

    expect(window.localStorage.getItem('ad-pulse-shared-date-range')).toBe('{"preset":"lastWeek"}');

    vi.setSystemTime(new Date('2026-04-17T12:00:00.000Z'));

    expect(readStoredSharedDateRangeState(getDefaultLastTwoWeeksDateRange())).toEqual({
      hasStoredSelection: true,
      range: { startDate: '2026-04-10', endDate: '2026-04-16' },
    });
  });

  it('keeps custom shared date ranges fixed', () => {
    writeStoredSharedDateRange({ startDate: '2026-04-03', endDate: '2026-04-11' });

    expect(window.localStorage.getItem('ad-pulse-shared-date-range')).toBe('{"startDate":"2026-04-03","endDate":"2026-04-11"}');

    vi.setSystemTime(new Date('2026-04-17T12:00:00.000Z'));

    expect(readStoredSharedDateRangeState(getDefaultLastTwoWeeksDateRange())).toEqual({
      hasStoredSelection: true,
      range: { startDate: '2026-04-03', endDate: '2026-04-11' },
    });
  });

  it('maps the legacy lastMonth preset to the trailing 30 day range', () => {
    window.localStorage.setItem('ad-pulse-shared-date-range', '{"preset":"lastMonth"}');

    expect(readStoredSharedDateRangeState(getDefaultLastTwoWeeksDateRange())).toEqual({
      hasStoredSelection: true,
      range: { startDate: '2026-03-17', endDate: '2026-04-15' },
    });
  });
});
