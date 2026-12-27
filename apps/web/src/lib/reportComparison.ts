import { addUtcDays, formatInputDate, parseInputDate } from './reportsDashboard';
import { countInclusiveDateRangeDays, validateReportDateRange } from './reportDateRange';
import type { ReportConfig } from './types';

export type ReportComparisonMode = ReportConfig['comparisonMode'];

/** "Previous day" compares one day with the day before. A longer report uses the previous period of the same length. */
export function getComparisonModeLabel(comparisonMode: ReportComparisonMode, range?: { startDate: string; endDate: string }) {
  if (comparisonMode === 'none') {
    return 'comparison';
  }

  return comparisonMode === 'previousDay' && (!range || range.startDate === range.endDate) ? 'previous day' : 'previous period';
}

export function getComparisonLegendLabel(comparisonMode: ReportComparisonMode, range?: { startDate: string; endDate: string }) {
  const label = getComparisonModeLabel(comparisonMode, range);
  return `${label.slice(0, 1).toUpperCase()}${label.slice(1)}`;
}

export function getComparisonDateRange(startDate: string, endDate: string, comparisonMode: ReportComparisonMode) {
  if (comparisonMode === 'none' || validateReportDateRange(startDate, endDate)) {
    return null;
  }

  const days = countInclusiveDateRangeDays(startDate, endDate);
  const comparisonEnd = addUtcDays(parseInputDate(startDate), -1);
  const comparisonStart = addUtcDays(comparisonEnd, -(days - 1));

  return {
    startDate: formatInputDate(comparisonStart),
    endDate: formatInputDate(comparisonEnd),
  };
}
