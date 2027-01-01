import { awaitProviderRequest, getProviderSignal, withProviderSignal } from '../../../lib/providerRequests';
import { storeOAuthState } from '../../../utils/oauthState';
import { Prisma, type PlatformConnection } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { getAdsProvider } from '../providers';
import { buildDefaultReportConfigCreateInput } from '../delivery/reportConfigDefaults';
import { buildPlatformAccountIdAliases, normalizeProviderAdAccount } from '../adMetrics/accountIds';
import { TokenEncryptionService } from '../../../lib/tokenEncryption';
import {
  filterSupportedPlatformDbValues,
  isSupportedAdPlatform,
  supportedAdPlatformDbValues,
  supportedAdPlatforms,
  type SupportedAdPlatformSlug,
} from '../adMetrics/platformCatalog';
import { ProviderConnectionContext, platformDbToSlug } from '../types';
import { workspaceTransaction } from '../workspace/workspaceTransaction';
import { type AdPulseWorkspaceScope, type AdPulseTenantScope, getTenantUserId, tenantCreate, tenantWhere } from '../workspace/workspaceTenant';

const tokenEncryptionService = new TokenEncryptionService();

export function ensurePlatform(platform: string): SupportedAdPlatformSlug {
  if (!isSupportedAdPlatform(platform)) {
    throw new BadRequestError(`Unsupported platform. Supported platforms: ${supportedAdPlatforms.join(', ')}`);
  }

  return platform;
}

export function readMetadata(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

export function toNullableJson(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

export function withPendingStateMetadata(value: unknown, pendingState: string): Prisma.InputJsonValue {
  return {
    ...(readMetadata(value) || {}),
    pendingState: storeOAuthState(pendingState),
  } as Prisma.InputJsonValue;
}

export function parseJsonStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === 'string');
}

function buildAdAccountMetadata(account: { currency?: string | null; timezone?: string | null; metadata?: Record<string, unknown> | null }) {
  const metadata = readMetadata(account.metadata) || {};
  const dataQualityFlags = new Set(
    Array.isArray(metadata.dataQualityFlags)
      ? metadata.dataQualityFlags.filter((flag): flag is string => typeof flag === 'string')
      : [],
  );
  const currencySource = account.currency ? 'provider' : 'missing';
  const timezoneSource = account.timezone ? 'provider' : 'missing';

  if (!account.currency) {
    dataQualityFlags.add('missing_currency');
  }

  if (!account.timezone) {
    dataQualityFlags.add('missing_timezone');
  }

  return {
    ...metadata,
    currencySource,
    timezoneSource,
    dataQualityFlags: Array.from(dataQualityFlags).sort(),
  };
}

export type PlatformCredentialSnapshot = Pick<PlatformConnection,
  'id' | 'userId' | 'workspaceId' | 'platform' | 'status' | 'encryptedAccessToken' |
  'encryptedRefreshToken' | 'tokenExpiresAt' | 'credentialRevision'> & { metadata: unknown; externalUserId?: string | null };

export function buildConnectionContext(connection: PlatformCredentialSnapshot): ProviderConnectionContext & { credentialRevision: number } {
  return {
    userId: connection.userId,
    platform: platformDbToSlug[connection.platform],
    connectionId: connection.id,
    credentialRevision: connection.credentialRevision,
    accessToken: tokenEncryptionService.decrypt(connection.encryptedAccessToken),
    refreshToken: tokenEncryptionService.decrypt(connection.encryptedRefreshToken),
    expiresAt: connection.tokenExpiresAt,
    metadata: readMetadata(connection.metadata),
    externalUserId: connection.externalUserId,
  };
}

