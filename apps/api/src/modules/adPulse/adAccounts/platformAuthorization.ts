import type { Prisma } from '../../../generated/prisma/client';
import { awaitProviderRequest, withProviderSignal } from '../../../lib/providerRequests';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { getAdsProvider } from '../providers';
import { type ProviderConnectResult, platformSlugToDb } from '../types';
import type { AdPulseWorkspaceScope } from '../workspace/workspaceTenant';
import { ensurePlatform, listProviderAccounts } from './adPulseConnectionUtils';

// The sign-in of somebody outside the workspace before they have chosen accounts. It is one encrypted value that the
// caller keeps. No connection of the workspace knows it, so nothing can list, select or import its accounts.

export type AuthorizedAccount = { id: string; name: string };
/** Runs in the transaction that stores the connection. It throws when the person or the workspace has withdrawn since. */
export type ConfirmChoice = (tx: Prisma.TransactionClient) => Promise<void>;

type Accounts = Awaited<ReturnType<typeof listProviderAccounts>>;
export type PlatformAuthorization = { credentials: ReturnType<typeof buildPlatformCredentials>; metadata: unknown; accounts: Accounts };

export function buildPlatformCredentials(result: ProviderConnectResult) {
  return {
    externalUserId: result.externalUserId ?? null,
    encryptedAccessToken: tokenEncryptionService.encrypt(result.accessToken),
    encryptedRefreshToken: tokenEncryptionService.encrypt(result.refreshToken),
    tokenExpiresAt: result.expiresAt,
    status: 'CONNECTED' as const,
    reconnectRequiredAt: null,
  };
}

/** Exchanges the code and reads the accounts. It writes nothing. */
export async function authorizePlatform(scope: AdPulseWorkspaceScope, platformValue: string, code: string, redirectUri: string): Promise<string> {
  const platform = ensurePlatform(platformValue);
  const signal = AbortSignal.timeout(60_000);
  const result = await withProviderSignal(signal, () => awaitProviderRequest(signal, () => getAdsProvider(platform).connect({ code, redirectUri })));
  const credentials = buildPlatformCredentials(result);
  const accounts = await listProviderAccounts({
    ...credentials, ...scope, id: 'not-connected', platform: platformSlugToDb[platform], credentialRevision: 0, metadata: result.metadata,
  });
  return tokenEncryptionService.encrypt(JSON.stringify({ credentials, metadata: result.metadata, accounts: [...accounts] }))!;
}

export function openPlatformAuthorization(authorization: string): PlatformAuthorization {
  const { credentials, metadata, accounts } = JSON.parse(tokenEncryptionService.decrypt(authorization)!) as {
    credentials: PlatformAuthorization['credentials'] & { tokenExpiresAt: string | null }; metadata: unknown; accounts: Array<[string, Accounts extends Map<string, infer Account> ? Account : never]>;
  };
  return {
    credentials: { ...credentials, tokenExpiresAt: credentials.tokenExpiresAt ? new Date(credentials.tokenExpiresAt) : null }, metadata, accounts: new Map(accounts),
  };
}

export const listAuthorizedAccounts = (authorization: string): AuthorizedAccount[] => (
  [...openPlatformAuthorization(authorization).accounts.values()].map(({ accountId, accountName }) => ({ id: accountId, name: accountName })));
