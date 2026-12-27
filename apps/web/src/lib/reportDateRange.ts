export const maxReportDateRangeDays = 31;

export type ReportDateRangeValidationMessages = {
  invalidDatesMessage?: string;
  invalidOrderMessage?: string;
  missingDatesMessage?: string;
  tooLongMessage?: string;
};

export function toDateInputValue(value: string | null | undefined) {
  return value ? value.slice(0, 10) : '';
}

export function isReportDateValue(value: string | null | undefined) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseReportDateValue(value: string | null | undefined) {
  if (!isReportDateValue(value)) {
    return null;
  }

  return new Date(`${value}T00:00:00.000Z`);
}

export function formatReportDateLabel(value: string | null | undefined, fallback = 'Unknown date') {
  const date = parseReportDateValue(value);
  if (!date) {
    return fallback;
  }

  return new Intl.DateTimeFormat('en-IE', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(date);
}

export function formatReportDateRange(startDate: string, endDate: string, fallback = 'Date range unavailable') {
  const start = parseReportDateValue(toDateInputValue(startDate));
  const end = parseReportDateValue(toDateInputValue(endDate));
  if (!start || !end) {
    return fallback;
  }

  const formatter = new Intl.DateTimeFormat('en-IE', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  const startLabel = formatter.format(start);
  const endLabel = formatter.format(end);
  return toDateInputValue(startDate) === toDateInputValue(endDate) ? startLabel : `${startLabel} to ${endLabel}`;
}

export function countInclusiveDateRangeDays(startDate: string, endDate: string) {
  const start = parseReportDateValue(startDate);
  const end = parseReportDateValue(endDate);
  if (!start || !end) {
    return Number.NaN;
  }

  return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
}

export function validateReportDateRange(
  startDate: string,
  endDate: string,
  messages: ReportDateRangeValidationMessages = {},
) {
  if (!startDate || !endDate) {
    return messages.missingDatesMessage || 'Select both start and end dates before continuing.';
  }

  if (!isReportDateValue(startDate) || !isReportDateValue(endDate)) {
    return messages.invalidDatesMessage || 'Select valid start and end dates before continuing.';
  }

  if (endDate < startDate) {
    return messages.invalidOrderMessage || 'End date must be on or after start date';
  }

  // Today has begun as soon as it begins in the first timezone, UTC+14.
  if (endDate > new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10)) {
    return 'End date cannot be in the future';
  }

  if (countInclusiveDateRangeDays(startDate, endDate) > maxReportDateRangeDays) {
    return messages.tooLongMessage || `Select a date range of ${maxReportDateRangeDays} days or fewer before continuing.`;
  }

  return null;
}
