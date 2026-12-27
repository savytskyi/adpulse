import { lockOpenWorkspace } from '../../../lib/workspaceLock';
import { paymentConnectionBefore } from './paymentConnectionGeneration';
import { processMobilePaymentWebhook } from './paymentWebhookProcessing';
import { identityResolutionService } from '../events/identityResolutionService';
import { readMoney } from '../money/paymentMoney';
import { lockPayment, writeObservedRefund } from './paymentRefundState';
import { paymentReportingPayload } from '../events/reportingPayload';
import { Prisma } from '../../../generated/prisma/client';
import { providerAxios as axios } from '../../../lib/providerRequests';
import jwt from 'jsonwebtoken';
import prisma from '../../../lib/database';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { paymentConnectionsService } from './paymentConnectionsService';
import {
  buildAppleRefundId,
  mapAppleNotificationEventType,
  mapAppleProductType,
  normalizeAppleAmount,
  resolveAppleOccurredAt,
  resolveAppleRevocationOccurredAt,
  verifyAndDecodeSignedPayload,
  type AppleNotificationEnvelope,
  type AppleSignedTransactionInfo,
} from './appleIapPaymentUtils';
import {
  matchesMobileWebhookEndpoint,
  storeMobileWebhookEndpoint,
  decryptJson,
  encryptJson,
  normalizeOptionalText,
  requirePaymentCurrency,
  requirePaymentWebhookBaseUrl,
  readMetadataRecord,
  toNullableJson,
} from './paymentUtils';
import type { PaymentConnectionsOverviewResponse } from './paymentTypes';
import { shouldProcessPaymentWebhook, skippedPaymentWebhookResponse } from './paymentWebhookSubscriptionAccess';
import type { PaymentTenantScope } from './paymentWorkspaceScope';
import { paymentIntegrationWhere } from './paymentWorkspaceScope';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { secureStringEqual } from '../../../utils/secureCompare';

const APPLE_PROVIDER = 'apple_iap';
const APPLE_PROVIDER_DB = 'APPLE_IAP';

type AppleIapCredentials = {
  issuerId: string;
  keyId: string;
  privateKey: string;
};

type AppleIapConnectInput = {
  appName: string;
  bundleId: string;
  appAppleId?: string | null;
  issuerId: string;
  keyId: string;
  privateKey: string;
  webhookSecret: string;
  environment: 'sandbox' | 'production';
};

function normalizePrivateKey(value: string) {
  const normalized = value.trim().replace(/\\n/g, '\n');
  if (!normalized.includes('BEGIN PRIVATE KEY')) {
    throw new BadRequestError('Apple private key must be pasted as the full .p8 private key contents');
  }

  return normalized;
}

function buildAppleApiToken(input: {
  credentials: AppleIapCredentials;
  bundleId: string;
}) {
  return jwt.sign(
    { bid: input.bundleId },
    input.credentials.privateKey,
    {
      algorithm: 'ES256',
      audience: 'appstoreconnect-v1',
      expiresIn: '5m',
      issuer: input.credentials.issuerId,
      keyid: input.credentials.keyId,
    },
  );
}

function resolveAppleApiBaseUrl(environment: string | null | undefined) {
  return normalizeOptionalText(environment)?.toLowerCase() === 'sandbox'
    ? 'https://api.storekit-sandbox.itunes.apple.com'
    : 'https://api.storekit.itunes.apple.com';
}

export class AppleIapPaymentService {
  async getOverview(scope: PaymentTenantScope): Promise<PaymentConnectionsOverviewResponse> {
    return paymentConnectionsService.getOverview(scope);
  }

