import { createHash } from 'node:crypto';
import { secureStringEqual } from './secureCompare';

const digestPrefix = 'sha256:';

export function storeOAuthState(state: string): string {
  return digestPrefix + createHash('sha256').update(state).digest('hex');
}

export function matchesOAuthState(stored: unknown, supplied: string | null | undefined): boolean {
  if (typeof stored !== 'string' || !supplied || supplied.startsWith(digestPrefix)) return false;

  // Allow callbacks for flows started before the rollout.
  return secureStringEqual(stored, stored.startsWith(digestPrefix) ? storeOAuthState(supplied) : supplied);
}

export function publicOAuthError(value: string) {
  return value === 'access_denied' || value === 'user_denied' ? value : 'oauth_failed';
}
