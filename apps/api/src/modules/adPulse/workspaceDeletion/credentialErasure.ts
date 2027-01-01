import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import type { ProviderPolicy } from '../lifecycle/retentionPolicies';

type Client = Prisma.TransactionClient | typeof prisma;

/**
 * Every column that can hold a secret. credentialErasure.test.ts reads the Prisma schema and fails when a column with a
 * secret-looking name is missing here, so a new integration cannot be forgotten.
 */
export const credentialColumns: Record<string, readonly string[]> = {
  PlatformConnection: ['encryptedAccessToken', 'encryptedRefreshToken'],
  PaymentIntegration: ['encryptedApiKey', 'encryptedRefreshToken', 'encryptedWebhookSecret'],
  AttributionProviderAccount: ['encryptedApiToken', 'encryptedWebhookSecret'],
  SocialAudienceAuthConnection: ['encryptedAccessToken', 'encryptedRefreshToken'],
  SocialAudienceConnection: ['encryptedAccessToken', 'encryptedRefreshToken'],
  MessagingConnection: ['encryptedAccessToken', 'encryptedRefreshToken', 'webhookVerifyTokenHash', 'appSecretRef'],
  OrganicSocialAuthConnection: ['encryptedAccessToken', 'encryptedRefreshToken'],
  OrganicSocialConnection: ['encryptedAccessToken', 'encryptedRefreshToken'],
  TelegramIntegration: ['encryptedBotToken'],
  TelegramCustomerBotSender: ['encryptedBotToken'],
  AudienceWebhookSecret: ['encryptedSecret', 'secretHash', 'secretPreview'],
  NotificationChannel: ['verificationToken'],
  WorkspaceInvitation: ['tokenHash'],
  ConnectionInvitation: ['tokenHash'],
};

/** Looks like a secret by name, but is not one of a workspace. */
export const otherSecretLikeColumns: Record<string, string> = {
  'User.passwordHash': 'Removed with the account',
  'User.tokenVersion': 'A counter',
  'RefreshTokenSession.tokenHash': 'Removed with the account',
  'ClientReportShare.tokenHash': 'The hash of a link to one report. Removed with the workspace',
  'WorkspaceGrantInvitation.tokenHash': 'The hash of an invitation to an edition. Removed with the account',
  'ClientPortalSession.tokenHash': 'The hash of a sign-in to one client page. Removed with the workspace and the account',
  'ClientPortalSession.tokenVersion': 'A counter',
  'ConnectionInvitationStep.encryptedAuthorization': 'Removed with the invitation, which goes with the workspace',
  'EmailVerification.token': 'Removed with the account',
  'PlatformConnection.tokenExpiresAt': 'A date',
  'PaymentIntegration.tokenExpiresAt': 'A date',
  'SocialAudienceAuthConnection.tokenExpiresAt': 'A date',
  'SocialAudienceConnection.tokenExpiresAt': 'A date',
  'MessagingConnection.tokenExpiresAt': 'A date',
  'OrganicSocialAuthConnection.tokenExpiresAt': 'A date',
  'OrganicSocialConnection.tokenExpiresAt': 'A date',
  'PlatformConnection.credentialRevision': 'A counter',
  'AdPulseDeletionRecord.credentialsErasedAt': 'A date',
  'SmartLinkPageCtaClick.trackingToken': 'A public click ID',
  'SmartLinkTrackingToken.token': 'A public click ID',
  'Conversation.sourceToken': 'A public click ID',
};

const disconnected = {
  encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null,
  status: 'DISCONNECTED' as const, lastSyncedAt: null, reconnectRequiredAt: null, metadata: Prisma.DbNull,
};

const disconnectedPayments = {
  generation: { increment: 1 }, pendingAuthorization: null, pendingShopDomain: null,
  pendingExpiresAt: null, pendingClaimed: false,
  status: 'DISCONNECTED' as const, encryptedApiKey: null, encryptedRefreshToken: null, encryptedWebhookSecret: null,
  tokenExpiresAt: null, webhookEndpointId: null, connectedAt: null, lastSyncedAt: null, reconnectRequiredAt: null,
  metadata: Prisma.DbNull,
};
const disconnectedAttribution = {
  status: 'DISCONNECTED' as const, encryptedApiToken: null, encryptedWebhookSecret: null, reconnectRequiredAt: null, metadata: Prisma.DbNull,
};

/**
 * Removes every credential of a workspace, and the metadata next to it, which can hold a pending sign-in. The rows that
 * history refers to stay until the purge; rows that are nothing but a credential go now.
 */
