import { redactShopifyCustomerTx } from './shopifyCompliance';
import { lockOpenWorkspace } from '../../../lib/workspaceLock';
import { authoritativeShopifyPurchase, findShopifyPurchases, findShopifyRedactionKinds, shopifyId, shopifyOrderKey, shopifyRedactionKey } from './shopifyOrderIdentity';
import { lockPaymentConnection, paymentConnectionBefore, type PaymentConnection } from './paymentConnectionGeneration';
import { claimPaymentWebhook, failPaymentWebhookClaim, persistClaimedPaymentWebhook } from './paymentWebhookProcessing';
import { requireProviderRows, visitProviderPage } from '../../../lib/providerPagination';
import { getProviderSignal, withProviderRetry } from '../../../lib/providerRequests';
import { lockPayment, writeObservedRefund } from './paymentRefundState';
import { paymentReportingPayload } from '../events/reportingPayload';
import { storeOAuthState, matchesOAuthState } from '../../../utils/oauthState';
import { Prisma } from '../../../generated/prisma/client';
import { providerAxios as axios } from '../../../lib/providerRequests';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, ConflictError, NotFoundError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { identityResolutionService } from '../events/identityResolutionService';
import { paymentConnectionsService } from './paymentConnectionsService';
import { markPaymentSyncComplete } from './paymentCoverage';
import { reportProviderSyncCompleted } from '../workspace/subscriptionAccess';
import { paymentIntegrationWhere, type PaymentTenantScope } from './paymentWorkspaceScope';
import {
  buildPaymentWebhookUrl,
  createPaymentWebhookToken,
  normalizeOptionalText,
  readMetadataRecord,
  requirePaymentCurrency,
  requirePaymentWebhookBaseUrl,
  toNullableJson,
} from './paymentUtils';
import type { PaymentConnectionsOverviewResponse } from './paymentTypes';
import { shouldProcessPaymentWebhook, skippedPaymentWebhookResponse } from './paymentWebhookSubscriptionAccess';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { exchangeShopifyCode, getShopifyAccessToken, shopifyTokenColumns } from './shopifyAccessToken';
import { scheduleDisconnectPurge } from '../lifecycle/deletionLedger';
import { findProviderPolicy } from '../lifecycle/retentionPolicies';
import {
  buildShopifyAuthorizationUrl,
  getShopifyApiVersion,
  normalizeShopifyShopDomain,
  parseShopifyJson,
  parseShopifyResponse,
  readShopifyClientSecret,
  requireShopifyAppConfig,
  resolvePrimaryShopifyLineItem,
  resolveShopifyOrderAttributionTouch,
  resolveShopifyCustomerEmail,
  resolveShopifyCustomerId,
  resolveShopifyCustomerName,
  resolveShopifyCustomerPhone,
  resolveShopifyOrderAmount,
  resolveShopifyOrderCurrency,
  resolveShopifyOrderExternalId,
  resolveShopifyOrderOccurredAt,
  resolveShopifyRefundAmount,
  resolveShopifyRefundState,
  resolveShopifyRefundCurrency,
  resolveShopifyRefundExternalId,
  resolveShopifyRefundOccurredAt,
  SHOPIFY_PROVIDER,
  SHOPIFY_PROVIDER_DB,
  SHOPIFY_WEBHOOK_TOPICS,
  verifyShopifyOAuthHmac,
  verifyShopifyWebhookHmac,
  type ShopifyOAuthInput,
  type ShopifyOrder,
  type ShopifyRefund,
  type ShopifyShop,
} from './shopifyPaymentUtils';

type ShopifyStartInput = {
  shop: string;
  redirectUri: string;
};

type ShopifyWebhookInput = {
  rawBody?: string;
  body?: unknown;
  signature: string;
  topic?: string;
  webhookId?: string;
  shopDomain?: string;
  generation?: string;
};

const SHOPIFY_HISTORY_SYNC_DAYS = 365;
const SHOPIFY_RECENT_SYNC_DAYS = 7;
const WEBHOOK_PROCESSING_RECLAIM_MS = 10 * 60 * 1000;
const SHOPIFY_GROSS_REVENUE_STATUSES = new Set(['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED']);

const SHOPIFY_AUTHORIZATION_TTL_MS = 15 * 60 * 1000;
const clearPendingAuthorization = {
  pendingAuthorization: null, pendingShopDomain: null, pendingExpiresAt: null, pendingClaimed: false,
};

/** The store name stays, because Shopify's later deletion request names the store. */
const disconnectedShopifyIntegration = {
  ...clearPendingAuthorization, generation: { increment: 1 },
  status: 'DISCONNECTED' as const, encryptedApiKey: null, encryptedRefreshToken: null, tokenExpiresAt: null, encryptedWebhookSecret: null,
  webhookEndpointId: null, connectedAt: null, lastSyncedAt: null, reconnectRequiredAt: null,
};

type PaymentWriteTransaction = Prisma.TransactionClient;

function toIsoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function buildAdminApiUrl(shopDomain: string, pathname: string) {
  return `https://${shopDomain}/admin/api/${getShopifyApiVersion()}${pathname}`;
}

function buildHeaders(accessToken: string) {
  return {
    'Content-Type': 'application/json',
    'X-Shopify-Access-Token': accessToken,
  };
}

