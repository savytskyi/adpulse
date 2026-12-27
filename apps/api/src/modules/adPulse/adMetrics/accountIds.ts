import {
  platformDbToSlug,
  platformSlugToDb,
  type AdPlatformDb,
  type AdPlatformSlug,
  type ProviderAdAccount,
} from '../types';

function resolvePlatformSlug(platform: string): AdPlatformSlug | null {
  if (platform in platformDbToSlug) {
    return platformDbToSlug[platform as AdPlatformDb];
  }

  if (platform in platformSlugToDb) {
    return platform as AdPlatformSlug;
  }

  return null;
}

export function normalizePlatformAccountId(platform: string, accountId: string): string {
  const normalizedAccountId = String(accountId || '').trim();

  if (!normalizedAccountId) {
    return normalizedAccountId;
  }

  if (resolvePlatformSlug(platform) === 'meta') {
    return normalizedAccountId.replace(/^act_/, '');
  }

  return normalizedAccountId;
}

export function buildPlatformAccountIdAliases(platform: string, accountId: string): string[] {
  const normalizedAccountId = normalizePlatformAccountId(platform, accountId);

  if (!normalizedAccountId) {
    return [];
  }

  if (resolvePlatformSlug(platform) === 'meta') {
    return /^\d+$/.test(normalizedAccountId)
      ? [normalizedAccountId, `act_${normalizedAccountId}`]
      : [normalizedAccountId];
  }

  return [normalizedAccountId];
}

export function normalizeProviderAdAccount(platform: string, account: ProviderAdAccount): ProviderAdAccount {
  return {
    ...account,
    accountId: normalizePlatformAccountId(platform, account.accountId),
  };
}

export function platformAccountIdsMatch(platform: string, left: string, right: string): boolean {
  return normalizePlatformAccountId(platform, left) === normalizePlatformAccountId(platform, right);
}

export function platformToDb(platform: string): AdPlatformDb {
  if (platform in platformDbToSlug) {
    return platform as AdPlatformDb;
  }

  const slug = resolvePlatformSlug(platform);

  if (!slug) {
    throw new Error(`Unsupported platform: ${platform}`);
  }

  return platformSlugToDb[slug];
}