export async function eraseWorkspaceCredentials(tx: Client, workspaceId: string) {
  const where = { workspaceId };
  const erased = [
    await tx.platformConnection.updateMany({
      where, data: { ...disconnected, externalUserId: null, credentialRevision: { increment: 1 } },
    }),
    await tx.paymentIntegration.updateMany({
      where,
      data: disconnectedPayments,
    }),
    await tx.attributionProviderAccount.updateMany({
      where,
      data: disconnectedAttribution,
    }),
    await tx.socialAudienceConnection.updateMany({ where, data: { ...disconnected, isSelected: false } }),
    await tx.socialAudienceAuthConnection.updateMany({ where, data: { ...disconnected, externalUserId: null } }),
    await tx.organicSocialConnection.updateMany({ where, data: disconnected }),
    await tx.organicSocialAuthConnection.updateMany({ where, data: { ...disconnected, externalUserId: null } }),
    await tx.telegramIntegration.updateMany({
      where, data: { encryptedBotToken: null, metadata: Prisma.DbNull, webhookStatus: 'NOT_CONFIGURED' },
    }),
    await tx.telegramChatConnection.updateMany({ where, data: { isActive: false } }),
    await tx.messagingConnection.deleteMany({ where }),
    await tx.telegramCustomerBotSender.deleteMany({ where }),
    await tx.audienceWebhookSecret.deleteMany({ where }),
    // The JSON of a tracking provider can hold an API token in plain text.
    await tx.trackingProviderConfig.deleteMany({ where }),
    await tx.notificationChannel.deleteMany({ where }),
    await tx.workspaceInvitation.deleteMany({ where }),
    await tx.connectionInvitation.deleteMany({ where }),
  ];
  return erased.reduce((total, { count }) => total + count, 0);
}

/** The same for one provider. Afterwards the provider counts as disconnected. */
export async function eraseProviderCredentials(tx: Client, workspaceId: string, { sources }: ProviderPolicy) {
  if (sources.ads) {
    await tx.platformConnection.updateMany({
      where: { workspaceId, platform: sources.ads }, data: { ...disconnected, externalUserId: null, credentialRevision: { increment: 1 } },
    });
  }
  if (sources.payments) await tx.paymentIntegration.updateMany({ where: { workspaceId, provider: sources.payments }, data: disconnectedPayments });
  if (sources.attribution) {
    await tx.attributionProviderAccount.updateMany({ where: { workspaceId, provider: sources.attribution }, data: disconnectedAttribution });
  }
  if (sources.audience) {
    await tx.socialAudienceConnection.updateMany({
      where: { workspaceId, provider: { in: sources.audience } }, data: { ...disconnected, isSelected: false },
    });
  }
  if (sources.audienceAuth) {
    await tx.socialAudienceAuthConnection.updateMany({
      where: { workspaceId, provider: { in: sources.audienceAuth } }, data: { ...disconnected, externalUserId: null },
    });
  }
  if (sources.organic) {
    const where = { workspaceId, provider: { in: sources.organic } };
    await tx.organicSocialConnection.updateMany({ where, data: disconnected });
    await tx.organicSocialAuthConnection.updateMany({ where, data: { ...disconnected, externalUserId: null } });
  }
  if (sources.messaging) await tx.messagingConnection.deleteMany({ where: { workspaceId, provider: { in: sources.messaging } } });
  if (sources.telegram) {
    await tx.telegramIntegration.updateMany({
      where: { workspaceId }, data: { encryptedBotToken: null, metadata: Prisma.DbNull, webhookStatus: 'NOT_CONFIGURED' },
    });
    await tx.telegramChatConnection.updateMany({ where: { workspaceId }, data: { isActive: false } });
  }
}

export type CredentialLeftover = { table: string; rows: number; reason: 'deleted_account' | 'disconnected' };

const statusTables = [
  'PlatformConnection', 'PaymentIntegration', 'AttributionProviderAccount', 'SocialAudienceAuthConnection',
  'SocialAudienceConnection', 'OrganicSocialAuthConnection', 'OrganicSocialConnection',
];

/** `disconnected` rows of earlier releases, for example a Slack removal that left the refresh token behind. */
function leftoverCondition(table: string, reason: CredentialLeftover['reason']) {
  const holdsSecret = Prisma.join(
    credentialColumns[table]!.map((column) => Prisma.sql`t.${Prisma.raw(`"${column}"`)} IS NOT NULL`), ' OR ',
  );
  return reason === 'disconnected'
    ? Prisma.sql`t."status"::text = 'DISCONNECTED' AND (${holdsSecret})`
    : Prisma.sql`(${holdsSecret}) AND EXISTS (
        SELECT 1 FROM "Workspace" w JOIN "User" u ON u."id" = w."ownerUserId"
        WHERE w."id" = t."workspaceId" AND u."isDeleted")`;
}

/** Counts credentials that nobody needs any more. Reads only. */
export async function listCredentialLeftovers(client: Client = prisma): Promise<CredentialLeftover[]> {
  const found: CredentialLeftover[] = [];
  for (const reason of ['deleted_account', 'disconnected'] as const) {
    for (const table of reason === 'disconnected' ? statusTables : Object.keys(credentialColumns)) {
      const [row] = await client.$queryRaw<Array<{ rows: number }>>`
        SELECT COUNT(*)::int AS "rows" FROM ${Prisma.raw(`"${table}"`)} t WHERE ${leftoverCondition(table, reason)}`;
      if (row?.rows) found.push({ table, rows: row.rows, reason });
    }
  }
  return found;
}

/** Clears the secrets of rows that are already disconnected. Nothing else in the row changes. */
export async function eraseDisconnectedCredentials(client: Client = prisma) {
  let rows = 0;
  for (const table of statusTables) {
    const columns = Prisma.raw(credentialColumns[table]!.map((column) => `"${column}" = NULL`).join(', '));
    rows += await client.$executeRaw`
      UPDATE ${Prisma.raw(`"${table}"`)} t SET ${columns} WHERE ${leftoverCondition(table, 'disconnected')}`;
  }
  return rows;
}