function readWebhookIds(metadata: unknown) {
  const value = readMetadataRecord(metadata)?.webhookIds;
  return Array.isArray(value) ? value.map((item) => normalizeOptionalText(String(item), 191)).filter((item): item is string => Boolean(item)) : [];
}

function parseNextPageInfo(linkHeader: unknown) {
  const link = Array.isArray(linkHeader) ? linkHeader.join(',') : typeof linkHeader === 'string' ? linkHeader : '';
  const nextLink = link.split(',').find((part) => /rel="next"/.test(part));
  const match = nextLink?.match(/[?&]page_info=([^&>]+)/);
  if (nextLink && !match?.[1]) throw new Error('Shopify returned malformed pagination');
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

function parseWebhookJson(value: string) {
  try {
    const payload = parseShopifyJson(value);
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return payload as Record<string, unknown>;
    }
  } catch {
    throw new BadRequestError('Shopify webhook payload must be valid JSON');
  }

  throw new BadRequestError('Shopify webhook payload must be a JSON object');
}

function parseWebhookPayload(input: ShopifyWebhookInput) {
  if (typeof input.rawBody === 'string') {
    return parseWebhookJson(input.rawBody);
  }

  if (typeof input.body === 'string') {
    return parseWebhookJson(input.body);
  }

  if (input.body && typeof input.body === 'object' && !Array.isArray(input.body)) {
    return input.body as Record<string, unknown>;
  }

  throw new BadRequestError('Shopify webhook payload is missing');
}

function buildWebhookExternalEventId(input: { topic: string; webhookId?: string; payload: Record<string, unknown> }) {
  const webhookId = normalizeOptionalText(input.webhookId, 191);
  if (webhookId) {
    return webhookId;
  }

  const payloadId = input.payload.id === null || input.payload.id === undefined
    ? null
    : normalizeOptionalText(String(input.payload.id), 160);

  return normalizeOptionalText(payloadId ? `${input.topic}:${payloadId}` : `${input.topic}:${Date.now()}`, 191)!;
}

function normalizeShopifyFinancialStatus(order: ShopifyOrder): 'PAID' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'VOIDED' | 'FAILED' | 'UNKNOWN' {
  const financialStatus = normalizeOptionalText(order.financial_status || null, 80)?.toLowerCase();
  switch (financialStatus) {
    case 'paid':
      return 'PAID';
    case 'partially_refunded':
      return 'PARTIALLY_REFUNDED';
    case 'refunded':
      return 'REFUNDED';
    case 'voided':
      return 'VOIDED';
    case 'pending':
    case 'authorized':
    case 'partially_paid':
      return 'UNKNOWN';
    case 'expired':
    case 'unpaid':
      return 'FAILED';
    default:
      return 'UNKNOWN';
  }
}

function hasShopifyGrossRevenue(order: ShopifyOrder) {
  return SHOPIFY_GROSS_REVENUE_STATUSES.has(normalizeShopifyFinancialStatus(order));
}

function resolveWebhookRawBody(input: ShopifyWebhookInput) {
  if (typeof input.rawBody === 'string') {
    return input.rawBody;
  }

  throw new BadRequestError('Shopify webhook raw body is unavailable');
}

function normalizeShopifyWebhookDomain(value: string | null | undefined, message: string) {
  const domain = normalizeOptionalText(value, 255);
  if (!domain) {
    throw new BadRequestError(message);
  }

  try {
    return normalizeShopifyShopDomain(domain);
  } catch {
    throw new BadRequestError(message);
  }
}

function assertWebhookShopMatchesIntegration(integration: {
  id: string;
  workspaceId: string;
  externalAccountId?: string | null;
  metadata?: unknown;
}, shopDomain: string | null | undefined) {
  const webhookShopDomain = normalizeShopifyWebhookDomain(shopDomain, 'Shopify webhook shop domain is required');
  const metadata = readMetadataRecord(integration.metadata);
  const expectedShopDomain = normalizeShopifyWebhookDomain(
    integration.externalAccountId || (metadata?.shopDomain as string | undefined),
    'Connected Shopify store is unavailable',
  );

  if (webhookShopDomain !== expectedShopDomain) {
    logger.warn('shopify_payment_webhook_shop_mismatch', {
      paymentIntegrationId: integration.id,
      workspaceId: integration.workspaceId,
      webhookShopDomain,
      expectedShopDomain,
    });
    throw new BadRequestError('Shopify webhook shop domain does not match the connected store');
  }

  return expectedShopDomain;
}

export class ShopifyPaymentService {
  async getOverview(scope: PaymentTenantScope): Promise<PaymentConnectionsOverviewResponse> {
    return paymentConnectionsService.getOverview(scope);
  }

