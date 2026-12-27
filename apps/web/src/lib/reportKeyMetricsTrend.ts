import { addUtcDays, formatInputDate, parseInputDate } from './reportsDashboard';
import { countInclusiveDateRangeDays } from './reportDateRange';
import { getComparisonDateRange } from './reportComparison';

const keyMetricsLastMonthDays = 30;

export type KeyMetricsTrendWindowMode = 'currentRange' | 'lastMonth' | 'comparisonRange';

export type KeyMetricsTrendWindow = {
  endDate: string;
  includeComparison: boolean;
  mode: KeyMetricsTrendWindowMode;
  startDate: string;
};

export function getKeyMetricsTrendWindow(startDate: string, endDate: string): KeyMetricsTrendWindow {
  const currentDays = countInclusiveDateRangeDays(startDate, endDate);
  if (!Number.isFinite(currentDays) || currentDays <= 0) {
    return { startDate, endDate, includeComparison: false, mode: 'currentRange' };
  }

  if (currentDays >= keyMetricsLastMonthDays) {
    return { startDate, endDate, includeComparison: false, mode: 'currentRange' };
  }

  const lastMonthStartDate = formatInputDate(addUtcDays(parseInputDate(endDate), -(keyMetricsLastMonthDays - 1)));
  const comparisonRange = getComparisonDateRange(startDate, endDate, 'previousPeriod');

  if (comparisonRange && comparisonRange.startDate >= lastMonthStartDate) {
    return {
      startDate: lastMonthStartDate,
      endDate,
      includeComparison: false,
      mode: 'lastMonth',
    };
  }

  return {
    startDate: comparisonRange?.startDate || startDate,
    endDate,
    includeComparison: true,
    mode: 'comparisonRange',
  };
}
