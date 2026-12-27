import { percentChange } from '../money/percentChange';
import type { DateRange } from '../types';

export function round(value: number, precision = 2): number {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function percentDelta(current: number | null, baseline: number | null): number | null {
  return percentChange(current, baseline, 1);
}

export function padDatePart(value: number): string {
  return String(value).padStart(2, '0');
}

export function toUtcDate(value: string, endOfDay = false): Date {
  const suffix = endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z';
  return new Date(`${value}${suffix}`);
}

export function shiftDateString(value: string, days: number): string {
  const date = toUtcDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.getUTCFullYear()}-${padDatePart(date.getUTCMonth() + 1)}-${padDatePart(date.getUTCDate())}`;
}

export function dayCount(range: DateRange): number {
  const start = toUtcDate(range.start).getTime();
  const end = toUtcDate(range.end).getTime();
  return Math.floor((end - start) / 86400000) + 1;
}

export function dayDifference(start: string, end: string): number {
  const startTime = toUtcDate(start).getTime();
  const endTime = toUtcDate(end).getTime();
  return Math.floor((endTime - startTime) / 86400000);
}

export function listDateStrings(range: DateRange): string[] {
  const dates: string[] = [];
  const days = dayCount(range);

  for (let index = 0; index < days; index += 1) {
    dates.push(shiftDateString(range.start, index));
  }

  return dates;
}