  async startOAuth(scope: PaymentTenantScope, input: ShopifyStartInput) {
    requirePaymentWebhookBaseUrl();
    const { clientId } = requireShopifyAppConfig();
    const shopDomain = normalizeShopifyShopDomain(input.shop);
    const redirectUri = normalizeOptionalText(input.redirectUri, 2000);
    if (!redirectUri) {
      throw new BadRequestError('Shopify redirect URI is required');
    }

    const pendingState = createPaymentWebhookToken();
    const pending = {
      pendingAuthorization: storeOAuthState(pendingState),
      pendingShopDomain: shopDomain,
      pendingExpiresAt: new Date(Date.now() + SHOPIFY_AUTHORIZATION_TTL_MS),
      pendingClaimed: false,
    };

    await prisma.$transaction(async (tx) => {
      if (!await lockOpenWorkspace(tx, scope.workspaceId)) throw new ConflictError('Workspace is closed');
      await tx.paymentIntegration.upsert({
        where: paymentIntegrationWhere(scope, SHOPIFY_PROVIDER_DB),
        update: pending,
        create: { userId: scope.userId, workspaceId: scope.workspaceId, provider: SHOPIFY_PROVIDER_DB, ...pending },
      });
    });

    return {
      mode: 'oauth' as const,
      authUrl: buildShopifyAuthorizationUrl({
        shopDomain,
        clientId,
        redirectUri,
        state: pendingState,
      }),
      state: pendingState,
    };
  }

  private async fetchShop(shopDomain: string, accessToken: string) {
    const response = await axios.get<{ shop?: ShopifyShop }>(buildAdminApiUrl(shopDomain, '/shop.json'), {
      headers: buildHeaders(accessToken),
    });

    return response.data.shop || {};
  }

  private async deleteRegisteredWebhooks(input: { shopDomain: string; accessToken: string; webhookIds: string[]; paymentIntegrationId?: string }) {
    for (const webhookId of input.webhookIds) {
      try {
        await axios.delete(buildAdminApiUrl(input.shopDomain, `/webhooks/${webhookId}.json`), {
          headers: buildHeaders(input.accessToken),
        });
      } catch (error) {
        logger.warn('shopify_payment_webhook_delete_failed', {
          paymentIntegrationId: input.paymentIntegrationId,
          shopDomain: input.shopDomain,
          webhookId,
          error,
        });
      }
    }
  }

  private async registerWebhooks(input: { paymentIntegrationId: string; shopDomain: string; accessToken: string; generation: string }, webhookIds: string[]) {
    const address = buildPaymentWebhookUrl(`/api/ad-pulse/payments/shopify/webhook/${input.paymentIntegrationId}`, {
      generation: input.generation,
    });

    for (const topic of SHOPIFY_WEBHOOK_TOPICS) {
      const response = await axios.post<{ webhook?: { id?: string | number | null } }>(buildAdminApiUrl(input.shopDomain, '/webhooks.json'), {
        webhook: { topic, address, format: 'json' },
      }, {
        headers: buildHeaders(input.accessToken),
      });
      const webhookId = normalizeOptionalText(String(response.data.webhook?.id ?? ''), 191);
      if (!webhookId) throw new BadRequestError('Shopify did not return a webhook ID');
      webhookIds.push(webhookId);
    }
  }

