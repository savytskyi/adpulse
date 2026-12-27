import { BadRequestError } from '../../../middleware/errorHandler';
import type { DateRange } from '../types';
import { isReportCalendarDate } from './reportCalendar';

export const maxReportRangeDays = 31;

export function countReportRangeDays(range: DateRange): number {
  const start = new Date(`${range.start}T00:00:00.000Z`).getTime();
  const end = new Date(`${range.end}T00:00:00.000Z`).getTime();

  return Math.floor((end - start) / 86400000) + 1;
}

export function assertReportRangeWithinLimit(range: DateRange, context: string): void {
  if (!isReportCalendarDate(range.start) || !isReportCalendarDate(range.end)) {
    throw new BadRequestError('startDate and endDate must be valid YYYY-MM-DD values');
  }
  if (range.end < range.start) {
    throw new BadRequestError('endDate must be on or after startDate');
  }
  // Today has begun as soon as it begins in the first timezone, UTC+14.
  if (range.end > new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10)) {
    throw new BadRequestError('Select an end date that is not in the future');
  }
  if (countReportRangeDays(range) <= maxReportRangeDays) {
    return;
  }

  throw new BadRequestError(`Select a date range of ${maxReportRangeDays} days or fewer ${context}`);
}

export function readOptionalReportRange(start: unknown, end: unknown, context: string): DateRange | null {
  if (start == null && end == null) return null;
  if (start == null || end == null) {
    throw new BadRequestError('Provide both startDate and endDate');
  }
  if (!isReportCalendarDate(start) || !isReportCalendarDate(end)) {
    throw new BadRequestError('startDate and endDate must be valid YYYY-MM-DD values');
  }
  const range = { start, end };
  assertReportRangeWithinLimit(range, context);
  return range;
}
