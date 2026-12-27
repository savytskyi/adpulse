export const operationalErrorCodes = [
  'timeout', 'cancelled', 'lease_lost', 'rate_limited', 'authorization', 'provider_unavailable', 'provider_rejected',
  'incomplete_response', 'not_configured', 'database_conflict', 'database_unavailable', 'database_error',
  'invalid_request', 'unexpected',
] as const;
export type OperationalErrorCode = typeof operationalErrorCodes[number];

const byName: Record<string, OperationalErrorCode> = {
  TimeoutError: 'timeout',
  AbortError: 'cancelled',
  CanceledError: 'cancelled',
  ClientDisconnectedError: 'cancelled',
  SchedulerLockLostError: 'lease_lost',
  ProviderThrottledError: 'rate_limited',
  ProviderReconnectRequiredError: 'authorization',
  ProviderConfigurationError: 'not_configured',
  IncompleteProviderResponseError: 'incomplete_response',
  PartialProviderResponseError: 'incomplete_response',
  PrismaClientInitializationError: 'database_unavailable',
  PrismaClientKnownRequestError: 'database_error',
  PrismaClientUnknownRequestError: 'database_error',
  PrismaClientRustPanicError: 'database_error',
  PrismaClientValidationError: 'database_error',
};

const byCode: Record<string, OperationalErrorCode> = {
  ECONNABORTED: 'timeout', ETIMEDOUT: 'timeout', ERR_CANCELED: 'cancelled',
  ECONNRESET: 'provider_unavailable', ECONNREFUSED: 'provider_unavailable', EAI_AGAIN: 'provider_unavailable',
  ENOTFOUND: 'provider_unavailable', ERR_NETWORK: 'provider_unavailable',
  P2002: 'database_conflict', P2034: 'database_conflict',
  P1001: 'database_unavailable', P1002: 'database_unavailable', P1008: 'database_unavailable', P1017: 'database_unavailable',
  P2024: 'database_unavailable', P2028: 'database_unavailable',
};

/**
 * PostgreSQL rejected a transaction because of another one that ran beside it (40001 or 40P01), and stored none of it.
 * Prisma reports this as P2034 for a query, as P2010 for a raw query, and as a bare driver error without a code for COMMIT.
 */
function isTransactionConflict(error: unknown): boolean {
  const { code, name, cause, meta } = (error ?? {}) as {
    code?: unknown; name?: unknown; cause?: { kind?: unknown };
    meta?: { driverAdapterError?: { cause?: { kind?: unknown } } };
  };
  if (code === 'P2034') return true;
  const driverCause = code === 'P2010' ? meta?.driverAdapterError?.cause : name === 'DriverAdapterError' ? cause : undefined;
  return driverCause?.kind === 'TransactionWriteConflict';
}

const lookUp = (table: Record<string, OperationalErrorCode>, key: unknown) =>
  typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;

/**
 * Reduces an error to one code from a fixed list. The result never contains text from the error, because
 * messages, URLs and provider bodies can hold credentials or personal data.
 */
export function classifyOperationalError(error: unknown): OperationalErrorCode {
  try {
    if (!error || typeof error !== 'object') return 'unexpected';
    if (isTransactionConflict(error)) return 'database_conflict';
    const { name, code, statusCode, response } = error as {
      name?: unknown; code?: unknown; statusCode?: unknown;
      response?: { status?: unknown; data?: { error?: { type?: unknown; code?: unknown } } };
    };
    const status = response?.status;
    if (typeof status === 'number') {
      const graph = response?.data?.error;
      if (status === 429 || (status === 400 && graph?.type === 'OAuthException' && [4, 17, 32, 613].includes(Number(graph.code)))) return 'rate_limited';
      if (status === 401 || status === 403 || (status === 400 && graph?.type === 'OAuthException')) return 'authorization';
      if (status === 408) return 'timeout';
      return status >= 500 ? 'provider_unavailable' : 'provider_rejected';
    }
    return lookUp(byCode, code) || lookUp(byName, name)
      || (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500 ? 'invalid_request' : 'unexpected');
  } catch {
    return 'unexpected';
  }
}