  async completeOAuth(scope: PaymentTenantScope, input: ShopifyOAuthInput) {
    const { clientSecret } = requireShopifyAppConfig();
    const shopDomain = normalizeShopifyShopDomain(input.shop);
    verifyShopifyOAuthHmac(input, clientSecret);

    const previous = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, SHOPIFY_PROVIDER_DB),
    });
    if (!previous || !matchesOAuthState(previous.pendingAuthorization, input.state) || previous.pendingShopDomain !== shopDomain) {
      throw new BadRequestError('Invalid Shopify connection state');
    }
    const previousMetadata = readMetadataRecord(previous.metadata);
    if ((previous.externalAccountId && previous.externalAccountId !== shopDomain) || previousMetadata?.bindingNeedsReview) {
      throw new ConflictError('Disconnect Shopify and delete the previous store data in Settings before connecting a different store.');
    }
    const attempt = {
      id: previous.id,
      workspaceId: scope.workspaceId,
      generation: previous.generation,
      pendingAuthorization: previous.pendingAuthorization,
      pendingShopDomain: shopDomain,
      pendingExpiresAt: { gt: new Date() },
    };
    const claimed = await prisma.paymentIntegration.updateMany({
      where: { ...attempt, pendingClaimed: false }, data: { pendingClaimed: true },
    });
    if (!claimed.count) throw new BadRequestError('Shopify authorization expired or was superseded');

    const webhookIds: string[] = [];
    let accessToken: string | undefined;
    try {
      const tokenResult = await exchangeShopifyCode(shopDomain, input.code);
      accessToken = tokenResult.accessToken;
      const shop = await this.fetchShop(shopDomain, accessToken);
      const now = new Date();
      const connectedMetadata = {
        shopDomain,
        shopId: normalizeOptionalText(String(shop.id ?? ''), 191),
        shopName: normalizeOptionalText(shop.name || null),
        myshopifyDomain: normalizeOptionalText(shop.myshopify_domain || shopDomain),
        primaryDomain: normalizeOptionalText(shop.domain || null),
        currency: normalizeOptionalText(shop.currency || null, 10),
        scope: tokenResult.scope,
        apiVersion: getShopifyApiVersion(),
      };
      // Each attempt has its own address, including attempts that expect the same next generation.
      // This also lets us remove only the registrations created by a failed attempt.
      const webhookGeneration = createPaymentWebhookToken();
      const registration = { paymentIntegrationId: previous.id, shopDomain, accessToken, generation: webhookGeneration };
      await this.registerWebhooks(registration, webhookIds);
      const promoted = await prisma.paymentIntegration.updateMany({
        where: { ...attempt, pendingExpiresAt: { gt: new Date() }, pendingClaimed: true },
        data: {
          ...clearPendingAuthorization,
          generation: { increment: 1 },
          status: 'CONNECTED',
          externalAccountId: shopDomain,
          accountName: connectedMetadata.shopName || shopDomain,
          ...shopifyTokenColumns(tokenResult),
          encryptedWebhookSecret: tokenEncryptionService.encrypt(clientSecret),
          webhookEndpointId: webhookIds.join(','),
          connectedAt: previous.connectedAt || now,
          lastSyncedAt: null,
          reconnectRequiredAt: null,
          metadata: toNullableJson({ ...connectedMetadata, webhookIds, webhookGeneration }),
        },
      });
      if (!promoted.count) throw new BadRequestError('Shopify authorization expired or was superseded');
    } catch (error) {
      await prisma.paymentIntegration.updateMany({
        where: { ...attempt, pendingExpiresAt: undefined, pendingClaimed: true }, data: clearPendingAuthorization,
      });
      if (accessToken) await this.deleteRegisteredWebhooks({ paymentIntegrationId: previous.id, shopDomain, accessToken, webhookIds });
      throw error;
    }

    await this.deleteRegisteredWebhooks({
      paymentIntegrationId: previous.id, shopDomain, accessToken: accessToken!, webhookIds: readWebhookIds(previous.metadata),
    });

    try {
      await this.syncPayments(scope, SHOPIFY_RECENT_SYNC_DAYS, previous.generation + 1);
    } catch (error) {
      logger.warn('shopify_payment_initial_sync_failed', { workspaceId: scope.workspaceId, paymentIntegrationId: previous.id, error });
    }

    return this.getOverview(scope);
  }

  private async requireConnectedIntegration(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, SHOPIFY_PROVIDER_DB),
    });

    if (!integration || !integration.encryptedApiKey) {
      throw new NotFoundError('Connect Shopify before syncing payments');
    }

    if (integration.status === 'DISCONNECTED') {
      throw new BadRequestError('Reconnect Shopify before syncing payments');
    }

    return integration;
  }

  async disconnect(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, SHOPIFY_PROVIDER_DB),
    });

    if (!integration) {
      return this.getOverview(scope);
    }

    const disconnected = await prisma.$transaction(async (tx) => {
      const result = await tx.paymentIntegration.updateMany({
        where: { id: integration.id, generation: integration.generation },
        data: disconnectedShopifyIntegration,
      });
      if (result.count && integration.externalAccountId) {
        await scheduleDisconnectPurge(tx, scope.workspaceId, findProviderPolicy(SHOPIFY_PROVIDER));
      }
      return result.count > 0;
    });

    const accessToken = tokenEncryptionService.decrypt(integration.encryptedApiKey);
    if (disconnected && accessToken && integration.externalAccountId) {
      await this.deleteRegisteredWebhooks({
        paymentIntegrationId: integration.id, shopDomain: integration.externalAccountId, accessToken,
        webhookIds: readWebhookIds(integration.metadata),
      });
    }

    return this.getOverview(scope);
  }

  private async *listOrderPages(input: { shopDomain: string; connection: PaymentConnection; days?: number }) {
    const seen = new Set<string>();
    let pageInfo: string | null = null;
    const updatedAtMin = typeof input.days === 'number'
      ? new Date(Date.now() - input.days * 24 * 60 * 60 * 1000).toISOString()
      : undefined;

    do {
      visitProviderPage(seen, pageInfo ?? '');
      // A long history can take longer than one token lives.
      const accessToken = await getShopifyAccessToken(input.connection.id, input.shopDomain, getProviderSignal(), input.connection.generation);
      const response = await withProviderRetry(() => axios.get<{ orders?: ShopifyOrder[] }>(buildAdminApiUrl(input.shopDomain, '/orders.json'), {
        headers: buildHeaders(accessToken),
        transformResponse: [parseShopifyResponse],
        params: pageInfo
          ? { limit: 250, page_info: pageInfo }
          : {
              limit: 250,
              status: 'any',
              financial_status: 'any',
              ...(updatedAtMin ? { updated_at_min: updatedAtMin } : {}),
            },
      }));

      const orders = response.data?.orders;
      requireProviderRows(orders);
      pageInfo = parseNextPageInfo(response.headers?.link);
      yield orders!;
    } while (pageInfo);
  }

  private async loadOrder(input: { shopDomain: string; accessToken: string; orderId: string | number }) {
    const response = await axios.get<{ order?: ShopifyOrder }>(buildAdminApiUrl(input.shopDomain, `/orders/${input.orderId}.json`), {
      headers: buildHeaders(input.accessToken),
      transformResponse: [parseShopifyResponse],
    });

    return response.data.order || null;
  }

  private async upsertPaymentRecordTx(tx: PaymentWriteTransaction, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    shopDomain: string;
    accountName: string;
    order: ShopifyOrder;
  }) {
    const externalPaymentId = shopifyId(resolveShopifyOrderExternalId(input.order), 'Order');
    if (input.order.test || !externalPaymentId) return null;

    await lockPayment(tx, input.paymentIntegrationId, externalPaymentId);
    const customerEmail = resolveShopifyCustomerEmail(input.order);
    const customerPhone = resolveShopifyCustomerPhone(input.order);
    const shopifyCustomerId = shopifyId(resolveShopifyCustomerId(input.order), 'Customer');
    const orderKey = { ...input, orderId: externalPaymentId };
    const markers = await findShopifyRedactionKinds(tx, orderKey, shopifyCustomerId,
      [customerEmail, input.order.customer?.email], [customerPhone, input.order.customer?.phone]);
    const redacted = markers.size > 0;
    if (redacted) {
      const previous = await tx.paymentRecord.findUnique({
        where: { paymentIntegrationId_externalPaymentId: { paymentIntegrationId: input.paymentIntegrationId, externalPaymentId } },
        select: { shopifyRedactedAt: true, externalCustomerId: true },
      });
      // Only a contact-only erasure can acquire a customer ID from a later observation.
      // An explicitly listed order or a shared internal profile does not identify a new subject.
      const byContact = markers.has('email') || markers.has('phone') || markers.has('contact_order');
      const resolvedCustomer = byContact ? shopifyCustomerId ?? shopifyId(previous?.externalCustomerId, 'Customer') : null;
      const promote = resolvedCustomer && !markers.has('customer');
      // Refund webhooks can write before a charge or purchase exists.
      if (promote || !markers.has('order')
        || (!previous?.shopifyRedactedAt && (previous || (await findShopifyPurchases(tx, orderKey)).length))) {
        await redactShopifyCustomerTx(tx, { id: input.paymentIntegrationId, workspaceId: input.workspaceId,
          userId: input.userId, externalAccountId: input.shopDomain },
        input.shopDomain, { orders_to_redact: [externalPaymentId], ...(promote ? { customer: { id: resolvedCustomer } } : {}) }, !promote);
      }
      const orderMarkers = [
        ...(!markers.has('order') ? [shopifyRedactionKey(input.workspaceId, input.shopDomain, 'order', externalPaymentId)] : []),
        ...(byContact && !resolvedCustomer && !markers.has('contact_order')
          ? [shopifyRedactionKey(input.workspaceId, input.shopDomain, 'contact_order', externalPaymentId)] : []),
      ];
      if (orderMarkers.length) {
        await tx.shopifyRedaction.createMany({
          data: orderMarkers.map((key) => ({ workspaceId: input.workspaceId, shopDomain: input.shopDomain, ...key })),
          skipDuplicates: true,
        });
      }
      if (resolvedCustomer && markers.has('contact_order')) {
        await tx.shopifyRedaction.deleteMany({ where: {
          workspaceId: input.workspaceId, shopDomain: input.shopDomain,
          ...shopifyRedactionKey(input.workspaceId, input.shopDomain, 'contact_order', externalPaymentId),
        } });
      }
    }
    const amount = resolveShopifyOrderAmount(input.order);
    if (!amount?.gt(0) || !hasShopifyGrossRevenue(input.order)) return null;

    const currency = requirePaymentCurrency(resolveShopifyOrderCurrency(input.order), 'Shopify order currency is required');
    const occurredAt = resolveShopifyOrderOccurredAt(input.order);
    const customerName = resolveShopifyCustomerName(input.order);
    const normalizedFinancialStatus = normalizeShopifyFinancialStatus(input.order);
    const lineItem = resolvePrimaryShopifyLineItem(input.order);
    const productId = normalizeOptionalText(String(lineItem?.product_id ?? lineItem?.id ?? ''), 191);
    const productName = normalizeOptionalText(lineItem?.title || lineItem?.name || null);
    const priceId = normalizeOptionalText(String(lineItem?.variant_id ?? ''), 191);
    const priceName = normalizeOptionalText(lineItem?.variant_title || lineItem?.sku || null);
    const attributionTouch = redacted ? null : resolveShopifyOrderAttributionTouch(input.order);
    const paymentData = {
      paymentKind: 'one_time',
      amount,
      currency,
      occurredAt,
      externalCustomerId: redacted ? null : shopifyCustomerId,
      customerEmail: redacted ? null : customerEmail,
      customerName: redacted ? null : customerName,
      sourceType: 'store',
      sourceLabel: input.accountName,
      productId,
      productName: redacted ? null : productName,
      priceId,
      priceName: redacted ? null : priceName,
      metadata: redacted ? Prisma.DbNull : toNullableJson({
        shopDomain: input.shopDomain,
        orderName: normalizeOptionalText(input.order.name || null),
        orderNumber: normalizeOptionalText(String(input.order.order_number ?? ''), 191),
        financialStatus: normalizeOptionalText(input.order.financial_status || null),
        normalizedFinancialStatus,
        fulfillmentStatus: normalizeOptionalText(input.order.fulfillment_status || null),
        sourceName: normalizeOptionalText(input.order.source_name || null),
        landingSite: normalizeOptionalText(input.order.landing_site || null, 1000),
        referringSite: normalizeOptionalText(input.order.referring_site || null, 1000),
        tags: normalizeOptionalText(input.order.tags || null, 1000),
        phone: customerPhone,
      }),
      rawPayload: redacted ? Prisma.DbNull : toNullableJson(paymentReportingPayload(input.order)),
    };
    const paymentRecord = await tx.paymentRecord.upsert({
      where: {
        paymentIntegrationId_externalPaymentId: { paymentIntegrationId: input.paymentIntegrationId, externalPaymentId },
      },
      update: { ...paymentData, ...(redacted ? { personId: null } : {}) },
      create: {
        ...paymentData,
        userId: input.userId,
        workspaceId: input.workspaceId,
        paymentIntegrationId: input.paymentIntegrationId,
        provider: SHOPIFY_PROVIDER,
        externalPaymentId,
      },
    });

    if (redacted && !paymentRecord.shopifyRedactedAt) {
      await tx.paymentRecord.update({ where: { id: paymentRecord.id }, data: { shopifyRedactedAt: new Date() } });
    }
    const stableOrderKey = shopifyOrderKey(orderKey);
    const candidates = await findShopifyPurchases(tx, orderKey, paymentRecord.shopifyPurchaseId);
    const existing = authoritativeShopifyPurchase(candidates, paymentRecord.shopifyPurchaseId);
    if (redacted) {
      const accounting = { amount, currency, occurredAt };
      const purchase = existing
        ? await tx.adPulsePurchase.update({ where: { id: existing.id }, data: accounting })
        : await tx.adPulsePurchase.create({ data: {
            ...accounting, workspaceId: input.workspaceId, tenantId: input.userId,
            provider: SHOPIFY_PROVIDER_DB, purchaseKind: 'one_time', externalId: stableOrderKey,
            productId, planId: priceId,
            profileId: (await tx.adPulseIdentityProfile.create({ data: { workspaceId: input.workspaceId } })).id,
          } });
      await tx.paymentRecord.update({ where: { id: paymentRecord.id }, data: { shopifyPurchaseId: purchase.id } });
      return paymentRecord;
    }

    const purchase = await adPulseEventStoreService.recordPurchase({
      tenantId: input.userId,
      workspaceId: input.workspaceId,
      email: customerEmail,
      identitySource: stableOrderKey,
      externalIdentities: [
        { type: 'shopify_order_id', value: externalPaymentId },
        shopifyCustomerId ? { type: 'shopify_customer_id', value: shopifyCustomerId } : null,
        customerPhone ? { type: 'phone', value: customerPhone } : null,
      ].filter((item): item is { type: string; value: string } => Boolean(item)),
      provider: existing?.provider ?? SHOPIFY_PROVIDER_DB,
      purchaseKind: existing?.purchaseKind ?? 'one_time',
      externalId: externalPaymentId,
      storedExternalId: existing?.externalId ?? stableOrderKey,
      amount,
      currency,
      occurredAt,
      sourceApp: 'express',
      sourcePlatform: 'web',
      productId,
      planId: priceId,
      ...(attributionTouch ? { attributionTouch } : {}),
      metadata: {
        shopDomain: input.shopDomain,
        orderName: normalizeOptionalText(input.order.name || null),
        orderNumber: normalizeOptionalText(String(input.order.order_number ?? ''), 191),
        customerName,
        sourceType: 'store',
        sourceLabel: input.accountName,
      },
      rawPayload: paymentReportingPayload(input.order),
    }, tx);
    await tx.paymentRecord.update({ where: { id: paymentRecord.id }, data: { shopifyPurchaseId: purchase.id } });
    const resolvedPerson = await identityResolutionService.resolvePerson({
      projectId: input.userId,
      workspaceId: input.workspaceId,
      provider: SHOPIFY_PROVIDER,
      providerAccountId: input.shopDomain,
      providerUserId: shopifyCustomerId,
      externalId: stableOrderKey,
      matchProviderIdentityOnly: true,
      email: customerEmail,
      phone: customerPhone,
      displayName: customerName,
      identityConfidence: 'strong',
      rawPayload: { provider: SHOPIFY_PROVIDER, orderId: externalPaymentId },
      occurredAt,
      metadata: {
        shopDomain: input.shopDomain,
        orderName: normalizeOptionalText(input.order.name || null),
      },
    }, tx);

    await Promise.all([
      tx.paymentRecord.update({
        where: { id: paymentRecord.id },
        data: { personId: resolvedPerson.person.id },
      }),
      tx.paymentRefund.updateMany({
        where: {
          paymentIntegrationId: input.paymentIntegrationId,
          workspaceId: input.workspaceId,
          provider: SHOPIFY_PROVIDER,
          externalPaymentId,
        },
        data: {
          paymentRecordId: paymentRecord.id,
          personId: resolvedPerson.person.id,
        },
      }),
      purchase
        ? adPulseEventStoreService.linkPurchaseToPerson(input.workspaceId, purchase.id, resolvedPerson.person.id, tx)
        : Promise.resolve(null),
    ]);
    await identityResolutionService.recalculatePersonRevenue(input.userId, input.workspaceId, resolvedPerson.person.id, tx);

    return paymentRecord;
  }

  private async upsertRefundRecordTx(tx: PaymentWriteTransaction, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    shopDomain: string;
    order: ShopifyOrder | null;
    refund: ShopifyRefund;
  }) {
    const orderId = input.order ? shopifyId(resolveShopifyOrderExternalId(input.order), 'Order') || input.refund.order_id : input.refund.order_id;
    const externalRefundId = resolveShopifyRefundExternalId(input.refund, orderId);
    const externalPaymentId = shopifyId(orderId, 'Order');
    const amount = resolveShopifyRefundAmount(input.refund);

    if (input.order?.test || !externalRefundId || !input.refund.transactions?.length) return null;
    const state = resolveShopifyRefundState(input.refund);
    if (state === 'SETTLED' && !amount.gt(0)) return null;

    if (externalPaymentId) await lockPayment(tx, input.paymentIntegrationId, externalPaymentId);
    const paymentRecord = externalPaymentId
      ? await tx.paymentRecord.findFirst({
          where: {
            paymentIntegrationId: input.paymentIntegrationId,
            workspaceId: input.workspaceId,
            externalPaymentId,
          },
          select: { id: true, personId: true },
        })
      : null;

    const currency = requirePaymentCurrency(resolveShopifyRefundCurrency(input.refund, input.order), 'Shopify refund currency is required');

    const occurredAt = resolveShopifyRefundOccurredAt(input.refund);
    const orderUpdatedAt = new Date(input.order?.updated_at ?? '');
    const markers = externalPaymentId && await findShopifyRedactionKinds(
      tx, { ...input, orderId: externalPaymentId },
      input.order && shopifyId(resolveShopifyCustomerId(input.order), 'Customer'),
      input.order ? [resolveShopifyCustomerEmail(input.order), input.order.customer?.email] : [],
      input.order ? [resolveShopifyCustomerPhone(input.order), input.order.customer?.phone] : [],
    );
    const redacted = Boolean(markers && markers.size);
    await writeObservedRefund(tx, {
      userId: input.userId,
      workspaceId: input.workspaceId,
      paymentIntegrationId: input.paymentIntegrationId,
      paymentRecordId: paymentRecord?.id,
      personId: redacted ? null : paymentRecord?.personId,
      provider: SHOPIFY_PROVIDER,
      externalRefundId,
      externalPaymentId,
      amount,
      currency,
      occurredAt,
      state,
      stateObservedAt: Number.isFinite(orderUpdatedAt.getTime()) ? orderUpdatedAt : occurredAt,
      reason: null,
      metadata: redacted ? Prisma.DbNull : toNullableJson({ orderId: externalPaymentId, transactionIds: input.refund.transactions.map((transaction) => transaction.id).filter(Boolean) }),
      rawPayload: redacted ? Prisma.DbNull : toNullableJson(paymentReportingPayload(input.refund)),
    });

    if (paymentRecord?.personId) {
      await identityResolutionService.recalculatePersonRevenue(input.userId, input.workspaceId, paymentRecord.personId, tx);
    }

    return true;
  }

  private async syncOrder(connection: PaymentConnection, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    shopDomain: string;
    accountName: string;
    order: ShopifyOrder;
  }) {
    return prisma.$transaction(async (tx) => {
      if (!await lockPaymentConnection(tx, connection)) return null;
      getProviderSignal()?.throwIfAborted();
      return this.syncOrderTx(tx, input);
    });
  }

  private async syncOrderTx(tx: PaymentWriteTransaction, input: Parameters<ShopifyPaymentService['syncOrder']>[1]) {
    const paymentRecord = await this.upsertPaymentRecordTx(tx, input);
    let storedRefundCount = 0;

    for (const refund of input.order.refunds || []) {
      const refundRecord = await this.upsertRefundRecordTx(tx, {
        userId: input.userId,
        workspaceId: input.workspaceId,
        paymentIntegrationId: input.paymentIntegrationId,
        shopDomain: input.shopDomain,
        order: input.order,
        refund,
      });
      if (refundRecord) {
        storedRefundCount += 1;
      }
    }

    return {
      storedPaymentCount: paymentRecord ? 1 : 0,
      storedRefundCount,
    };
  }

  private async syncPayments(scope: PaymentTenantScope, days?: number, generation?: number) {
    const signal = getProviderSignal();
    const now = new Date();
    const integration = await this.requireConnectedIntegration(scope);
    if (generation !== undefined && integration.generation !== generation) throw new ConflictError('Shopify connection was superseded');
    const shopDomain = normalizeOptionalText((integration.externalAccountId || readMetadataRecord(integration.metadata)?.shopDomain) as string | undefined, 255);
    if (!shopDomain) {
      throw new BadRequestError('Reconnect Shopify before syncing payments');
    }

    let storedPaymentCount = 0;
    let storedRefundCount = 0;
    let dateFrom = Infinity;

    for await (const orders of this.listOrderPages({ shopDomain, connection: integration, days })) {
      for (const order of orders) {
        signal?.throwIfAborted();
        const result = await this.syncOrder(integration, {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          paymentIntegrationId: integration.id,
          shopDomain,
          accountName: integration.accountName || shopDomain,
          order,
        });
        if (!result) throw new ConflictError('Shopify connection was superseded');
        storedPaymentCount += result.storedPaymentCount;
        storedRefundCount += result.storedRefundCount;
        const occurredAt = resolveShopifyOrderOccurredAt(order).getTime();
        if (Number.isFinite(occurredAt)) dateFrom = Math.min(dateFrom, occurredAt);
      }
    }

    signal?.throwIfAborted();
    // The connection may have been removed while the sync was running.
    if (await markPaymentSyncComplete(integration, now, 'shopify')) await reportProviderSyncCompleted({ id: scope.workspaceId, ownerUserId: scope.userId }, 'shopify');

    return {
      dateFrom: toIsoDate(Number.isFinite(dateFrom) ? new Date(dateFrom) : days ? new Date(now.getTime() - days * 24 * 60 * 60 * 1000) : now),
      dateTo: toIsoDate(now),
      storedPaymentCount,
      storedRefundCount,
    };
  }

  async syncRecent(scope: PaymentTenantScope, days = SHOPIFY_RECENT_SYNC_DAYS) {
    return this.syncPayments(scope, days);
  }

  async syncAll(scope: PaymentTenantScope) {
    return this.syncPayments(scope, SHOPIFY_HISTORY_SYNC_DAYS);
  }

  async handleWebhook(integrationId: string, input: ShopifyWebhookInput) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: { id: integrationId },
    });

    if (!integration || String(integration.provider) !== SHOPIFY_PROVIDER_DB || !integration.encryptedWebhookSecret) {
      throw new NotFoundError('Shopify payment integration not found');
    }

    const webhookSecret = tokenEncryptionService.decrypt(integration.encryptedWebhookSecret) || readShopifyClientSecret();
    if (!webhookSecret) {
      throw new BadRequestError('Reconnect Shopify before processing payment webhooks');
    }

    const rawBody = resolveWebhookRawBody(input);
    verifyShopifyWebhookHmac(rawBody, input.signature, webhookSecret);
    const payload = parseWebhookPayload(input);
    const webhookGeneration = readMetadataRecord(integration.metadata)?.webhookGeneration;
    if (integration.status === 'DISCONNECTED' || (webhookGeneration ?? undefined) !== input.generation) {
      return { duplicate: false, received: true };
    }
    const startedAt = new Date();
    const topic = normalizeOptionalText((input.topic || payload.topic) as string | undefined, 120) || 'shopify/webhook';
    const shopDomain = assertWebhookShopMatchesIntegration(integration, input.shopDomain);
    const externalEventId = buildWebhookExternalEventId({ topic, webhookId: input.webhookId, payload });
    if (topic !== 'app/uninstalled' && !(await shouldProcessPaymentWebhook({
      paymentIntegrationId: integration.id,
      provider: SHOPIFY_PROVIDER_DB,
      userId: integration.userId,
      workspaceId: integration.workspaceId,
      externalEventId,
      eventType: topic,
    }))) {
      return skippedPaymentWebhookResponse(topic);
    }

    const claim = await claimPaymentWebhook(integration, externalEventId, topic, WEBHOOK_PROCESSING_RECLAIM_MS);
    if (!claim) return { duplicate: true, received: true };

    try {
      const refund = topic === 'refunds/create' ? payload as ShopifyRefund : null;
      let order: ShopifyOrder | null = topic === 'orders/paid' || topic === 'orders/updated' ? payload as ShopifyOrder : null;
      if (refund && integration.encryptedApiKey && shopDomain && refund.order_id) {
        try {
          const accessToken = await getShopifyAccessToken(integration.id, shopDomain, undefined, integration.generation);
          order = await this.loadOrder({ shopDomain, accessToken, orderId: refund.order_id });
        } catch (error) {
          logger.warn('shopify_payment_webhook_order_load_failed', { paymentIntegrationId: integration.id, orderId: refund.order_id, error });
        }
      }

      const scope = { userId: integration.userId, workspaceId: integration.workspaceId, paymentIntegrationId: integration.id };
      const shop = {
        shopDomain: shopDomain || integration.externalAccountId || 'shopify',
        accountName: integration.accountName || shopDomain || 'Shopify',
      };
      await persistClaimedPaymentWebhook(claim, 'PROCESSED', async (tx) => {
        if (topic === 'app/uninstalled') {
          await tx.paymentIntegration.update({ where: { id: integration.id }, data: disconnectedShopifyIntegration });
          await scheduleDisconnectPurge(tx, integration.workspaceId, findProviderPolicy(SHOPIFY_PROVIDER));
          return;
        }

        if (refund) {
          if (order) await this.upsertPaymentRecordTx(tx, { ...scope, ...shop, order });
          await this.upsertRefundRecordTx(tx, {
            ...scope,
            ...shop,
            order,
            refund: order?.refunds?.find((row) => String(row.id) === String(refund.id)) ?? refund,
          });
        } else if (order) {
          await this.syncOrderTx(tx, { ...scope, ...shop, order });
        }
        await tx.paymentIntegration.updateMany({
          where: paymentConnectionBefore(integration, startedAt),
          data: { status: 'CONNECTED', lastSyncedAt: startedAt, reconnectRequiredAt: null },
        });
      });
    } catch (error) {
      await failPaymentWebhookClaim(claim);
      throw error;
    }

    return { duplicate: false, received: true, eventType: topic };
  }
}

export const shopifyPaymentService = new ShopifyPaymentService();
