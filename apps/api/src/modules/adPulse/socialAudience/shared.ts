import axios from 'axios';
import { Prisma } from '../../../generated/prisma/client';
import { shiftDateString, toDateString } from '../socialAudienceTypes';

export { withProviderRetry as withRetry } from '../../../lib/providerRequests';

export function safeNumber(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function readMetadata(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export function toNullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

export function readAxiosErrorMessage(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error ? error.message : String(error);
  }

  const payload = error.response?.data;
  if (typeof payload === 'string' && payload.trim()) {
    return payload;
  }

  if (payload && typeof payload === 'object') {
    const payloadRecord = payload as Record<string, unknown>;
    const nestedError = payloadRecord.error && typeof payloadRecord.error === 'object'
      ? (payloadRecord.error as Record<string, unknown>)
      : null;
    if (typeof nestedError?.message === 'string' && nestedError.message.trim()) {
      return nestedError.message;
    }
    if (typeof payloadRecord.error_description === 'string' && payloadRecord.error_description.trim()) {
      return payloadRecord.error_description;
    }
    if (typeof payloadRecord.detail === 'string' && payloadRecord.detail.trim()) {
      return payloadRecord.detail;
    }
    if (typeof payloadRecord.message === 'string' && payloadRecord.message.trim()) {
      return payloadRecord.message;
    }
    if (typeof payloadRecord.title === 'string' && payloadRecord.title.trim()) {
      return payloadRecord.title;
    }
    if (typeof payloadRecord.error === 'string' && payloadRecord.error.trim()) {
      return payloadRecord.error;
    }
  }

  return error.message;
}

export function isReconnectRequiredError(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return false;
  }

  const status = error.response?.status;
  const message = readAxiosErrorMessage(error).toLowerCase();
  const providerErrorCode = readProviderErrorCode(error);

  return status === 401
    || providerErrorCode === 190
    || isReconnectAuthMessage(message);
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readProviderErrorCode(error: unknown): number | null {
  if (!axios.isAxiosError(error)) {
    return null;
  }

  const payload = readRecord(error.response?.data);
  const nestedError = readRecord(payload?.error);
  const value = nestedError?.code ?? payload?.code;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function isReconnectAuthMessage(message: string) {
  return message.includes('invalid_grant')
    || message.includes('invalid oauth')
    || message.includes('empty_access_token')
    || message.includes('oauth2_access_token')
    || message.includes('error validating access token')
    || message.includes('invalid access token')
    || message.includes('access token is invalid')
    || message.includes('expired access token')
    || message.includes('access token has expired')
    || message.includes('token has expired')
    || message.includes('token has been expired or revoked')
    || message.includes('expired or revoked')
    || message.includes('invalid token')
    || message.includes('bad bearer token')
    || message.includes('token has been revoked')
    || message.includes('session has expired');
}

export function inferInsightDateFromEndTime(endTime: string) {
  const parsed = new Date(endTime);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return shiftDateString(toDateString(parsed), -1);
}

// Some Meta daily insights expose the next UTC midnight as `end_time`, so request one extra
// day on both sides when we need to map `end_time` back to the requested date range.
export function buildMetaAudienceInsightWindow(dateFrom: string, dateTo: string) {
  return {
    since: shiftDateString(dateFrom, -1),
    until: shiftDateString(dateTo, 1),
  };
}

export function clampAudienceSyncEndDate(dateTo: string, today = toDateString(new Date())) {
  return dateTo > today ? today : dateTo;
}

// Instagram insights use an exclusive `until` boundary for daily metrics. Clamp the
// effective sync end before calling this so yesterday can be requested with `until=today`.
export function buildInstagramAudienceInsightWindow(dateFrom: string, dateTo: string) {
  return {
    since: dateFrom,
    until: shiftDateString(dateTo, 1),
  };
}

export function clampInstagramAudienceSyncEndDate(dateTo: string, today = toDateString(new Date())) {
  return clampAudienceSyncEndDate(dateTo, shiftDateString(today, -1));
}

export function extractMetricCount(value: unknown): number | null {
  if (typeof value === 'number' || typeof value === 'string') {
    const count = safeNumber(value);
    return Number.isFinite(count) ? Math.round(count) : null;
  }

  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const nestedCandidates = [record.value, record.total, record.count];

  for (const candidate of nestedCandidates) {
    if (candidate === undefined || candidate === null) {
      continue;
    }

    const extracted = extractMetricCount(candidate);
    if (extracted !== null) {
      return extracted;
    }
  }

  return null;
}
