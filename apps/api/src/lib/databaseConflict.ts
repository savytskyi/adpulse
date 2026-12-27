import { classifyOperationalError } from './operationalError';
import { waitFor } from './providerThrottle';

const maxAttempts = 12;
const maxWaitMs = 1_000;

/**
 * PostgreSQL can reject one of two transactions that write side by side. Nothing of the rejected one was stored, so it
 * is safe to run `write` again from the start. `write` must not call a provider. If both create the same row, the
 * rejection is a duplicate key. Any other error is thrown at once. All waits together take less than 13 seconds.
 */
export async function retryDatabaseConflicts<T>(write: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (attempt === maxAttempts || classifyOperationalError(error) !== 'database_conflict') throw error;
      await waitFor(Math.min(20 * 2 ** (attempt - 1), maxWaitMs) * (1 + Math.random()), signal);
    }
  }
}
