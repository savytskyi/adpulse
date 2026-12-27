import type { OrganicSocialProvider } from './types';

export const organicSocialReportProviderSet = new Set<OrganicSocialProvider>(['x', 'threads', 'facebook_page', 'instagram', 'reddit']);
export const directOrganicSocialReportProviderSet = new Set<OrganicSocialProvider>(['x', 'threads', 'reddit']);
const organicSocialSourceFilterValuePrefix = 'organic-social:';

export function buildOrganicSocialReportSourceKey(provider: OrganicSocialProvider, externalAccountId: string) {
  return `${provider}:${encodeURIComponent(externalAccountId)}`;
}

export function buildOrganicSocialSourceFilterValue(provider: OrganicSocialProvider, externalAccountId: string) {
  return `${organicSocialSourceFilterValuePrefix}${buildOrganicSocialReportSourceKey(provider, externalAccountId)}`;
}

export function parseOrganicSocialSourceFilterValue(value: string) {
  if (!value.startsWith(organicSocialSourceFilterValuePrefix)) {
    return null;
  }

  const rawValue = value.slice(organicSocialSourceFilterValuePrefix.length);
  const separatorIndex = rawValue.indexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }

  const provider = rawValue.slice(0, separatorIndex);
  if (!directOrganicSocialReportProviderSet.has(provider as OrganicSocialProvider)) {
    return null;
  }

  try {
    return {
      provider: provider as OrganicSocialProvider,
      sourceId: decodeURIComponent(rawValue.slice(separatorIndex + 1)),
    };
  } catch {
    return null;
  }
}

export function isOrganicSocialSourceFilterValue(value: string) {
  return Boolean(parseOrganicSocialSourceFilterValue(value));
}
