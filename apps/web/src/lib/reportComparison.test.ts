import { describe, expect, it } from 'vitest';
import {
  getComparisonDateRange,
  getComparisonLegendLabel,
  getComparisonModeLabel,
} from './reportComparison';

describe('reportComparison', () => {
  it('builds the previous-period range with the same duration', () => {
    expect(getComparisonDateRange('2026-04-10', '2026-04-12', 'previousPeriod')).toEqual({
      startDate: '2026-04-07',
      endDate: '2026-04-09',
    });
  });

  it('compares one day with the day before, and several days with as many days before them', () => {
    expect(getComparisonDateRange('2026-04-12', '2026-04-12', 'previousDay')).toEqual({ startDate: '2026-04-11', endDate: '2026-04-11' });
    expect(getComparisonDateRange('2026-04-10', '2026-04-12', 'previousDay')).toEqual({ startDate: '2026-04-07', endDate: '2026-04-09' });
  });

  it('returns no comparison range when comparisons are disabled', () => {
    expect(getComparisonDateRange('2026-04-10', '2026-04-12', 'none')).toBeNull();
  });

  it('formats labels for comparison UI copy', () => {
    expect(getComparisonModeLabel('previousDay')).toBe('previous day');
    expect(getComparisonModeLabel('previousDay', { startDate: '2026-04-12', endDate: '2026-04-12' })).toBe('previous day');
    expect(getComparisonModeLabel('previousDay', { startDate: '2026-04-10', endDate: '2026-04-12' })).toBe('previous period');
    expect(getComparisonLegendLabel('previousDay', { startDate: '2026-04-10', endDate: '2026-04-12' })).toBe('Previous period');
    expect(getComparisonLegendLabel('previousPeriod')).toBe('Previous period');
  });
});
