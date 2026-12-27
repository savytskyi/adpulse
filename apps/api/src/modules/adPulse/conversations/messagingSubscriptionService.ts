import { nextProviderUrl, requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
import { disconnectProviderAccess } from '../lifecycle/providerDisconnect';
import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, ConflictError } from '../../../middleware/errorHandler';
import { resolveMetaGraphVersion } from '../providers/metaGraphVersion';
import { readAxiosErrorMessage, withRetry } from '../socialAudience/shared';
import { socialAudienceProviderSlugToDb } from '../socialAudienceTypes';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { hashWebhookToken } from './metaWebhookSecurity';

export type MetaMessagingProvider = 'instagram_messaging' | 'facebook_messenger';
export type MetaAudienceMessagingProvider = 'instagram' | 'facebook_page';

export type SelectedMetaAudienceSource = {
  id: string;
  externalAccountId: string;
  externalAccountName: string;
  encryptedAccessToken: string | null;
  tokenExpiresAt?: Date | null;
  metadata?: unknown;
};

type MessagingConnectionInput = {
  userId: string;
  workspaceId: string;
  provider: string;
  providerAccountId: string;
  displayName: string;
  encryptedAccessToken?: string | null;
  tokenExpiresAt?: Date | null;
  webhookVerifyToken?: string | null;
  permissions: string[];
  metadata: Record<string, unknown>;
  status: 'connected' | 'error';
  lastError: string | null;
};

type SubscriptionAttempt = {
  metadata: Record<string, unknown>;
  status: 'connected' | 'error';
  lastError: string | null;
};
type ExistingMessagingConnection = Awaited<ReturnType<typeof prisma.messagingConnection.findFirst>>;
type MessagingDisconnectProvider = 'whatsapp_business_messaging' | 'instagram_messaging' | 'facebook_messenger';
type MessagingStorageProvider = 'whatsapp_business' | 'instagram_messaging' | 'facebook_messenger';
type MessagingConnectionForDisconnect = {
  encryptedAccessToken: string | null;
  id: string;
  metadata: Prisma.JsonValue | null;
  provider: string;
  providerAccountId: string | null;
};
type WebhookUnsubscribeTarget = {
  accessToken: string;
  provider: MessagingStorageProvider;
  providerAccountId?: string;
  targetId?: string;
  wabaId?: string;
};

const META_MESSAGING_AUTH_PROVIDER = 'meta_messaging';
const WHATSAPP_MESSAGING_AUTH_PROVIDER = 'whatsapp_messaging';

const FACEBOOK_MESSENGER_FIELDS = [
  'messages',
  'messaging_postbacks',
  'message_deliveries',
  'message_reads',
  'messaging_referrals',
] as const;

const INSTAGRAM_MESSAGING_FIELDS = [
  'messages',
  'messaging_postbacks',
] as const;

const WHATSAPP_MESSAGING_PERMISSIONS = [
  'business_management',
  'whatsapp_business_management',
  'whatsapp_business_messaging',
] as const;

type WhatsAppPhoneNumber = {
  id: string;
  displayName: string | null;
  metadata: Record<string, unknown>;
};

