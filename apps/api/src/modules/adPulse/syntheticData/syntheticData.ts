import { isSyntheticDemoServer } from '../../../serverExtension';

export const SEEDED_CONNECTION_SOURCE = 'mock_seed';
const syntheticSources = new Set(['mock', SEEDED_CONNECTION_SOURCE, 'local_mock_data']);

export function hasSyntheticSource(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
  const { source, seedSource } = metadata as Record<string, unknown>;
  return (typeof source === 'string' && syntheticSources.has(source))
    || (typeof seedSource === 'string' && syntheticSources.has(seedSource));
}

export function isSyntheticConnection(connection: { metadata: unknown } | null | undefined) {
  return hasSyntheticSource(connection?.metadata);
}

/** Synthetic accounts report only in the demo. In production that takes a program that serves nothing else. The flag alone changes nothing there. */
export function isSyntheticReportingEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.ADPULSE_SYNTHETIC_DEMO === 'true' && (env.NODE_ENV !== 'production' || isSyntheticDemoServer());
}

/** Synthetic accounts are used only when the demo is on and the workspace has no real account. The two never mix. */
export function filterReportableAccounts<T extends { platformConnection: { metadata: unknown } }>(accounts: T[]): T[] {
  const real = accounts.filter((account) => !isSyntheticConnection(account.platformConnection));
  return real.length > 0 || !isSyntheticReportingEnabled() ? real : accounts;
}
