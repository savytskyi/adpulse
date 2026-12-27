import { lockOpenWorkspace } from '../../../lib/workspaceLock';
import { processMobilePaymentWebhook } from './paymentWebhookProcessing';
import { createHash } from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import { google, type androidpublisher_v3 } from 'googleapis';
import { decodePaymentUnits } from '../money/paymentMoney';
import { writeObservedRefund } from './paymentRefundState';
import { identityResolutionService } from '../events/identityResolutionService';
import prisma from '../../../lib/database';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { paymentConnectionsService } from './paymentConnectionsService';
import {
  mapGooglePlayEventType,
  parseGoogleDeveloperNotification,
  parseGooglePlayProductCatalog,
  type GooglePlayProductCatalogEntry,
  type GoogleDeveloperNotification,
} from './googlePlayPaymentUtils';
import {
  matchesMobileWebhookEndpoint,
  storeMobileWebhookEndpoint,
  decryptJson,
  encryptJson,
  normalizeOptionalText,
  readMetadataRecord,
  requirePaymentCurrency,
  requirePaymentWebhookBaseUrl,
  toNullableJson,
} from './paymentUtils';
import type { PaymentConnectionsOverviewResponse } from './paymentTypes';
import { shouldProcessPaymentWebhook, skippedPaymentWebhookResponse } from './paymentWebhookSubscriptionAccess';
import type { PaymentTenantScope } from './paymentWorkspaceScope';
import { paymentIntegrationWhere } from './paymentWorkspaceScope';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { secureStringEqual } from '../../../utils/secureCompare';

const GOOGLE_PLAY_PROVIDER = 'google_play';
const GOOGLE_PLAY_PROVIDER_DB = 'GOOGLE_PLAY';
const GOOGLE_PLAY_SCOPES = ['https://www.googleapis.com/auth/androidpublisher'];

type GooglePlayServiceAccountCredentials = {
  type?: string;
  project_id?: string;
  client_email: string;
  private_key: string;
};

type GooglePlayConnectInput = {
  appName: string;
  packageName: string;
  serviceAccountJson: string;
  webhookSecret: string;
  productCatalogJson?: string;
};

function parseServiceAccountJson(value: string): GooglePlayServiceAccountCredentials {
  try {
    const parsed = JSON.parse(value) as GooglePlayServiceAccountCredentials;
    if (!parsed.client_email || !parsed.private_key) {
      throw new Error('missing client_email or private_key');
    }

    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');

    return parsed;
  } catch {
    throw new BadRequestError('Google Play service account JSON is invalid');
  }
}

function googleOrderAmount(money: androidpublisher_v3.Schema$Money | undefined) {
  if (!money) return null;
  const units = decodePaymentUnits(money.units ?? '0', 0);
  const nanos = decodePaymentUnits(money.nanos ?? 0, 9);
  return units && nanos && nanos.abs().lt(1) ? units.plus(nanos) : null;
}

function readOrderDate(value: string | null | undefined) {
  const date = new Date(value ?? '');
  if (!Number.isFinite(date.getTime())) throw new BadRequestError('Google Play order timestamp is unavailable');
  return date;
}

function webhookEventIds(messageId: string | null, notification: GoogleDeveloperNotification) {
  if (messageId) return { externalEventId: messageId };
  const fingerprint = createHash('sha256').update(JSON.stringify(notification)).digest('hex');
  return { externalEventId: `google-play-notification:${fingerprint}` };
}

export class GooglePlayPaymentService {
  async getOverview(scope: PaymentTenantScope): Promise<PaymentConnectionsOverviewResponse> {
    return paymentConnectionsService.getOverview(scope);
  }