function normalizeOptionalText(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function toJson(value: unknown) {
  return value === null || value === undefined ? Prisma.JsonNull : value as Prisma.InputJsonValue;
}

function defaultMetaPermissions(provider: MetaMessagingProvider) {
  return provider === 'instagram_messaging'
    ? ['instagram_manage_messages', 'pages_manage_metadata', 'pages_read_engagement']
    : ['pages_messaging', 'pages_manage_metadata', 'pages_read_engagement'];
}

function requiredMetaMessagingPermission(provider: MetaMessagingProvider) {
  return provider === 'instagram_messaging' ? 'instagram_manage_messages' : 'pages_messaging';
}

function isGranularPermissionError(value: unknown) {
  return typeof value === 'string' && value.toLowerCase().includes('granular permission');
}

function messagingProviderFromAudienceProvider(provider: MetaAudienceMessagingProvider): MetaMessagingProvider {
  return provider === 'instagram' ? 'instagram_messaging' : 'facebook_messenger';
}

function audienceProviderFromMessagingProvider(provider: MessagingStorageProvider): MetaAudienceMessagingProvider | null {
  if (provider === 'instagram_messaging') {
    return 'instagram';
  }

  if (provider === 'facebook_messenger') {
    return 'facebook_page';
  }

  return null;
}

function authProviderFromMessagingProvider(provider: MessagingStorageProvider) {
  return provider === 'whatsapp_business' ? WHATSAPP_MESSAGING_AUTH_PROVIDER : META_MESSAGING_AUTH_PROVIDER;
}

function authFamilyStorageProviders(provider: MessagingStorageProvider): MessagingStorageProvider[] {
  return provider === 'whatsapp_business'
    ? ['whatsapp_business']
    : ['instagram_messaging', 'facebook_messenger'];
}

function metaSubscriptionFields(provider: MetaMessagingProvider) {
  return provider === 'instagram_messaging' ? INSTAGRAM_MESSAGING_FIELDS : FACEBOOK_MESSENGER_FIELDS;
}

function metaSubscriptionTargetType(provider: MetaMessagingProvider, linkedPageId?: string | null) {
  return provider === 'instagram_messaging' && !linkedPageId ? 'instagram_account' : 'facebook_page';
}

function metaSubscriptionTargetId(provider: MetaMessagingProvider, providerAccountId: string, linkedPageId?: string | null) {
  return provider === 'instagram_messaging' && linkedPageId ? linkedPageId : providerAccountId;
}

function metaSubscriptionErrorMessage(provider: MetaMessagingProvider, message: string) {
  if (provider === 'instagram_messaging' && isGranularPermissionError(message)) {
    return 'Meta rejected the Instagram DM webhook subscription with a granular permission error even though the token may include the required grants. Check the Meta app Instagram Messaging/Webhooks product configuration and selected webhook fields, then reconnect.';
  }

  return 'Meta webhook subscription failed. Check permissions and reconnect the account.';
}

function messagingLabel(provider: MetaMessagingProvider) {
  return provider === 'instagram_messaging' ? 'Instagram Messaging' : 'Facebook Messenger';
}

function normalizeDisconnectProvider(provider: string): { requestProvider: MessagingDisconnectProvider; storageProvider: MessagingStorageProvider } {
  if (provider === 'whatsapp_business_messaging' || provider === 'whatsapp_business') {
    return { requestProvider: 'whatsapp_business_messaging', storageProvider: 'whatsapp_business' };
  }

  if (provider === 'instagram_messaging' || provider === 'facebook_messenger') {
    return { requestProvider: provider, storageProvider: provider };
  }

  throw new BadRequestError('Unsupported messaging provider');
}

function graphApiVersion() {
  return resolveMetaGraphVersion(
    process.env.AD_PULSE_META_MESSAGING_API_VERSION,
    process.env.AD_PULSE_META_AUDIENCE_API_VERSION,
    process.env.AD_PULSE_META_API_VERSION,
  );
}

function metaAppAccessToken() {
  const appId = (
    process.env.AD_PULSE_META_MESSAGING_APP_ID
    || process.env.AD_PULSE_META_APP_ID
    || process.env.FACEBOOK_APP_ID
    || ''
  ).trim();
  const appSecret = (
    process.env.AD_PULSE_META_MESSAGING_APP_SECRET
    || process.env.AD_PULSE_META_APP_SECRET
    || process.env.FACEBOOK_APP_SECRET
    || ''
  ).trim();

  return appId && appSecret ? `${appId}|${appSecret}` : null;
}

function readMetaGraphErrorContext(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return {
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const payload = error.response?.data;
  const nestedError = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>).error
    : null;
  const metaError = nestedError && typeof nestedError === 'object' && !Array.isArray(nestedError)
    ? nestedError as Record<string, unknown>
    : null;

  return {
    status: error.response?.status,
    message: readAxiosErrorMessage(error),
    type: normalizeOptionalText(metaError?.type, 120),
    code: typeof metaError?.code === 'number' || typeof metaError?.code === 'string' ? metaError.code : undefined,
    errorSubcode: typeof metaError?.error_subcode === 'number' || typeof metaError?.error_subcode === 'string' ? metaError.error_subcode : undefined,
    fbtraceId: normalizeOptionalText(metaError?.fbtrace_id, 120),
  };
}

function summarizeAppSubscriptions(payload: unknown) {
  const rows = Array.isArray(asRecord(payload)?.data) ? asRecord(payload)?.data as unknown[] : [];
  return rows.map((row) => {
    const record = asRecord(row);
    const fields = Array.isArray(record?.fields)
      ? record.fields
          .map((field) => normalizeOptionalText(asRecord(field)?.name ?? field, 120))
          .filter((field): field is string => Boolean(field))
      : [];

    return {
      object: normalizeOptionalText(record?.object, 120),
      fieldCount: fields.length,
      fields,
    };
  });
}

function summarizeSubscribedApps(payload: unknown) {
  const rows = Array.isArray(asRecord(payload)?.data) ? asRecord(payload)?.data as unknown[] : [];
  return {
    count: rows.length,
    apps: rows.map((row) => {
      const record = asRecord(row);
      return {
        id: normalizeOptionalText(record?.id, 255),
        name: normalizeOptionalText(record?.name, 255),
      };
    }),
  };
}

function formBody(values: Record<string, string>) {
  return new URLSearchParams(values);
}

function dedupeWhatsAppPhoneNumbers(phoneNumbers: WhatsAppPhoneNumber[]) {
  const byId = new Map<string, WhatsAppPhoneNumber>();
  phoneNumbers.forEach((phoneNumber) => {
    if (!byId.has(phoneNumber.id)) {
      byId.set(phoneNumber.id, phoneNumber);
    }
  });

  return Array.from(byId.values());
}

export class MessagingSubscriptionService {
  private get graphVersion() {
    return graphApiVersion();
  }

  private async postGraphForm(path: string, values: Record<string, string>) {
    return withRetry(() => axios.post(
      `https://graph.facebook.com/${this.graphVersion}/${path}`,
      formBody(values),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    ));
  }

  private async deleteGraphEdge(path: string, params: Record<string, string>) {
    return withRetry(() => axios.delete(
      `https://graph.facebook.com/${this.graphVersion}/${path}`,
      { params },
    ));
  }

  private readAccessToken(input: { accessToken?: string | null; encryptedAccessToken?: string | null }) {
    if (input.accessToken?.trim()) {
      return input.accessToken.trim();
    }

    return tokenEncryptionService.decrypt(input.encryptedAccessToken);
  }

  private encryptAccessToken(input: { accessToken?: string | null; encryptedAccessToken?: string | null }, fallback?: string | null) {
    if (input.encryptedAccessToken !== undefined) {
      return input.encryptedAccessToken;
    }

    if (input.accessToken?.trim()) {
      return tokenEncryptionService.encrypt(input.accessToken.trim());
    }

    return fallback || null;
  }

  private async findExistingConnection(userId: string, workspaceId: string, provider: string, providerAccountId: string) {
    const conflictingConnections = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "MessagingConnection"
      WHERE "provider" = ${provider}
        AND "providerAccountId" = ${providerAccountId}
        AND "workspaceId" <> ${workspaceId}
      LIMIT 1
    `;
    const conflictingConnection = conflictingConnections[0] || null;
    if (conflictingConnection) {
      throw new ConflictError('This messaging account is already connected to another workspace');
    }

    return prisma.messagingConnection.findFirst({
      where: { userId, workspaceId, provider, providerAccountId },
    });
  }

  private async markAudienceMessagingSetupError(input: {
    error: string | null;
    provider: MetaAudienceMessagingProvider;
    providerAccountId: string;
    userId: string;
    workspaceId: string;
  }) {
    const row = await prisma.socialAudienceConnection.findFirst({
      where: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        provider: socialAudienceProviderSlugToDb[input.provider],
        externalAccountId: input.providerAccountId,
      },
      select: { id: true, metadata: true },
    });
    if (!row) {
      return;
    }

    const metadata = { ...(asRecord(row.metadata) || {}) };
    if (input.error) {
      metadata.messagingSetupError = input.error;
      metadata.messagingSetupProvider = messagingProviderFromAudienceProvider(input.provider);
      metadata.messagingSetupStatus = 'error';
      metadata.messagingSetupFailedAt = new Date().toISOString();
    } else {
      delete metadata.messagingSetupError;
      delete metadata.messagingSetupProvider;
      delete metadata.messagingSetupStatus;
      delete metadata.messagingSetupFailedAt;
    }

    await prisma.socialAudienceConnection.update({
      where: { id: row.id },
      data: { metadata: toJson(metadata) },
    });
  }

  private async clearAudienceMessagingSetupErrors(userId: string, workspaceId: string, provider: MessagingStorageProvider) {
    const audienceProvider = audienceProviderFromMessagingProvider(provider);
    if (!audienceProvider) {
      return;
    }

    const rows = await prisma.socialAudienceConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: socialAudienceProviderSlugToDb[audienceProvider],
      },
      select: { id: true, metadata: true },
    });

    await Promise.all(rows.map(async (row) => {
      const metadata = { ...(asRecord(row.metadata) || {}) };
      if (!metadata.messagingSetupError && !metadata.messagingSetupStatus && !metadata.messagingSetupProvider && !metadata.messagingSetupFailedAt) {
        return;
      }

      if (metadata.messagingSetupProvider && metadata.messagingSetupProvider !== provider) {
        return;
      }

      delete metadata.messagingSetupError;
      delete metadata.messagingSetupProvider;
      delete metadata.messagingSetupStatus;
      delete metadata.messagingSetupFailedAt;

      await prisma.socialAudienceConnection.update({
        where: { id: row.id },
        data: { metadata: toJson(metadata) },
      });
    }));
  }

  private async clearAuthConnectionIfUnused(
    userId: string, workspaceId: string, provider: MessagingStorageProvider, client: Prisma.TransactionClient = prisma,
  ) {
    const remainingConnectionCount = await client.messagingConnection.count({
      where: {
        userId,
        workspaceId,
        provider: { in: authFamilyStorageProviders(provider) },
        status: { not: 'disconnected' },
      },
    });
    if (remainingConnectionCount > 0) {
      return;
    }

    await client.socialAudienceAuthConnection.updateMany({
      where: {
        userId,
        workspaceId,
        provider: authProviderFromMessagingProvider(provider),
      },
      data: {
        externalUserId: null,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        status: 'DISCONNECTED',
        lastSyncedAt: null,
        reconnectRequiredAt: null,
        metadata: Prisma.JsonNull,
      },
    });
  }

  private async upsertMessagingConnection(input: MessagingConnectionInput, existingConnection?: ExistingMessagingConnection | null) {
    const existing = existingConnection === undefined
      ? await this.findExistingConnection(input.userId, input.workspaceId, input.provider, input.providerAccountId)
      : existingConnection;
    const data = {
      provider: input.provider,
      providerAccountId: input.providerAccountId,
      displayName: input.displayName,
      encryptedAccessToken: input.encryptedAccessToken !== undefined ? input.encryptedAccessToken : existing?.encryptedAccessToken || null,
      tokenExpiresAt: input.tokenExpiresAt !== undefined ? input.tokenExpiresAt : existing?.tokenExpiresAt || null,
      webhookVerifyTokenHash: input.webhookVerifyToken ? hashWebhookToken(input.webhookVerifyToken) : existing?.webhookVerifyTokenHash || null,
      status: input.status,
      permissions: toJson(input.permissions),
      metadata: toJson({
        ...(asRecord(existing?.metadata) || {}),
        ...input.metadata,
        providerAccountId: input.providerAccountId,
      }),
      lastError: input.lastError,
    };

    return existing
      ? prisma.messagingConnection.update({ where: { id: existing.id }, data })
      : prisma.messagingConnection.create({ data: { ...data, userId: input.userId, workspaceId: input.workspaceId } });
  }

  private async subscribeMetaMessagingAccount(subscriptionTargetId: string, accessToken: string, subscribedFields: readonly string[]) {
    await this.postGraphForm(`${subscriptionTargetId}/subscribed_apps`, {
      access_token: accessToken,
      subscribed_fields: subscribedFields.join(','),
    });
  }

  private readGranularScopeDiagnostic(payload: unknown, provider: MetaMessagingProvider, providerAccountId: string, linkedPageId: string | null) {
    const tokenData = asRecord(asRecord(payload)?.data);
    const granularScopes = Array.isArray(tokenData?.granular_scopes)
      ? tokenData.granular_scopes
      : [];
    const requiredPermission = requiredMetaMessagingPermission(provider);
    const scopeRecords = granularScopes
      .map(asRecord)
      .filter((scope): scope is Record<string, unknown> => Boolean(scope));
    const requiredScope = scopeRecords.find((scope) => normalizeOptionalText(scope.scope, 255) === requiredPermission) || null;
    const requiredTargetIds = Array.isArray(requiredScope?.target_ids)
      ? requiredScope.target_ids
          .map((targetId) => normalizeOptionalText(targetId, 255))
          .filter((targetId): targetId is string => Boolean(targetId))
      : [];
    const scopeTargetDiagnostics = [
      'instagram_manage_messages',
      'instagram_basic',
      'pages_manage_metadata',
      'pages_read_engagement',
      'pages_messaging',
    ].map((scopeName) => {
      const scope = scopeRecords.find((scopeRecord) => normalizeOptionalText(scopeRecord.scope, 255) === scopeName) || null;
      const targetIds = Array.isArray(scope?.target_ids)
        ? scope.target_ids
            .map((targetId) => normalizeOptionalText(targetId, 255))
            .filter((targetId): targetId is string => Boolean(targetId))
        : [];

      return {
        scope: scopeName,
        present: Boolean(scope),
        hasTargets: Array.isArray(scope?.target_ids),
        targetCount: targetIds.length,
        includesAccount: targetIds.includes(providerAccountId),
        includesLinkedPage: linkedPageId ? targetIds.includes(linkedPageId) : null,
        targetIdsSample: targetIds.slice(0, 10),
      };
    });

    return {
      tokenIsValid: tokenData?.is_valid === true,
      tokenAppId: normalizeOptionalText(tokenData?.app_id, 255),
      requiredPermission,
      requiredPermissionPresent: Boolean(requiredScope),
      requiredPermissionHasTargets: Array.isArray(requiredScope?.target_ids),
      requiredPermissionTargetCount: requiredTargetIds.length,
      requiredPermissionIncludesAccount: requiredTargetIds.includes(providerAccountId),
      requiredPermissionIncludesLinkedPage: linkedPageId ? requiredTargetIds.includes(linkedPageId) : null,
      requiredPermissionTargetIdsSample: requiredTargetIds.slice(0, 10),
      scopeTargetDiagnostics,
      returnedGranularScopes: scopeRecords
        .map((scope) => normalizeOptionalText(scope.scope, 255))
        .filter((scope): scope is string => Boolean(scope)),
    };
  }

  private async logMetaTokenGranularScopeDiagnostic(input: {
    accessToken: string;
    linkedPageId?: string | null;
    provider: MetaMessagingProvider;
    providerAccountId: string;
    userId: string;
  }) {
    const appAccessToken = metaAppAccessToken();
    if (!appAccessToken) {
      logger.warn('meta_messaging_granular_scope_diagnostic_skipped', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        reason: 'app_credentials_missing',
      });
      return;
    }

    try {
      const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/debug_token`, {
        params: {
          input_token: input.accessToken,
          access_token: appAccessToken,
        },
      }));
      logger.warn('meta_messaging_granular_scope_diagnostic', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        linkedPageId: input.linkedPageId || null,
        ...this.readGranularScopeDiagnostic(response.data, input.provider, input.providerAccountId, input.linkedPageId || null),
      });
    } catch (error) {
      logger.warn('meta_messaging_granular_scope_diagnostic_failed', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        error,
      });
    }
  }

  private async logMetaSubscriptionFailureDiagnostic(input: {
    accessToken: string;
    errorContext: Record<string, unknown>;
    linkedPageId?: string | null;
    provider: MetaMessagingProvider;
    providerAccountId: string;
    subscriptionCredentialSource?: 'subscription_token' | 'account_token';
    subscriptionTargetId: string;
    subscriptionTargetType: string;
    userId: string;
  }) {
    if (input.provider !== 'instagram_messaging') {
      return;
    }

    const diagnostic: Record<string, unknown> = {
      userId: input.userId,
      provider: input.provider,
      providerAccountId: input.providerAccountId,
      linkedPageId: input.linkedPageId || null,
      subscriptionTargetId: input.subscriptionTargetId,
      subscriptionTargetType: input.subscriptionTargetType,
      subscriptionCredentialSource: input.subscriptionCredentialSource,
      graphError: input.errorContext,
    };
    const appAccessToken = metaAppAccessToken();
    const appId = normalizeOptionalText(appAccessToken?.split('|', 1)[0], 255);

    if (appAccessToken && appId) {
      try {
        const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/${appId}/subscriptions`, {
          params: { access_token: appAccessToken },
        }));
        diagnostic.appSubscriptions = summarizeAppSubscriptions(response.data);
      } catch (error) {
        diagnostic.appSubscriptionsError = readMetaGraphErrorContext(error);
      }
    } else {
      diagnostic.appSubscriptionsError = { message: 'app_credentials_missing' };
    }

    try {
      const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/${input.providerAccountId}`, {
        params: {
          access_token: input.accessToken,
          fields: 'id,username,name',
        },
      }));
      diagnostic.instagramAccount = {
        id: normalizeOptionalText(response.data?.id, 255),
        username: normalizeOptionalText(response.data?.username, 255),
        name: normalizeOptionalText(response.data?.name, 255),
      };
    } catch (error) {
      diagnostic.instagramAccountError = readMetaGraphErrorContext(error);
    }

    if (input.linkedPageId) {
      try {
        const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/${input.linkedPageId}`, {
          params: {
            access_token: input.accessToken,
            fields: 'id,name,instagram_business_account{id,username,name},connected_instagram_account{id,username,name}',
          },
        }));
        const instagramBusinessAccount = asRecord(response.data?.instagram_business_account);
        const connectedInstagramAccount = asRecord(response.data?.connected_instagram_account);
        const instagramBusinessAccountId = normalizeOptionalText(instagramBusinessAccount?.id, 255);
        const connectedInstagramAccountId = normalizeOptionalText(connectedInstagramAccount?.id, 255);
        diagnostic.linkedPage = {
          id: normalizeOptionalText(response.data?.id, 255),
          name: normalizeOptionalText(response.data?.name, 255),
          instagramBusinessAccountId,
          connectedInstagramAccountId,
          matchesProviderAccount: [instagramBusinessAccountId, connectedInstagramAccountId].includes(input.providerAccountId),
        };
      } catch (error) {
        diagnostic.linkedPageError = readMetaGraphErrorContext(error);
      }

      try {
        const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/${input.linkedPageId}/subscribed_apps`, {
          params: { access_token: input.accessToken },
        }));
        diagnostic.linkedPageSubscribedApps = summarizeSubscribedApps(response.data);
      } catch (error) {
        diagnostic.linkedPageSubscribedAppsError = readMetaGraphErrorContext(error);
      }
    }

    try {
      const response = await withRetry(() => axios.get(`https://graph.facebook.com/${this.graphVersion}/${input.subscriptionTargetId}/subscribed_apps`, {
        params: { access_token: input.accessToken },
      }));
      diagnostic.instagramSubscribedApps = summarizeSubscribedApps(response.data);
    } catch (error) {
      diagnostic.instagramSubscribedAppsError = readMetaGraphErrorContext(error);
    }

    logger.warn('meta_messaging_webhook_subscription_failure_diagnostic', diagnostic);
  }

  private async subscribeWhatsAppBusinessAccount(wabaId: string, accessToken: string) {
    await this.postGraphForm(`${wabaId}/subscribed_apps`, { access_token: accessToken });
  }

  private async unsubscribeWebhookTarget(target: WebhookUnsubscribeTarget, userId: string) {
    const targetId = target.provider === 'whatsapp_business' ? target.wabaId : target.targetId || target.providerAccountId;
    if (!targetId) {
      return;
    }

    try {
      await this.deleteGraphEdge(`${targetId}/subscribed_apps`, { access_token: target.accessToken });
    } catch (error) {
      logger.warn('messaging_webhook_unsubscribe_failed', {
        userId,
        provider: target.provider,
        providerAccountId: target.providerAccountId,
        wabaId: target.wabaId,
        error,
      });
    }
  }

  private buildWebhookUnsubscribeTargets(connections: MessagingConnectionForDisconnect[], storageProvider: MessagingStorageProvider, userId: string) {
    const targets = new Map<string, WebhookUnsubscribeTarget>();

    connections.forEach((connection) => {
      let accessToken: string | null = null;
      try {
        accessToken = this.readAccessToken({ encryptedAccessToken: connection.encryptedAccessToken });
      } catch (error) {
        logger.warn('messaging_webhook_unsubscribe_token_read_failed', {
          userId,
          provider: storageProvider,
          providerAccountId: connection.providerAccountId,
          error,
        });
        return;
      }

      if (!accessToken) {
        logger.warn('messaging_webhook_unsubscribe_skipped', {
          userId,
          provider: storageProvider,
          providerAccountId: connection.providerAccountId,
          reason: 'access_token_missing',
        });
        return;
      }

      if (storageProvider === 'whatsapp_business') {
        const wabaId = normalizeOptionalText(asRecord(connection.metadata)?.wabaId, 255);
        if (!wabaId) {
          logger.warn('messaging_webhook_unsubscribe_skipped', {
            userId,
            provider: storageProvider,
            providerAccountId: connection.providerAccountId,
            reason: 'waba_id_missing',
          });
          return;
        }

        if (!targets.has(`whatsapp_business:${wabaId}`)) {
          targets.set(`whatsapp_business:${wabaId}`, { accessToken, provider: storageProvider, wabaId });
        }
        return;
      }

      const providerAccountId = normalizeOptionalText(connection.providerAccountId, 255);
      const metadata = asRecord(connection.metadata);
      const targetId = connection.provider === 'instagram_messaging'
        ? normalizeOptionalText(metadata?.webhookSubscriptionTargetId, 255) || normalizeOptionalText(metadata?.linkedPageId, 255)
        : providerAccountId;
      if (!providerAccountId || !targetId) {
        logger.warn('messaging_webhook_unsubscribe_skipped', {
          userId,
          provider: storageProvider,
          providerAccountId,
          reason: providerAccountId ? 'subscription_target_id_missing' : 'provider_account_id_missing',
        });
        return;
      }

      targets.set(`${storageProvider}:${targetId}`, {
        accessToken,
        provider: storageProvider,
        providerAccountId,
        targetId,
      });
    });

    return Array.from(targets.values());
  }

  private async attemptMetaSubscription(input: {
    accessToken: string | null;
    provider: MetaMessagingProvider;
    providerAccountId: string;
    requireToken: boolean;
    linkedPageId?: string | null;
    subscriptionCredentialSource?: 'subscription_token' | 'account_token';
    subscriptionTargetId: string | null;
    subscriptionTargetType: string;
    userId: string;
  }): Promise<SubscriptionAttempt> {
    if (!input.subscriptionTargetId) {
      const message = 'Meta messaging webhook subscription target is missing';
      logger.warn('meta_messaging_webhook_subscription_skipped', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        reason: 'subscription_target_id_missing',
        credentialRequired: input.requireToken,
      });
      return {
        status: 'error',
        lastError: message,
        metadata: { webhookSubscribed: false, webhookSubscriptionError: message },
      };
    }

    if (!input.accessToken) {
      const message = 'Meta messaging access token is missing';
      const logContext = {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        subscriptionTargetId: input.subscriptionTargetId,
        subscriptionTargetType: input.subscriptionTargetType,
        subscriptionCredentialSource: input.subscriptionCredentialSource,
        reason: 'access_token_missing',
        credentialRequired: input.requireToken,
      };
      if (input.requireToken) {
        logger.warn('meta_messaging_webhook_subscription_skipped', logContext);
      } else {
        logger.info('meta_messaging_webhook_subscription_skipped', logContext);
      }
      return input.requireToken
        ? {
            status: 'error',
            lastError: message,
            metadata: { webhookSubscribed: false, webhookSubscriptionError: message },
          }
        : {
            status: 'connected',
            lastError: null,
            metadata: { webhookSubscribed: false, webhookSubscriptionSkipped: 'access_token_missing' },
          };
    }

    const subscribedFields = Array.from(metaSubscriptionFields(input.provider));
    try {
      logger.info('meta_messaging_webhook_subscription_started', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        subscriptionTargetId: input.subscriptionTargetId,
        subscriptionTargetType: input.subscriptionTargetType,
        subscriptionCredentialSource: input.subscriptionCredentialSource,
        subscribedFields,
      });
      await this.subscribeMetaMessagingAccount(input.subscriptionTargetId, input.accessToken, subscribedFields);
      logger.info('meta_messaging_webhook_subscription_succeeded', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        subscriptionTargetId: input.subscriptionTargetId,
        subscriptionTargetType: input.subscriptionTargetType,
        subscriptionCredentialSource: input.subscriptionCredentialSource,
        subscribedFields,
      });
      return {
        status: 'connected',
        lastError: null,
        metadata: {
          webhookSubscribed: true,
          webhookSubscribedAt: new Date().toISOString(),
          webhookSubscribedFields: subscribedFields,
          webhookSubscriptionTargetId: input.subscriptionTargetId,
        },
      };
    } catch (error) {
      let rawMessage = readAxiosErrorMessage(error);
      let graphErrorContext = readMetaGraphErrorContext(error);
      if (input.provider === 'instagram_messaging' && isGranularPermissionError(rawMessage) && subscribedFields.length > 1) {
        const fallbackFields = ['messages'];
        logger.warn('meta_messaging_webhook_subscription_retrying_minimal_fields', {
          userId: input.userId,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          subscriptionTargetId: input.subscriptionTargetId,
          subscriptionTargetType: input.subscriptionTargetType,
          subscriptionCredentialSource: input.subscriptionCredentialSource,
          error: rawMessage,
          subscribedFields,
          retrySubscribedFields: fallbackFields,
        });
        try {
          await this.subscribeMetaMessagingAccount(input.subscriptionTargetId, input.accessToken, fallbackFields);
          logger.info('meta_messaging_webhook_subscription_succeeded', {
            userId: input.userId,
            provider: input.provider,
            providerAccountId: input.providerAccountId,
            subscriptionTargetId: input.subscriptionTargetId,
            subscriptionTargetType: input.subscriptionTargetType,
            subscriptionCredentialSource: input.subscriptionCredentialSource,
            subscribedFields: fallbackFields,
            fallbackFromFields: subscribedFields,
          });
          return {
            status: 'connected',
            lastError: null,
            metadata: {
              webhookSubscribed: true,
              webhookSubscribedAt: new Date().toISOString(),
              webhookSubscribedFields: fallbackFields,
              webhookSubscriptionFallbackFromFields: subscribedFields,
              webhookSubscriptionFallbackReason: 'granular_permission_error',
              webhookSubscriptionTargetId: input.subscriptionTargetId,
            },
          };
        } catch (fallbackError) {
          rawMessage = readAxiosErrorMessage(fallbackError);
          graphErrorContext = readMetaGraphErrorContext(fallbackError);
        }
      }
      const message = metaSubscriptionErrorMessage(input.provider, rawMessage);
      if (isGranularPermissionError(rawMessage)) {
        await this.logMetaTokenGranularScopeDiagnostic({
          accessToken: input.accessToken,
          linkedPageId: input.linkedPageId,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          userId: input.userId,
        });
      }
      if (input.provider === 'instagram_messaging' && input.accessToken && input.subscriptionTargetId) {
        await this.logMetaSubscriptionFailureDiagnostic({
          accessToken: input.accessToken,
          errorContext: graphErrorContext,
          linkedPageId: input.linkedPageId,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          subscriptionCredentialSource: input.subscriptionCredentialSource,
          subscriptionTargetId: input.subscriptionTargetId,
          subscriptionTargetType: input.subscriptionTargetType,
          userId: input.userId,
        });
      }
      logger.warn('meta_messaging_webhook_subscription_failed', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        subscriptionTargetId: input.subscriptionTargetId,
        subscriptionTargetType: input.subscriptionTargetType,
        subscriptionCredentialSource: input.subscriptionCredentialSource,
        errorContext: graphErrorContext,
        error: rawMessage,
        userFacingError: message !== rawMessage ? message : undefined,
      });
      return {
        status: 'error',
        lastError: message,
        metadata: {
          webhookSubscribed: false,
          webhookSubscriptionError: message,
          webhookSubscriptionTargetId: input.subscriptionTargetId,
        },
      };
    }
  }

  private async attemptWhatsAppSubscription(input: {
    accessToken: string | null;
    wabaId: string | null;
    requireToken: boolean;
    userId: string;
  }): Promise<SubscriptionAttempt> {
    if (!input.wabaId) {
      return {
        status: 'connected',
        lastError: null,
        metadata: { webhookSubscribed: false, webhookSubscriptionSkipped: 'waba_id_missing' },
      };
    }

    if (!input.accessToken) {
      const message = 'WhatsApp Business access token is missing';
      return input.requireToken
        ? {
            status: 'error',
            lastError: message,
            metadata: { webhookSubscribed: false, webhookSubscriptionError: message },
          }
        : {
            status: 'connected',
            lastError: null,
            metadata: { webhookSubscribed: false, webhookSubscriptionSkipped: 'access_token_missing' },
          };
    }

    try {
      await this.subscribeWhatsAppBusinessAccount(input.wabaId, input.accessToken);
      return {
        status: 'connected',
        lastError: null,
        metadata: {
          webhookSubscribed: true,
          webhookSubscribedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      const message = 'WhatsApp webhook subscription failed';
      logger.warn('whatsapp_messaging_webhook_subscription_failed', {
        userId: input.userId,
        wabaId: input.wabaId,
        error: message,
      });
      return {
        status: 'error',
        lastError: message,
        metadata: { webhookSubscribed: false, webhookSubscriptionError: message },
      };
    }
  }

  async connectMetaMessagingAccount(input: {
    userId: string;
    workspaceId: string;
    provider: MetaMessagingProvider;
    providerAccountId: string;
    displayName?: string | null;
    accessToken?: string | null;
    encryptedAccessToken?: string | null;
    subscriptionAccessToken?: string | null;
    encryptedSubscriptionAccessToken?: string | null;
    tokenExpiresAt?: Date | null;
    webhookVerifyToken?: string | null;
    permissions?: string[] | null;
    metadata?: Record<string, unknown> | null;
    requireSubscriptionToken?: boolean;
  }) {
    const providerAccountId = normalizeOptionalText(input.providerAccountId, 255);
    if (!providerAccountId) {
      throw new BadRequestError('Meta messaging provider account id is required');
    }

    const existing = await this.findExistingConnection(input.userId, input.workspaceId, input.provider, providerAccountId);
    const metadata = {
      ...(asRecord(existing?.metadata) || {}),
      ...(input.metadata || {}),
    };
    const linkedPageId = normalizeOptionalText(metadata.linkedPageId, 255);
    const subscriptionTargetId = metaSubscriptionTargetId(input.provider, providerAccountId, linkedPageId);
    const subscriptionTargetType = metaSubscriptionTargetType(input.provider, linkedPageId);
    const useAccountTokenForSubscription = input.provider === 'instagram_messaging' && Boolean(linkedPageId);
    const hasSubscriptionCredential = Boolean(input.subscriptionAccessToken || input.encryptedSubscriptionAccessToken);
    const subscriptionCredentialSource = useAccountTokenForSubscription || !hasSubscriptionCredential ? 'account_token' : 'subscription_token';
    logger.info('meta_messaging_connection_setup_started', {
      userId: input.userId,
      workspaceId: input.workspaceId,
      provider: input.provider,
      providerAccountId,
      setupMode: normalizeOptionalText(metadata.setupMode, 120) || 'manual',
      existingConnectionId: existing?.id || null,
      subscriptionTargetId,
      subscriptionTargetType,
      subscriptionCredentialSource,
      linkedPageIdPresent: Boolean(linkedPageId),
      credentialPresent: Boolean(
        hasSubscriptionCredential
          || input.accessToken
          || input.encryptedAccessToken
          || existing?.encryptedAccessToken,
      ),
      credentialRequired: input.requireSubscriptionToken === true,
    });
    const encryptedAccessToken = this.encryptAccessToken(input, existing?.encryptedAccessToken || null);
    let subscriptionAccessToken: string | null = null;
    let tokenReadError: string | null = null;
    try {
      subscriptionAccessToken = this.readAccessToken({
        accessToken: useAccountTokenForSubscription ? input.accessToken : input.subscriptionAccessToken ?? input.accessToken,
        encryptedAccessToken: useAccountTokenForSubscription
          ? input.encryptedAccessToken ?? (existing?.encryptedAccessToken || null)
          : input.encryptedSubscriptionAccessToken
            ?? input.encryptedAccessToken
            ?? (existing?.encryptedAccessToken || null),
      });
    } catch (error) {
      tokenReadError = 'Stored provider credentials could not be read';
      logger.warn('meta_messaging_connection_credential_read_failed', {
        userId: input.userId,
        provider: input.provider,
        providerAccountId,
        error: tokenReadError,
      });
    }

    const subscription = tokenReadError
      ? {
          status: 'error' as const,
          lastError: tokenReadError,
          metadata: { webhookSubscribed: false, webhookSubscriptionError: tokenReadError },
        }
      : await this.attemptMetaSubscription({
          accessToken: subscriptionAccessToken,
          provider: input.provider,
          providerAccountId,
          linkedPageId,
          requireToken: input.requireSubscriptionToken === true,
          subscriptionCredentialSource,
          subscriptionTargetId,
          subscriptionTargetType,
          userId: input.userId,
        });

    const connection = await this.upsertMessagingConnection({
      userId: input.userId,
      workspaceId: input.workspaceId,
      provider: input.provider,
      providerAccountId,
      displayName: normalizeOptionalText(input.displayName, 255) || `${messagingLabel(input.provider)} ${providerAccountId}`,
      encryptedAccessToken,
      tokenExpiresAt: input.tokenExpiresAt !== undefined ? input.tokenExpiresAt : existing?.tokenExpiresAt || null,
      webhookVerifyToken: input.webhookVerifyToken,
      permissions: input.permissions?.length ? input.permissions : defaultMetaPermissions(input.provider),
      metadata: {
        ...metadata,
        setupMode: metadata.setupMode || 'manual',
        ...subscription.metadata,
      },
      status: subscription.status,
      lastError: subscription.lastError,
    }, existing);

    const logContext = {
      userId: input.userId,
      provider: input.provider,
      providerAccountId,
      connectionId: connection.id,
      status: connection.status,
      subscriptionTargetId,
      subscriptionTargetType,
      webhookSubscribed: subscription.metadata.webhookSubscribed === true,
      lastError: connection.lastError,
    };
    if (connection.status === 'error') {
      logger.warn('meta_messaging_connection_setup_completed', logContext);
    } else {
      logger.info('meta_messaging_connection_setup_completed', logContext);
    }

    return connection;
  }

  async connectSelectedAudienceSources(input: {
    userId: string;
    workspaceId: string;
    provider: MetaAudienceMessagingProvider;
    sources: SelectedMetaAudienceSource[];
    setupMode?: string;
  }) {
    const messagingProvider = messagingProviderFromAudienceProvider(input.provider);

    for (const source of input.sources) {
      try {
        await this.connectMetaMessagingAccount({
          userId: input.userId,
          workspaceId: input.workspaceId,
          provider: messagingProvider,
          providerAccountId: source.externalAccountId,
          displayName: source.externalAccountName,
          encryptedAccessToken: source.encryptedAccessToken,
          tokenExpiresAt: source.tokenExpiresAt || null,
          permissions: defaultMetaPermissions(messagingProvider),
          metadata: {
            ...(asRecord(source.metadata) || {}),
            audienceConnectionId: source.id,
            setupMode: input.setupMode || 'meta_audience_selection',
          },
          requireSubscriptionToken: true,
        });
        await this.markAudienceMessagingSetupError({
          userId: input.userId,
          workspaceId: input.workspaceId,
          provider: input.provider,
          providerAccountId: source.externalAccountId,
          error: null,
        }).catch((metadataError) => {
          logger.warn('meta_messaging_connection_setup_error_clear_failed', {
            userId: input.userId,
            provider: messagingProvider,
            providerAccountId: source.externalAccountId,
            error: metadataError,
          });
        });
      } catch (error) {
        const message = readAxiosErrorMessage(error);
        logger.warn('meta_messaging_connection_setup_failed', {
          userId: input.userId,
          provider: messagingProvider,
          providerAccountId: source.externalAccountId,
          audienceConnectionId: source.id,
          error: message,
        });
        await this.markAudienceMessagingSetupError({
          userId: input.userId,
          workspaceId: input.workspaceId,
          provider: input.provider,
          providerAccountId: source.externalAccountId,
          error: message,
        }).catch((metadataError) => {
          logger.warn('meta_messaging_connection_setup_error_persist_failed', {
            userId: input.userId,
            provider: messagingProvider,
            providerAccountId: source.externalAccountId,
            error: metadataError,
          });
        });
      }
    }
  }

  async listWhatsAppPhoneNumbers(wabaId: string, accessToken: string): Promise<WhatsAppPhoneNumber[]> {
    const phoneNumbers: WhatsAppPhoneNumber[] = [];
    let requestCount = 0;
    let nextUrl: string | null = `https://graph.facebook.com/${this.graphVersion}/${wabaId}/phone_numbers`;
    let params: Record<string, unknown> | undefined = {
      access_token: accessToken,
      fields: 'id,display_phone_number,verified_name',
      limit: 100,
    };

    const seen = new Set<string>();
    while (nextUrl && requestCount < 50) {
      visitProviderPage(seen, nextUrl);
      requestCount += 1;
      const response = await withRetry(() => axios.get(nextUrl as string, { params, maxRedirects: 0 }));
      const rows = requireProviderRows(response.data?.data);
      rows.forEach((row) => {
        const id = normalizeOptionalText(row.id, 255);
        if (!id) {
          return;
        }

        phoneNumbers.push({
          id,
          displayName: normalizeOptionalText(row.verified_name, 255) || normalizeOptionalText(row.display_phone_number, 255),
          metadata: {
            displayPhoneNumber: normalizeOptionalText(row.display_phone_number, 80),
            verifiedName: normalizeOptionalText(row.verified_name, 255),
          },
        });
      });

      nextUrl = nextProviderUrl(response.data?.paging?.next, 'https://graph.facebook.com');
      params = undefined;
    }
    if (nextUrl) throw new Error('Provider discovery exceeded its page limit');

    const dedupedPhoneNumbers = dedupeWhatsAppPhoneNumbers(phoneNumbers);
    logger.info('whatsapp_messaging_phone_numbers_discovered', {
      wabaId,
      phoneNumberCount: dedupedPhoneNumbers.length,
    });

    return dedupedPhoneNumbers;
  }

  async connectWhatsAppMessagingAccounts(input: {
    userId: string;
    workspaceId: string;
    wabaId?: string | null;
    phoneNumberId: string;
    displayName?: string | null;
    accessToken?: string | null;
    encryptedAccessToken?: string | null;
    tokenExpiresAt?: Date | null;
    webhookVerifyToken?: string | null;
    permissions?: string[] | null;
    metadata?: Record<string, unknown> | null;
    requireSubscriptionToken?: boolean;
    discoverPhoneNumbers?: boolean;
  }) {
    const phoneNumberId = normalizeOptionalText(input.phoneNumberId, 255);
    if (!phoneNumberId) {
      throw new BadRequestError('WhatsApp phone number id is required');
    }

    const wabaId = normalizeOptionalText(input.wabaId, 255);
    const primaryDisplayName = normalizeOptionalText(input.displayName, 255) || `WhatsApp ${phoneNumberId}`;
    const existingPrimaryConnection = await this.findExistingConnection(input.userId, input.workspaceId, 'whatsapp_business', phoneNumberId);
    let accessToken: string | null = null;
    let encryptedAccessToken: string | null = null;
    let tokenReadError: string | null = null;
    try {
      encryptedAccessToken = this.encryptAccessToken(input, existingPrimaryConnection?.encryptedAccessToken || null);
      accessToken = this.readAccessToken({
        accessToken: input.accessToken,
        encryptedAccessToken: input.encryptedAccessToken ?? encryptedAccessToken ?? existingPrimaryConnection?.encryptedAccessToken ?? null,
      });
    } catch (error) {
      tokenReadError = 'Stored provider credentials could not be read';
    }

    const subscription = tokenReadError
      ? {
          status: 'error' as const,
          lastError: tokenReadError,
          metadata: { webhookSubscribed: false, webhookSubscriptionError: tokenReadError },
        }
        : await this.attemptWhatsAppSubscription({
            accessToken,
            wabaId,
            requireToken: input.requireSubscriptionToken === true,
            userId: input.userId,
          });

    let discoveredPhoneNumbers: WhatsAppPhoneNumber[] = [];
    let discoveryError: string | null = null;
    if (input.discoverPhoneNumbers !== false && wabaId && accessToken) {
      try {
        discoveredPhoneNumbers = await this.listWhatsAppPhoneNumbers(wabaId, accessToken);
      } catch (error) {
        discoveryError = 'WhatsApp phone number discovery failed';
        logger.warn('whatsapp_messaging_phone_number_discovery_failed', {
          userId: input.userId,
          wabaId,
          error: discoveryError,
        });
      }
    }

    const phoneNumbers = dedupeWhatsAppPhoneNumbers([
      { id: phoneNumberId, displayName: primaryDisplayName, metadata: {} },
      ...discoveredPhoneNumbers,
    ]);
    const finalStatus = discoveryError ? 'error' : subscription.status;
    const finalLastError = discoveryError || subscription.lastError;
    const connections = [];

    for (const phoneNumber of phoneNumbers) {
      connections.push(await this.upsertMessagingConnection({
        userId: input.userId,
        workspaceId: input.workspaceId,
        provider: 'whatsapp_business',
        providerAccountId: phoneNumber.id,
        displayName: phoneNumber.id === phoneNumberId ? primaryDisplayName : phoneNumber.displayName || `WhatsApp ${phoneNumber.id}`,
        encryptedAccessToken: encryptedAccessToken ?? undefined,
        tokenExpiresAt: input.tokenExpiresAt !== undefined ? input.tokenExpiresAt : undefined,
        webhookVerifyToken: input.webhookVerifyToken,
        permissions: input.permissions?.length ? input.permissions : Array.from(WHATSAPP_MESSAGING_PERMISSIONS),
        metadata: {
          ...(input.metadata || {}),
          ...phoneNumber.metadata,
          wabaId,
          phoneNumberId: phoneNumber.id,
          setupMode: input.metadata?.setupMode || 'manual',
          ...subscription.metadata,
          ...(discoveryError ? { phoneNumberDiscoveryError: discoveryError } : {}),
        },
        status: finalStatus,
        lastError: finalLastError,
      }, phoneNumber.id === phoneNumberId ? existingPrimaryConnection : undefined));
    }

    return connections;
  }

  async disconnectMessagingProvider(scope: AdPulseTenantScope, providerInput: string) {
    const { userId, workspaceId } = scope;
    const provider = normalizeDisconnectProvider(providerInput);
    const connections = await prisma.messagingConnection.findMany({
      where: {
        userId,
        workspaceId,
        provider: provider.storageProvider,
        status: { not: 'disconnected' },
      },
      select: {
        id: true,
        provider: true,
        providerAccountId: true,
        encryptedAccessToken: true,
        metadata: true,
      },
    });
    const unsubscribeTargets = this.buildWebhookUnsubscribeTargets(connections, provider.storageProvider, userId);

    await Promise.all(unsubscribeTargets.map((target) => this.unsubscribeWebhookTarget(target, userId)));
    await disconnectProviderAccess(workspaceId, 'meta_messaging', async (tx) => {
      await tx.messagingConnection.deleteMany({
        where: {
          userId,
          workspaceId,
          provider: provider.storageProvider,
        },
      });
      await this.clearAuthConnectionIfUnused(userId, workspaceId, provider.storageProvider, tx);
    });
    await this.clearAudienceMessagingSetupErrors(userId, workspaceId, provider.storageProvider);

    return {
      provider: provider.requestProvider,
      disconnectedConnectionCount: connections.length,
      webhookUnsubscribeCount: unsubscribeTargets.length,
    };
  }
}

export const messagingSubscriptionService = new MessagingSubscriptionService();