  private async fetchVerifiedTransaction(input: {
    credentials: AppleIapCredentials;
    bundleId: string;
    environment: string;
    transactionId: string;
  }) {
    const token = buildAppleApiToken({
      credentials: input.credentials,
      bundleId: input.bundleId,
    });
    const response = await axios.get<{ signedTransactionInfo: string }>(
      `${resolveAppleApiBaseUrl(input.environment)}/inApps/v1/transactions/${input.transactionId}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );

    const verifiedTransaction = verifyAndDecodeSignedPayload<AppleSignedTransactionInfo>(response.data.signedTransactionInfo);
    if (!verifiedTransaction?.transactionId) {
      throw new BadRequestError('Apple transaction verification response did not include a transaction');
    }

    if (verifiedTransaction.bundleId && verifiedTransaction.bundleId !== input.bundleId) {
      throw new BadRequestError('Apple transaction bundle id does not match the connected app');
    }

    return verifiedTransaction;
  }

  private async upsertPaymentRecord(tx: Prisma.TransactionClient, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    appName: string;
    environment: string;
    eventType: string;
    transaction: AppleSignedTransactionInfo;
  }) {
    const amount = normalizeAppleAmount(input.transaction.price);
    if (!amount?.gt(0) || !input.transaction.transactionId) {
      return null;
    }

    const paymentKind = mapAppleProductType(input.transaction.type);
    const occurredAt = resolveAppleOccurredAt(input.transaction);
    const currency = requirePaymentCurrency(input.transaction.currency, 'Apple transaction currency is required');

    return tx.paymentRecord.upsert({
      where: {
        paymentIntegrationId_externalPaymentId: {
          paymentIntegrationId: input.paymentIntegrationId,
          externalPaymentId: input.transaction.transactionId,
        },
      },
      update: {
        paymentKind,
        amount,
        currency,
        occurredAt,
        externalCustomerId: normalizeOptionalText(input.transaction.appAccountToken, 191),
        sourceType: 'app',
        sourceLabel: input.appName,
        productId: normalizeOptionalText(input.transaction.productId),
        productName: normalizeOptionalText(input.transaction.productId),
        subscriptionId: paymentKind === 'subscription' ? normalizeOptionalText(input.transaction.originalTransactionId) : null,
        metadata: toNullableJson({
          eventType: input.eventType,
          environment: input.environment,
          country: input.transaction.storefront || null,
          originalTransactionId: input.transaction.originalTransactionId || null,
          isTest: input.environment === 'sandbox',
        }),
        rawPayload: toNullableJson(paymentReportingPayload(input.transaction)),
      },
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        paymentIntegrationId: input.paymentIntegrationId,
        provider: APPLE_PROVIDER,
        paymentKind,
        externalPaymentId: input.transaction.transactionId,
        amount,
        currency,
        occurredAt,
        externalCustomerId: normalizeOptionalText(input.transaction.appAccountToken, 191),
        sourceType: 'app',
        sourceLabel: input.appName,
        productId: normalizeOptionalText(input.transaction.productId),
        productName: normalizeOptionalText(input.transaction.productId),
        subscriptionId: paymentKind === 'subscription' ? normalizeOptionalText(input.transaction.originalTransactionId) : null,
        metadata: toNullableJson({
          eventType: input.eventType,
          environment: input.environment,
          country: input.transaction.storefront || null,
          originalTransactionId: input.transaction.originalTransactionId || null,
          isTest: input.environment === 'sandbox',
        }),
        rawPayload: toNullableJson(paymentReportingPayload(input.transaction)),
      },
    });
  }

  private async upsertRefundRecord(tx: Prisma.TransactionClient, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    eventType: 'refund' | 'refund_reversed';
    transaction: AppleSignedTransactionInfo;
    stateObservedAt: Date;
  }) {
    const externalPaymentId = input.transaction.transactionId;
    const externalRefundId = buildAppleRefundId(input.transaction);
    if (!externalRefundId || !externalPaymentId) return;

    const reversed = input.eventType === 'refund_reversed';
    const percentage = input.transaction.revocationPercentage ?? (
      input.transaction.revocationType === 'REFUND_PRORATED' ? null : 100_000
    );
    if (!reversed && (percentage === null || !Number.isInteger(percentage) || percentage < 0 || percentage > 100_000)) {
      throw new BadRequestError('Invalid Apple refund percentage');
    }

    const payment = await tx.paymentRecord.findFirst({
      where: { workspaceId: input.workspaceId, paymentIntegrationId: input.paymentIntegrationId, externalPaymentId },
      select: { id: true, amount: true, currency: true, personId: true },
    });
    const gross = readMoney(payment?.amount) ?? normalizeAppleAmount(input.transaction.price);
    if (!gross?.gt(0)) return;
    const amount = gross.times(percentage ?? 0).div(100_000).toDecimalPlaces(9);
    const existing = reversed ? await tx.paymentRefund.findUnique({
      where: { paymentIntegrationId_externalRefundId: { paymentIntegrationId: input.paymentIntegrationId, externalRefundId } },
      select: { occurredAt: true },
    }) : null;
    await writeObservedRefund(tx, {
      userId: input.userId,
      workspaceId: input.workspaceId,
      paymentIntegrationId: input.paymentIntegrationId,
      paymentRecordId: payment?.id,
      personId: payment?.personId,
      provider: APPLE_PROVIDER,
      externalRefundId,
      externalPaymentId,
      amount: reversed ? 0 : amount,
      currency: payment?.currency ?? requirePaymentCurrency(input.transaction.currency, 'Apple refund currency is required'),
      occurredAt: existing?.occurredAt ?? resolveAppleRevocationOccurredAt(input.transaction, input.stateObservedAt),
      state: reversed || amount.isZero() ? 'CANCELED' : 'SETTLED',
      stateObservedAt: input.stateObservedAt,
      reason: input.eventType,
      metadata: toNullableJson({ revocationPercentage: percentage }),
      rawPayload: toNullableJson(paymentReportingPayload(input.transaction)),
    });
    await tx.paymentRefund.updateMany({
      where: {
        workspaceId: input.workspaceId,
        paymentIntegrationId: input.paymentIntegrationId,
        externalPaymentId,
        externalRefundId: { startsWith: `${externalRefundId}:` },
        state: 'SETTLED',
      },
      data: { state: 'CANCELED' },
    });
    if (payment?.personId) {
      await identityResolutionService.recalculatePersonRevenue(input.userId, input.workspaceId, payment.personId, tx);
    }
  }

  async connect(scope: PaymentTenantScope, input: AppleIapConnectInput) {
    requirePaymentWebhookBaseUrl();

    const appName = normalizeOptionalText(input.appName);
    const bundleId = normalizeOptionalText(input.bundleId);
    const issuerId = normalizeOptionalText(input.issuerId, 191);
    const keyId = normalizeOptionalText(input.keyId, 191);
    const privateKey = normalizePrivateKey(input.privateKey);
    const webhookSecret = normalizeOptionalText(input.webhookSecret, 512);
    const environment = normalizeOptionalText(input.environment)?.toLowerCase() === 'sandbox' ? 'sandbox' : 'production';

    if (!appName || !bundleId || !issuerId || !keyId || !webhookSecret) {
      throw new BadRequestError('Apple App Store connection details are incomplete');
    }

    await prisma.$transaction(async (tx) => {
      if (!await lockOpenWorkspace(tx, scope.workspaceId)) throw new NotFoundError('Workspace not found');
      const existingIntegration = await tx.paymentIntegration.findUnique({
        where: paymentIntegrationWhere(scope, APPLE_PROVIDER_DB),
      });
      const now = new Date();
      const webhookEndpointToken = storeMobileWebhookEndpoint(existingIntegration?.externalAccountId === bundleId ? existingIntegration.webhookEndpointId : null);

      const connection = {
        status: 'CONNECTED' as const,
        externalAccountId: bundleId,
        accountName: appName,
        encryptedApiKey: encryptJson({ issuerId, keyId, privateKey }),
        encryptedWebhookSecret: tokenEncryptionService.encrypt(webhookSecret),
        webhookEndpointId: webhookEndpointToken,
        connectedAt: existingIntegration?.connectedAt || now,
        metadata: toNullableJson({ appName, bundleId, appAppleId: normalizeOptionalText(input.appAppleId), environment }),
      };
      await tx.paymentIntegration.upsert({
        where: paymentIntegrationWhere(scope, APPLE_PROVIDER_DB),
        update: { ...connection, generation: { increment: 1 }, lastSyncedAt: null, reconnectRequiredAt: null },
        create: { ...scope, ...connection, provider: APPLE_PROVIDER_DB },
      });
    });

    return this.getOverview(scope);
  }

  async disconnect(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, APPLE_PROVIDER_DB),
    });

    if (!integration) {
      return this.getOverview(scope);
    }

    await prisma.paymentIntegration.updateMany({
      where: { id: integration.id, generation: integration.generation },
      data: {
        status: 'DISCONNECTED', generation: { increment: 1 },
        encryptedApiKey: null,
        encryptedWebhookSecret: null,
        webhookEndpointId: null,
        connectedAt: null,
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });

    return this.getOverview(scope);
  }

  async handleWebhook(integrationId: string, providedToken: string | null | undefined, body: { signedPayload?: string | null }) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: { id: integrationId },
    });

    if (!integration || String(integration.provider) !== 'APPLE_IAP' || !integration.encryptedApiKey || !integration.encryptedWebhookSecret) {
      throw new NotFoundError('Apple App Store payment integration not found');
    }

    const expectedSecret = tokenEncryptionService.decrypt(integration.encryptedWebhookSecret);
    if (
      !matchesMobileWebhookEndpoint(integration.webhookEndpointId, providedToken)
      && !secureStringEqual(expectedSecret, providedToken)
    ) {
      throw new ForbiddenError('Invalid Apple App Store webhook token');
    }

    const notification = verifyAndDecodeSignedPayload<AppleNotificationEnvelope>(body?.signedPayload);
    if (!notification?.notificationUUID) {
      throw new BadRequestError('Apple signedPayload is missing a notification UUID');
    }

    const notificationType = normalizeOptionalText(notification.notificationType) || 'APPLE_NOTIFICATION';
    if (!(await shouldProcessPaymentWebhook({
      paymentIntegrationId: integration.id,
      provider: APPLE_PROVIDER_DB,
      userId: integration.userId,
      workspaceId: integration.workspaceId,
      externalEventId: notification.notificationUUID,
      eventType: notificationType,
    }))) {
      return skippedPaymentWebhookResponse(notificationType);
    }

    return processMobilePaymentWebhook(integration, notification.notificationUUID, notificationType, async () => {
      const startedAt = new Date();
      const decryptedCredentials = decryptJson<AppleIapCredentials>(integration.encryptedApiKey);
      if (!decryptedCredentials) {
        throw new BadRequestError('Reconnect Apple App Store payments before processing notifications');
      }

      const metadata = readMetadataRecord(integration.metadata);
      const bundleId = normalizeOptionalText(metadata?.bundleId as string | undefined) || integration.externalAccountId;
      if (notification.data?.bundleId && bundleId && notification.data.bundleId !== bundleId) {
        throw new BadRequestError('Apple notification bundle ID does not match the connected app');
      }
      const environment = normalizeOptionalText(metadata?.environment as string | undefined)
        || normalizeOptionalText(notification.data?.environment)
        || 'production';
      const appName = normalizeOptionalText(metadata?.appName as string | undefined)
        || integration.accountName
        || bundleId
        || 'Apple App Store';

      let verifiedTransaction: AppleSignedTransactionInfo | null = verifyAndDecodeSignedPayload<AppleSignedTransactionInfo>(notification.data?.signedTransactionInfo);
      const initialTransactionId = normalizeOptionalText(verifiedTransaction?.transactionId, 191);
      if (bundleId && initialTransactionId) {
        try {
          verifiedTransaction = await this.fetchVerifiedTransaction({
            credentials: decryptedCredentials,
            bundleId,
            environment,
            transactionId: initialTransactionId,
          });
        } catch (error) {
          await prisma.paymentIntegration.updateMany({
            where: paymentConnectionBefore(integration, startedAt),
            data: {
              status: 'RECONNECT_REQUIRED',
              reconnectRequiredAt: new Date(),
            },
          });
          throw error;
        }
      }

      const notificationEventType = mapAppleNotificationEventType(notification, verifiedTransaction);
      const eventType = notificationEventType === 'refund' && !verifiedTransaction?.revocationDate
        && !verifiedTransaction?.revocationType ? 'refund_reversed' : notificationEventType;

      if (bundleId && verifiedTransaction?.transactionId && environment.toLowerCase() !== 'sandbox'
        && verifiedTransaction.inAppOwnershipType !== 'FAMILY_SHARED'
        && verifiedTransaction.revocationType !== 'FAMILY_REVOKE'
        && verifiedTransaction.revocationType !== 'ASSIGNMENT_REVOKE'
        && (eventType === 'purchase' || eventType === 'renewal' || eventType === 'refund' || eventType === 'refund_reversed')) {
        const transaction = verifiedTransaction;
        const transactionId = verifiedTransaction.transactionId;
        return { eventType, persist: async (tx: Prisma.TransactionClient) => {
          await lockPayment(tx, integration.id, transactionId);
          const payment = await this.upsertPaymentRecord(tx, {
            userId: integration.userId,
            workspaceId: integration.workspaceId,
            paymentIntegrationId: integration.id,
            appName,
            environment,
            eventType,
            transaction,
          });

          const amount = normalizeAppleAmount(transaction.price);
          if (amount?.gt(0)) {
            const purchase = await adPulseEventStoreService.recordPurchase({
              tenantId: integration.userId,
              workspaceId: integration.workspaceId,
              provider: APPLE_PROVIDER_DB,
              purchaseKind: mapAppleProductType(transaction.type),
              externalId: transactionId,
              amount,
              currency: requirePaymentCurrency(transaction.currency, 'Apple transaction currency is required'),
              occurredAt: resolveAppleOccurredAt(transaction),
              sourceApp: 'express',
              sourcePlatform: 'ios',
              productId: normalizeOptionalText(transaction.productId),
              metadata: {
                environment,
                country: transaction.storefront || null,
                eventType,
                originalTransactionId: transaction.originalTransactionId || null,
              },
              rawPayload: paymentReportingPayload(transaction),
              externalIdentities: [
                transaction.appAccountToken
                  ? { type: 'apple_app_account_token', value: transaction.appAccountToken }
                  : null,
                transaction.originalTransactionId
                  ? { type: 'apple_original_transaction_id', value: transaction.originalTransactionId }
                  : null,
              ].filter((item): item is { type: string; value: string } => Boolean(item)),
            }, tx);
            const personId = purchase?.personId;
            if (payment && personId && personId !== payment.personId) {
              await tx.paymentRecord.update({ where: { id: payment.id }, data: { personId } });
              await tx.paymentRefund.updateMany({
                where: { workspaceId: integration.workspaceId, paymentIntegrationId: integration.id, externalPaymentId: payment.externalPaymentId },
                data: { personId, paymentRecordId: payment.id },
              });
              await identityResolutionService.recalculatePersonRevenue(integration.userId, integration.workspaceId, personId, tx);
            }
          }
          if (eventType === 'refund' || eventType === 'refund_reversed') {
            await this.upsertRefundRecord(tx, {
              userId: integration.userId,
              workspaceId: integration.workspaceId,
              paymentIntegrationId: integration.id,
              eventType,
              transaction,
              stateObservedAt: new Date(notification.signedDate ?? transaction.signedDate
                ?? Number(transaction.revocationDate ?? Date.now())),
            });
          }
        } };
      }
      return { eventType };
    });
  }
}

export const appleIapPaymentService = new AppleIapPaymentService();
