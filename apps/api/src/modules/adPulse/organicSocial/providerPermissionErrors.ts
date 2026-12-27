import axios from 'axios';
import { organicSocialReadOnlyScopes } from './organicSocialTypes';
import { readAxiosErrorMessage } from '../socialAudience/shared';

const requiredScopeFragments = Array.from(new Set(
  Object.values(organicSocialReadOnlyScopes).flat().map((scope) => scope.toLowerCase()),
));

export function isOrganicSocialPermissionError(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return false;
  }

  const status = error.response?.status;
  if (status !== 400 && status !== 403) {
    return false;
  }

  const message = readAxiosErrorMessage(error).toLowerCase();
  if (!message) {
    return false;
  }

  if (message.includes('insufficient_scope') || message.includes('insufficient scope')) {
    return true;
  }

  if (requiredScopeFragments.some((scope) => message.includes(scope))) {
    return true;
  }

  const mentionsAccessGrant = message.includes('permission') || message.includes('permissions') || message.includes('scope') || message.includes('scopes');
  const asksForReauthorization = message.includes('required')
    || message.includes('requires')
    || message.includes('missing')
    || message.includes('not authorized')
    || message.includes('not authorised');

  return mentionsAccessGrant && asksForReauthorization;
}
