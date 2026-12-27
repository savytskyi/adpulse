import { DateRange } from '../types';
import { shiftDateString, zonedDateString } from './reportCalendar';

export { shiftDateString } from './reportCalendar';

export function toUtcDate(value: string, endOfDay = false): Date {
  const suffix = endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z';
  return new Date(`${value}${suffix}`);
}

export function listDateRangeDays(range: DateRange): string[] {
  const dates: string[] = [];
  const cursor = toUtcDate(range.start);
  const end = toUtcDate(range.end);

  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
}

export function dayDiff(range: DateRange): number {
  const start = toUtcDate(range.start).getTime();
  const end = toUtcDate(range.end).getTime();
  return Math.floor((end - start) / 86400000) + 1;
}

/**
 * The period of equal length that ends the day before the current one. "Previous day" is that period for a one-day
 * report. For a longer report one day has nothing to be compared with, so both modes use the previous period.
 */
export function resolveComparisonRange(currentRange: DateRange, comparisonMode: 'NONE' | 'PREVIOUS_PERIOD' | 'PREVIOUS_DAY') {
  if (comparisonMode !== 'NONE') {
    const days = dayDiff(currentRange);
    const comparisonEnd = shiftDateString(currentRange.start, -1);
    return {
      start: shiftDateString(comparisonEnd, -(days - 1)),
      end: comparisonEnd,
    } satisfies DateRange;
  }

  return null;
}

export function formatPeriodLabelFromRange(range: DateRange): string {
  const formatter = new Intl.DateTimeFormat('en-IE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const start = formatter.format(toUtcDate(range.start));
  const end = formatter.format(toUtcDate(range.end));
  return range.start === range.end ? start : `${start} to ${end}`;
}

export function resolveReportRanges(
  timezone: string,
  period: 'YESTERDAY' | 'LAST_3_DAYS' | 'LAST_7_DAYS',
  comparisonMode: 'NONE' | 'PREVIOUS_PERIOD' | 'PREVIOUS_DAY',
  now = new Date(),
  selectedRange: DateRange | null = null,
) {
  const localToday = zonedDateString(now, timezone);
  const currentRange =
    selectedRange
    || (period === 'YESTERDAY'
      ? { start: shiftDateString(localToday, -1), end: shiftDateString(localToday, -1) }
      : period === 'LAST_3_DAYS'
        ? { start: shiftDateString(localToday, -3), end: shiftDateString(localToday, -1) }
        : { start: shiftDateString(localToday, -7), end: shiftDateString(localToday, -1) });

  const comparisonRange = resolveComparisonRange(currentRange, comparisonMode);

  const periodLabel =
    selectedRange
      ? formatPeriodLabelFromRange(selectedRange)
      : period === 'YESTERDAY'
        ? 'Yesterday'
        : period === 'LAST_3_DAYS'
          ? 'Last 3 days'
          : 'Last 7 days';

  return {
    currentRange,
    comparisonRange,
    periodLabel,
  };
}