  private buildPublisherClient(credentials: GooglePlayServiceAccountCredentials) {
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: GOOGLE_PLAY_SCOPES,
    });

    return google.androidpublisher({ version: 'v3', auth });
  }

  private async verifySubscriptionPurchase(input: {
    credentials: GooglePlayServiceAccountCredentials;
    packageName: string;
    subscriptionId: string;
    purchaseToken: string;
  }) {
    const client = this.buildPublisherClient(input.credentials);
    const response = await client.purchases.subscriptions.get({
      packageName: input.packageName,
      subscriptionId: input.subscriptionId,
      token: input.purchaseToken,
    });

    return response.data as Record<string, unknown>;
  }

  private async verifyOneTimePurchase(input: {
    credentials: GooglePlayServiceAccountCredentials;
    packageName: string;
    productId: string;
    purchaseToken: string;
  }) {
    const client = this.buildPublisherClient(input.credentials);
    const response = await client.purchases.products.get({
      packageName: input.packageName,
      productId: input.productId,
      token: input.purchaseToken,
    });

    return response.data as Record<string, unknown>;
  }

  private async ingestOrder(input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    appName: string;
    packageName: string;
    orderId: string;
    purchaseToken: string | null;
    credentials: GooglePlayServiceAccountCredentials;
    verification: Record<string, unknown>;
    subscription: boolean;
    productId: string | null;
    productLabel?: string | null;
  }) {
    const client = this.buildPublisherClient(input.credentials);
    const observedAt = new Date();
    const { data: order } = await client.orders.get({ packageName: input.packageName, orderId: input.orderId });
    if (order.orderId !== input.orderId || (input.purchaseToken && order.purchaseToken && order.purchaseToken !== input.purchaseToken)) {
      throw new BadRequestError('Google Play order does not match the purchase');
    }

    const history = order.orderHistory;
    if (!history?.processedEvent
      && !['PROCESSED', 'PARTIALLY_REFUNDED', 'PENDING_REFUND', 'REFUNDED'].includes(order.state ?? '')) return;
    const amount = googleOrderAmount(order.total);
    if (!amount?.gt(0)) return;
    const currency = requirePaymentCurrency(order.total?.currencyCode, 'Google Play order currency is required');
    const occurredAt = readOrderDate(history?.processedEvent?.eventTime ?? order.createTime);
    const paymentKind = input.subscription || order.lineItems?.some((item) => item.subscriptionDetails)
      ? 'subscription' : 'one_time';
    const externalCustomerId = normalizeOptionalText(input.verification.obfuscatedExternalAccountId as string | undefined, 191);
    const productId = input.productId ?? order.lineItems?.[0]?.productId ?? null;
    const sourcePlatform = 'android';
    const scope = { userId: input.userId, workspaceId: input.workspaceId };
    const externalPaymentId = input.orderId;
    const provider = GOOGLE_PLAY_PROVIDER;
    const paymentData = {
      amount,
      currency,
      occurredAt,
      sourceType: 'app',
      sourceLabel: input.appName,
      productId,
      productName: input.productLabel ?? order.lineItems?.[0]?.productTitle ?? productId,
      ...(externalCustomerId ? { externalCustomerId } : {}),
      metadata: toNullableJson({ packageName: input.packageName, orderId: input.orderId, pricingSource: 'orders_api' }),
    };

    return async (tx: Prisma.TransactionClient) => {
      const payment = await tx.paymentRecord.upsert({
        where: { paymentIntegrationId_externalPaymentId: { paymentIntegrationId: input.paymentIntegrationId, externalPaymentId } },
        create: { ...scope, ...paymentData, paymentIntegrationId: input.paymentIntegrationId, provider, paymentKind, externalPaymentId },
        update: paymentData,
      });
      const purchase = await adPulseEventStoreService.recordPurchase({
        tenantId: input.userId,
        workspaceId: input.workspaceId,
        provider: GOOGLE_PLAY_PROVIDER_DB,
        purchaseKind: payment.paymentKind,
        externalId: externalPaymentId,
        amount,
        currency,
        occurredAt,
        sourceApp: 'express',
        sourcePlatform,
        productId: productId ?? undefined,
        externalIdentities: externalCustomerId
          ? [{ type: 'google_play_obfuscated_account_id', value: externalCustomerId }]
          : [],
      }, tx);
      const personId = purchase?.personId ?? payment.personId;
      if (personId && personId !== payment.personId) {
        await tx.paymentRecord.update({ where: { id: payment.id }, data: { personId } });
      }
      const stateObservedAt = order.lastEventTime ? readOrderDate(order.lastEventTime) : observedAt;
      const storeRefund = async (id: string, value: androidpublisher_v3.Schema$Money | undefined, date: string | null | undefined, state: string, cap = amount) => {
        if (value?.currencyCode && requirePaymentCurrency(value.currencyCode) !== currency) {
          throw new BadRequestError('Google Play refund currency differs from payment');
        }
        const decoded = googleOrderAmount(value);
        if (state === 'SETTLED' && !decoded?.gt(0)) throw new BadRequestError('Google Play refund amount is unavailable');
        const refundAmount = Prisma.Decimal.min(decoded ?? 0, cap);
        if (state === 'SETTLED' && !refundAmount.gt(0)) return refundAmount;
        await writeObservedRefund(tx, {
          ...scope,
          paymentIntegrationId: input.paymentIntegrationId,
          provider,
          externalRefundId: `google-order:${input.orderId}:${id}`,
          externalPaymentId,
          paymentRecordId: payment.id,
          personId,
          currency,
          amount: refundAmount,
          state,
          stateObservedAt,
          reason: 'refund',
          occurredAt: readOrderDate(date),
        });
        return refundAmount;
      };

      let partialTotal = new Prisma.Decimal(0);
      const partials = new Map((history?.partialRefundEvents ?? []).map((refund) => [refund.createTime, refund]));
      for (const [created, refund] of partials) {
        const settled = refund.state === 'PROCESSED_SUCCESSFULLY';
        readOrderDate(created);
        const refunded = await storeRefund(`partial:${created}`, refund.refundDetails?.total,
          settled ? refund.processTime ?? created : created, settled ? 'SETTLED' : 'PENDING');
        if (settled) partialTotal = partialTotal.plus(refunded);
      }
      if (history?.refundEvent) {
        await storeRefund('full', history.refundEvent.refundDetails?.total, history.refundEvent.eventTime,
          'SETTLED', Prisma.Decimal.max(0, amount.minus(partialTotal)));
      }
      await tx.paymentRefund.updateMany({
        where: {
          workspaceId: input.workspaceId,
          paymentIntegrationId: input.paymentIntegrationId,
          externalPaymentId,
          externalRefundId: { startsWith: 'google-play-refund:' },
          state: 'SETTLED',
        },
        data: { state: 'CANCELED' },
      });
      if (personId) await identityResolutionService.recalculatePersonRevenue(input.userId, input.workspaceId, personId, tx);
    };
  }

  async connect(scope: PaymentTenantScope, input: GooglePlayConnectInput) {
    requirePaymentWebhookBaseUrl();

    const appName = normalizeOptionalText(input.appName);
    const packageName = normalizeOptionalText(input.packageName);
    const webhookSecret = normalizeOptionalText(input.webhookSecret, 512);
    const credentials = parseServiceAccountJson(input.serviceAccountJson);
    let productCatalog: Record<string, GooglePlayProductCatalogEntry> = {};

    try {
      productCatalog = parseGooglePlayProductCatalog(input.productCatalogJson);
    } catch (error) {
      throw new BadRequestError(
        error instanceof Error
          ? `Google Play product catalog JSON is invalid: ${error.message}`
          : 'Google Play product catalog JSON is invalid',
      );
    }

    if (!appName || !packageName || !webhookSecret) {
      throw new BadRequestError('Google Play connection details are incomplete');
    }

    await prisma.$transaction(async (tx) => {
      if (!await lockOpenWorkspace(tx, scope.workspaceId)) throw new NotFoundError('Workspace not found');
      const existingIntegration = await tx.paymentIntegration.findUnique({
        where: paymentIntegrationWhere(scope, GOOGLE_PLAY_PROVIDER_DB),
      });
      const now = new Date();
      const webhookEndpointToken = storeMobileWebhookEndpoint(existingIntegration?.externalAccountId === packageName ? existingIntegration.webhookEndpointId : null);

      const connection = {
        status: 'CONNECTED' as const,
        externalAccountId: packageName,
        accountName: appName,
        encryptedApiKey: encryptJson(credentials),
        encryptedWebhookSecret: tokenEncryptionService.encrypt(webhookSecret),
        webhookEndpointId: webhookEndpointToken,
        connectedAt: existingIntegration?.connectedAt || now,
        metadata: toNullableJson({ appName, packageName, productCatalog }),
      };
      await tx.paymentIntegration.upsert({
        where: paymentIntegrationWhere(scope, GOOGLE_PLAY_PROVIDER_DB),
        update: { ...connection, generation: { increment: 1 }, lastSyncedAt: null, reconnectRequiredAt: null },
        create: { ...scope, ...connection, provider: GOOGLE_PLAY_PROVIDER_DB },
      });
    });

    return this.getOverview(scope);
  }

  async disconnect(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, GOOGLE_PLAY_PROVIDER_DB),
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

  async handleWebhook(integrationId: string, providedToken: string | null | undefined, body: {
    message?: {
      data?: string;
      messageId?: string;
    };
  }) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: { id: integrationId },
    });

    if (!integration || String(integration.provider) !== 'GOOGLE_PLAY' || !integration.encryptedApiKey || !integration.encryptedWebhookSecret) {
      throw new NotFoundError('Google Play payment integration not found');
    }

    const expectedSecret = tokenEncryptionService.decrypt(integration.encryptedWebhookSecret);
    if (
      !matchesMobileWebhookEndpoint(integration.webhookEndpointId, providedToken)
      && !secureStringEqual(expectedSecret, providedToken)
    ) {
      throw new ForbiddenError('Invalid Google Play webhook token');
    }

    const parsedNotification = parseGoogleDeveloperNotification(body);
    if (!parsedNotification.notification) {
      throw new BadRequestError('Google Play webhook did not include a valid notification payload');
    }

    const eventType = mapGooglePlayEventType(parsedNotification.notification) || 'GOOGLE_PLAY_NOTIFICATION';
    const { externalEventId } = webhookEventIds(parsedNotification.messageId, parsedNotification.notification);
    if (!(await shouldProcessPaymentWebhook({
      paymentIntegrationId: integration.id,
      provider: GOOGLE_PLAY_PROVIDER_DB,
      userId: integration.userId,
      workspaceId: integration.workspaceId,
      externalEventId,
      eventType,
    }))) {
      return skippedPaymentWebhookResponse(eventType);
    }

    return processMobilePaymentWebhook(integration, externalEventId, eventType, async () => {
      const metadata = readMetadataRecord(integration.metadata);
      const credentials = decryptJson<GooglePlayServiceAccountCredentials>(integration.encryptedApiKey);
      const productCatalog = (metadata?.productCatalog && typeof metadata.productCatalog === 'object' && !Array.isArray(metadata.productCatalog)
        ? metadata.productCatalog
        : {}) as Record<string, GooglePlayProductCatalogEntry>;
      if (!credentials) {
        throw new BadRequestError('Reconnect Google Play payments before processing notifications');
      }

      const packageName = normalizeOptionalText(parsedNotification.notification.packageName)
        || normalizeOptionalText(metadata?.packageName as string | undefined)
        || integration.externalAccountId;
      const configuredPackageName = normalizeOptionalText(metadata?.packageName as string | undefined)
        || integration.externalAccountId;
      const appName = normalizeOptionalText(metadata?.appName as string | undefined)
        || integration.accountName
        || packageName
        || 'Google Play';
      if (!packageName) {
        throw new BadRequestError('Google Play notification did not include a package name');
      }

      if (configuredPackageName && packageName !== configuredPackageName) {
        throw new BadRequestError('Google Play notification package name does not match the connected app');
      }

      const { subscriptionNotification, oneTimeProductNotification, voidedPurchaseNotification } = parsedNotification.notification;
      if (['purchase', 'renewal', 'refund'].includes(eventType)) {
        const purchaseToken = normalizeOptionalText(
          voidedPurchaseNotification?.purchaseToken ?? subscriptionNotification?.purchaseToken ?? oneTimeProductNotification?.purchaseToken,
          4096,
        );
        const subscriptionId = normalizeOptionalText(subscriptionNotification?.subscriptionId);
        const productId = subscriptionId ?? normalizeOptionalText(oneTimeProductNotification?.sku);
        let verification: Record<string, unknown> = {};
        if (!voidedPurchaseNotification && purchaseToken) {
          if (subscriptionId) {
            verification = await this.verifySubscriptionPurchase({ credentials, packageName, subscriptionId, purchaseToken });
          } else if (productId) {
            verification = await this.verifyOneTimePurchase({ credentials, packageName, productId, purchaseToken });
          }
        }
        const orderId = normalizeOptionalText(voidedPurchaseNotification?.orderId ?? verification.orderId as string | undefined);
        if (orderId && verification.purchaseType !== 0) {
          const persist = await this.ingestOrder({
            userId: integration.userId,
            workspaceId: integration.workspaceId,
            paymentIntegrationId: integration.id,
            appName,
            packageName,
            credentials,
            orderId,
            purchaseToken,
            verification,
            subscription: Boolean(subscriptionNotification || voidedPurchaseNotification?.productType === 1),
            productId,
            productLabel: productId ? productCatalog[productId]?.label : null,
          });
          return { eventType, persist };
        }
      }
      return { eventType };
    });
  }
}

export const googlePlayPaymentService = new GooglePlayPaymentService();