export async function listProviderAccounts(connection: PlatformCredentialSnapshot) {
  const context = buildConnectionContext(connection);
  const provider = getAdsProvider(context.platform);
  const deadline = AbortSignal.timeout(60_000);
  const parentSignal = getProviderSignal();
  const signal = parentSignal ? AbortSignal.any([parentSignal, deadline]) : deadline;
  const listing = await withProviderSignal(signal, () => awaitProviderRequest(signal, () => provider.listAdAccounts(context)));
  const accounts = new Map(listing.map((rawAccount) => {
    const account = normalizeProviderAdAccount(context.platform, rawAccount);
    if (!account.accountId) throw new Error('Provider returned an invalid account identifier');
    return [account.accountId, account] as const;
  }));
  return accounts;
}

export async function applyAccountListing(
  tx: Prisma.TransactionClient,
  connection: PlatformConnection,
  listing: Awaited<ReturnType<typeof listProviderAccounts>>,
) {
  // The name of an account that the person did not choose is not stored either, so nobody here can see or select it.
  const accounts = connection.importsSelectedOnly
    ? new Map([...listing].filter(([accountId]) => connection.importedAccountIds.includes(accountId)))
    : listing;
  const activeAccountIds = [...accounts.keys()];
  const existingCount = await tx.adAccount.count({ where: { platformConnectionId: connection.id } });
  const reportConfig = await tx.reportConfig.findUnique({
    where: { workspaceId: connection.workspaceId },
    select: { includedAccountIds: true },
  });
  const reportScopeIds = new Set(parseJsonStringArray(reportConfig?.includedAccountIds));
  for (const account of accounts.values()) {
    const existingAccount = await tx.adAccount.findFirst({
      where: {
        platformConnectionId: connection.id,
        externalAccountId: {
          in: buildPlatformAccountIdAliases(connection.platform, account.accountId),
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const accountData = {
      externalAccountId: account.accountId,
      name: account.accountName,
      currency: account.currency || null,
      timezone: account.timezone || null,
      metadata: toNullableJson(buildAdAccountMetadata(account)),
      status: 'ACTIVE' as const,
    };

    if (existingAccount) {
      await tx.adAccount.update({
        where: { id: existingAccount.id },
        data: {
          ...accountData,
          // The account is back after a disconnect or a gap in the listing, and the saved report scope still names it.
          ...(existingAccount.status !== 'ACTIVE' && reportScopeIds.has(existingAccount.id) ? { isSelected: true } : {}),
        },
      });
      continue;
    }

    await tx.adAccount.upsert({
      where: {
        platformConnectionId_externalAccountId: {
          platformConnectionId: connection.id,
          externalAccountId: account.accountId,
        },
      },
      update: accountData,
      create: {
        userId: connection.userId,
        workspaceId: connection.workspaceId,
        platformConnectionId: connection.id,
        ...accountData,
        isSelected: false,
      },
    });
  }

  await tx.adAccount.updateMany({
    where: {
      platformConnectionId: connection.id,
      ...(activeAccountIds.length > 0
        ? { externalAccountId: { notIn: activeAccountIds } }
        : {}),
    },
    data: {
      isSelected: false,
      status: 'DISABLED',
    },
  });

  if (!connection.importsSelectedOnly && existingCount === 0 && activeAccountIds.length) {
    const firstAccount = await tx.adAccount.findFirst({
      where: { platformConnectionId: connection.id, externalAccountId: activeAccountIds[0] },
    });
    if (firstAccount) {
      await tx.adAccount.update({ where: { id: firstAccount.id }, data: { isSelected: true } });
    }
  }
}

export async function syncAccounts(connection: PlatformConnection) {
  const accounts = await listProviderAccounts(connection);
  const scope = { workspaceId: connection.workspaceId, userId: connection.userId };
  await workspaceTransaction(connection.workspaceId, async (tx) => {
    const updated = await tx.platformConnection.updateMany({
      where: {
        id: connection.id,
        credentialRevision: connection.credentialRevision,
        accountSyncRevision: connection.accountSyncRevision,
        status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] },
      },
      data: { lastSyncedAt: new Date(), accountSyncRevision: { increment: 1 } },
    });
    if (!updated.count) throw new BadRequestError('The connection changed while accounts were loading. Try syncing again.');
    await applyAccountListing(tx, connection, accounts);
    await ensureReportScope(scope, tx);
    await invalidateDailyInsightSnapshots(scope, tx);
  });
  return { completeness: 'complete' as const, empty: accounts.size === 0 };
}

export async function invalidateDailyInsightSnapshots(scope: AdPulseTenantScope, client: Prisma.TransactionClient = prisma) {
  await client.dailyInsightSnapshot.deleteMany({ where: tenantWhere(scope) });
}

/**
 * Called after connections or listings change. A saved report scope stays exactly as the user left it, including accounts
 * that are now unavailable, so scheduled reports can stop instead of reporting on other accounts.
 */
export async function ensureReportScope(resolvedScope: AdPulseWorkspaceScope, tx: Prisma.TransactionClient) {
  const current = await tx.reportConfig.findUnique({ where: { workspaceId: resolvedScope.workspaceId }, select: { id: true } });
  if (!current) await saveReportScope(resolvedScope, tx, await loadSelectedAccounts(resolvedScope, tx));
}

/**
 * Called when the user picks the accounts of one platform. Only that platform's part of the scope changes. Accounts of other
 * platforms stay in the scope even while they are unavailable.
 */
export async function applyAccountSelectionToReportScope(
  resolvedScope: AdPulseWorkspaceScope,
  tx: Prisma.TransactionClient,
  platformConnectionId: string,
) {
  const [current, selectedAccounts] = await Promise.all([
    tx.reportConfig.findUnique({ where: { workspaceId: resolvedScope.workspaceId }, select: { includedAccountIds: true } }),
    loadSelectedAccounts(resolvedScope, tx),
  ]);
  const savedIds = parseJsonStringArray(current?.includedAccountIds);
  if (savedIds.length === 0) return saveReportScope(resolvedScope, tx, selectedAccounts);

  const otherAccounts = await tx.adAccount.findMany({
    where: { ...tenantWhere(resolvedScope), id: { in: savedIds }, platformConnectionId: { not: platformConnectionId } },
    include: { platformConnection: { select: { platform: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const pickedAccounts = selectedAccounts.filter((account) => account.platformConnectionId === platformConnectionId);
  const accounts = [...otherAccounts, ...pickedAccounts];
  // An empty scope means "all selected accounts". Saving one here would report on accounts the user had left out.
  if (accounts.length === 0 && selectedAccounts.length > 0) return;
  await saveReportScope(resolvedScope, tx, accounts);
}

function loadSelectedAccounts(resolvedScope: AdPulseWorkspaceScope, tx: Prisma.TransactionClient) {
  return tx.adAccount.findMany({
    where: {
      ...tenantWhere(resolvedScope),
      isSelected: true,
      status: 'ACTIVE',
      platformConnection: {
        platform: { in: supportedAdPlatformDbValues },
        status: { in: ['CONNECTED', 'RECONNECT_REQUIRED'] },
      },
    },
    include: { platformConnection: { select: { platform: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

async function saveReportScope(
  resolvedScope: AdPulseWorkspaceScope,
  tx: Prisma.TransactionClient,
  accounts: Awaited<ReturnType<typeof loadSelectedAccounts>>,
) {
  const userId = getTenantUserId(resolvedScope);
  const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
  const scope = {
    includedPlatforms: filterSupportedPlatformDbValues(Array.from(new Set(accounts.map((account) => account.platformConnection.platform)))),
    includedAccountIds: accounts.map((account) => account.id),
  };
  await tx.reportConfig.upsert({
    where: { workspaceId: resolvedScope.workspaceId },
    update: scope,
    create: {
      ...buildDefaultReportConfigCreateInput({ userId, email: user?.email }),
      ...tenantCreate(resolvedScope),
      ...scope,
    },
  });
}
