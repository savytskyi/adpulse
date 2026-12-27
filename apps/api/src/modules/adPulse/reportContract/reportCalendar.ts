import type { DateRange } from '../types';

const hour = 3_600_000;
const day = 24 * hour;
const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const clockFormatters = new Map<string, Intl.DateTimeFormat>();

export function isReportCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function canonicalReportingTimezone(value: string | null | undefined): string | null {
  if (!value || /^[+-]/.test(value)) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function zonedDateString(instant: Date, timezone: string): string {
  let formatter = dateFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, calendar: 'iso8601', year: 'numeric', month: '2-digit', day: '2-digit',
    });
    dateFormatters.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(instant);
  const part = (type: 'year' | 'month' | 'day') => parts.find((entry) => entry.type === type)!.value;
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

export function shiftDateString(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().split('T')[0];
}

function localDayStart(label: string, timezone: string): Date {
  const utcMidnight = Date.parse(`${label}T00:00:00.000Z`);
  if (timezone === 'UTC') return new Date(utcMidnight);

  const localClock = clockFormatters.get(timezone) ?? new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  clockFormatters.set(timezone, localClock);
  const midnightCandidates = [-day, 0, day].map((delta) => {
    const probe = new Date(utcMidnight + delta);
    const localAsUtc = Date.parse(`${zonedDateString(probe, timezone)}T${localClock.format(probe)}Z`);
    return new Date(utcMidnight - (localAsUtc - probe.getTime()));
  }).filter((candidate) => zonedDateString(candidate, timezone) === label && localClock.format(candidate) === '00:00:00');

  // Use the first occurrence of a repeated midnight. For a clock gap at midnight
  // (including a skipped date), use the first instant on or after the label.
  if (midnightCandidates.length) return new Date(Math.min(...midnightCandidates.map(Number)));
  let lower = utcMidnight - 2 * day;
  let upper = utcMidnight + 2 * day;
  while (upper - lower > 1) {
    const middle = Math.floor((lower + upper) / 2);
    if (zonedDateString(new Date(middle), timezone) < label) lower = middle;
    else upper = middle;
  }
  return new Date(upper);
}

/** Inclusive calendar labels become a half-open filter for UTC instants. */
export function reportingTimestampFilter(range: DateRange, timezone: string) {
  return { gte: localDayStart(range.start, timezone), lt: localDayStart(shiftDateString(range.end, 1), timezone) };
}

/** Daily tables store labels encoded as UTC dates. */
export function calendarLabelFilter(range: DateRange) {
  return reportingTimestampFilter(range, 'UTC');
}
