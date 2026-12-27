import { isReportDateValue } from './reportDateRange';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isText(value: unknown): value is string {
  return typeof value === 'string';
}

export function isNullableText(value: unknown): value is string | null {
  return value === null || isText(value);
}

export function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isNullableNumber(value: unknown): value is number | null {
  return value === null || isNumber(value);
}

export function isArrayOf(value: unknown, check: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(check);
}

export function optional(value: unknown, check: (value: unknown) => boolean) {
  return value === undefined || check(value);
}

export function oneOf(value: unknown, choices: readonly string[]) {
  return isText(value) && choices.includes(value);
}

export function isDate(value: unknown): value is string {
  return isText(value) && isReportDateValue(value);
}

export function isTimestamp(value: unknown) {
  return isText(value) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)
    && isDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

export function isCurrency(value: unknown) {
  return isText(value) && /^[A-Z]{3}$/.test(value);
}

export function isCount(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

export function isRange(start: unknown, end: unknown) {
  return isDate(start) && isDate(end) && start <= end;
}

export function isDateRange(value: unknown) {
  return isRecord(value) && isRange(value.start, value.end);
}

export function hasOptionalFields(value: Record<string, unknown>, keys: readonly string[], check: (value: unknown) => boolean) {
  return keys.every((key) => optional(value[key], check));
}
