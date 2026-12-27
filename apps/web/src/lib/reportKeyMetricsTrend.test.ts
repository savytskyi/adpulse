import { describe, expect, it } from 'vitest';
import { getKeyMetricsTrendWindow } from './reportKeyMetricsTrend';

describe('reportKeyMetricsTrend', () => {
  it('uses a trailing last-month window when current and previous ranges fit inside it', () => {
    expect(getKeyMetricsTrendWindow('2026-04-10', '2026-04-12')).toEqual({
      startDate: '2026-03-14',
      endDate: '2026-04-12',
      includeComparison: false,
      mode: 'lastMonth',
    });
  });

  it('keeps an already month-sized current range as the graph window', () => {
    expect(getKeyMetricsTrendWindow('2026-04-01', '2026-04-30')).toEqual({
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      includeComparison: false,
      mode: 'currentRange',
    });

  });

  it('falls back to previous plus current when the comparison does not fit in the last-month window', () => {
    expect(getKeyMetricsTrendWindow('2026-04-10', '2026-04-29')).toEqual({
      startDate: '2026-03-21',
      endDate: '2026-04-29',
      includeComparison: true,
      mode: 'comparisonRange',
    });

    expect(getKeyMetricsTrendWindow('2026-04-01', '2026-04-29')).toEqual({
      startDate: '2026-03-03',
      endDate: '2026-04-29',
      includeComparison: true,
      mode: 'comparisonRange',
    });
  });

  it('handles invalid ranges defensively', () => {
    expect(getKeyMetricsTrendWindow('2026-04-12', '2026-04-10')).toEqual({
      startDate: '2026-04-12',
      endDate: '2026-04-10',
      includeComparison: false,
      mode: 'currentRange',
    });
  });
});
