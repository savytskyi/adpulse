import type { DateRange } from '../types';
import { dayCount, toUtcDate } from './math';

const formatter = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function formatRangeLabel(range: DateRange): string {
  const startLabel = formatter.format(toUtcDate(range.start));
  const endLabel = formatter.format(toUtcDate(range.end));

  if (range.start === range.end) {
    return `on ${startLabel}`;
  }

  if (dayCount(range) === 3) {
    return `in the last 3 days`;
  }

  return `from ${startLabel} to ${endLabel}`;
}
