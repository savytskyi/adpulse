import { IncompleteProviderResponseError } from '../../../lib/providerPagination';
export function getProviderErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('response' in error)) {
    return null;
  }

  const response = (error as { response?: { status?: unknown; data?: { error?: { type?: unknown; code?: unknown } } } }).response;
  const graphError = response?.data?.error;
  if (response?.status === 400 && graphError?.type === 'OAuthException' &&
      [4, 17, 32, 613].includes(Number(graphError.code))) {
    return 429;
  }
  return typeof response?.status === 'number' ? response.status : null;
}

export function getErrorStatusCode(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('statusCode' in error)) {
    return null;
  }

  const statusCode = (error as { statusCode?: unknown }).statusCode;
  return typeof statusCode === 'number' ? statusCode : null;
}

export function collectProviderErrorMessages(value: unknown, messages: Set<string>, depth = 0): void {
  if (depth > 8 || value === null || value === undefined) {
    return;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) {
      messages.add(trimmed);
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectProviderErrorMessages(item, messages, depth + 1));
    return;
  }

  if (typeof value !== 'object') {
    return;
  }

  const record = value as Record<string, unknown>;
  ['message', 'error', 'errors', 'details', 'description'].forEach((key) => {
    if (key in record) {
      collectProviderErrorMessages(record[key], messages, depth + 1);
    }
  });
}

export function getProviderErrorMessages(error: unknown): string[] {
  const messages = new Set<string>();

  if (error && typeof error === 'object' && 'response' in error) {
    collectProviderErrorMessages((error as { response?: { data?: unknown } }).response?.data, messages);
  }

  if (error instanceof Error && error.message.trim()) {
    messages.add(error.message.trim());
  }

  return Array.from(messages);
}

export function buildProviderErrorLogContext(error: unknown) {
  return {
    statusCode: getErrorStatusCode(error),
    providerStatusCode: getProviderErrorStatus(error),
    providerMessages: getProviderErrorMessages(error).slice(0, 5),
    error,
  };
}

export function hasProviderErrorMessage(error: unknown, matcher: (message: string) => boolean): boolean {
  return getProviderErrorMessages(error).some(matcher);
}

export function isHourlyUnsupportedProviderMessage(message: string): boolean {
  return /(hourly|intraday|daypart|stat_time_hour|segments\.hour).*(not supported|unsupported|not available)|\b(not supported|unsupported|not available)\b.*(hourly|intraday|daypart|stat_time_hour|segments\.hour)/i.test(message);
}

export function isTemporaryHourlyProviderMessage(message: string): boolean {
  return /(timed out|timeout|temporar|try again|rate limit|too many requests|service unavailable|bad gateway|gateway timeout|is not configured for live reporting)/i.test(message);
}

export function isRecoverableLiveProviderMessage(message: string): boolean {
  return /(invalid query parameters passed to request|invalid_value_for_field|date_too_early|temporar|try again|rate limit|too many requests|service unavailable|bad gateway|gateway timeout|is not configured for live reporting)/i.test(message);
}

export function classifyRecoverableLiveProviderError(error: unknown): 'provider_unavailable' | null {
  if (error instanceof IncompleteProviderResponseError || (error instanceof Error &&
      ['ProviderConfigurationError', 'TimeoutError'].includes(error.name))) {
    return 'provider_unavailable';
  }

  if (error && typeof error === 'object' && 'code' in error &&
      ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'ERR_NETWORK'].includes(String(error.code))) {
    return 'provider_unavailable';
  }

  const status = getProviderErrorStatus(error);
  if (status === 408 || status === 429 || (status !== null && status >= 500)) {
    return 'provider_unavailable';
  }

  if (status === 400 && hasProviderErrorMessage(error, isRecoverableLiveProviderMessage)) {
    return 'provider_unavailable';
  }

  return null;
}

export function classifyRecoverableHourlyProviderError(error: unknown): 'unsupported' | 'temporary_failure' | null {
  if (hasProviderErrorMessage(error, isHourlyUnsupportedProviderMessage)) {
    return 'unsupported';
  }

  if (classifyRecoverableLiveProviderError(error)) {
    return 'temporary_failure';
  }

  if (hasProviderErrorMessage(error, isTemporaryHourlyProviderMessage)) {
    return 'temporary_failure';
  }

  return null;
}
