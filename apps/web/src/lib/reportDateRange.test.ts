import { describe, expect, it, vi } from 'vitest';
import {
  countInclusiveDateRangeDays,
  formatReportDateLabel,
  formatReportDateRange,
  isReportDateValue,
  parseReportDateValue,
  toDateInputValue,
  validateReportDateRange,
} from './reportDateRange';

describe('reportDateRange', () => {
  it('counts inclusive UTC date ranges', () => {
    expect(countInclusiveDateRangeDays('2026-04-10', '2026-04-10')).toBe(1);
    expect(countInclusiveDateRangeDays('2026-04-10', '2026-04-12')).toBe(3);
  });

  it('rejects malformed and impossible calendar dates', () => {
    expect(isReportDateValue('2026-04-10')).toBe(true);
    expect(isReportDateValue('2026-02-31')).toBe(false);
    expect(isReportDateValue('not-a-date')).toBe(false);
    expect(parseReportDateValue('2026-02-31')).toBeNull();
    expect(countInclusiveDateRangeDays('2026-02-31', '2026-03-01')).toBeNaN();
  });

  it('validates missing, reversed, and overlong ranges', () => {
    expect(validateReportDateRange('', '2026-04-10')).toBe('Select both start and end dates before continuing.');
    expect(validateReportDateRange('2026-02-31', '2026-04-10')).toBe('Select valid start and end dates before continuing.');
    expect(validateReportDateRange('2026-04-11', '2026-04-10')).toBe('End date must be on or after start date');
    expect(validateReportDateRange('2026-03-01', '2026-04-10')).toBe('Select a date range of 31 days or fewer before continuing.');
    expect(validateReportDateRange('2026-04-01', '2026-04-30')).toBeNull();
  });

  it('refuses future dates, but accepts today in every timezone', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-04-10T11:00:00Z'));
      expect(validateReportDateRange('2026-04-08', '2026-04-11')).toBeNull();
      expect(validateReportDateRange('2026-04-08', '2026-04-12')).toMatch(/future/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports context-specific validation copy', () => {
    expect(validateReportDateRange('', '2026-04-10', {
      missingDatesMessage: 'Pick both dates before previewing.',
    })).toBe('Pick both dates before previewing.');
  });

  it('formats report dates and ranges with safe fallbacks', () => {
    expect(toDateInputValue('2026-04-10T00:00:00.000Z')).toBe('2026-04-10');
    expect(formatReportDateLabel('2026-04-10')).toBe('10 Apr 2026');
    expect(formatReportDateLabel('bad-date')).toBe('Unknown date');
    expect(formatReportDateRange('2026-04-10', '2026-04-12')).toBe('10 Apr 2026 to 12 Apr 2026');
    expect(formatReportDateRange('2026-04-10T00:00:00.000Z', '2026-04-10T23:59:59.999Z')).toBe('10 Apr 2026');
    expect(formatReportDateRange('bad-date', '2026-04-10')).toBe('Date range unavailable');
  });
});
