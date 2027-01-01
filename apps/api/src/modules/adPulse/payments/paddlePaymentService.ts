import { recordPaymentCoverage } from './paymentCoverage';
import { abandonPaymentConnection, beginPaymentConnection, lockPaymentConnection, paymentConnectionBefore, promotePaymentConnection, type PaymentConnection } from './paymentConnectionGeneration';
import { isSyntheticConnection } from '../syntheticData/syntheticData';
import { claimPaymentWebhook, failPaymentWebhookClaim, persistClaimedPaymentWebhook } from './paymentWebhookProcessing';
import { requireProviderRows, readProviderCursor, visitProviderPage } from '../../../lib/providerPagination';
import { getProviderSignal, withProviderRetry } from '../../../lib/providerRequests';
import { lockPayment, writeObservedRefund } from './paymentRefundState';
import { sameOriginProviderUrl } from '../../../lib/providerUrl';
import { paymentReportingPayload } from '../events/reportingPayload';
import { Prisma } from '../../../generated/prisma/client';
import { providerAxios as axios } from '../../../lib/providerRequests';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, ConflictError, NotFoundError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { identityResolutionService } from '../events/identityResolutionService';
import { paymentConnectionsService } from './paymentConnectionsService';
import {
  requirePaymentCurrency,
  requirePaymentWebhookBaseUrl,
  toNullableJson,
} from './paymentUtils';
import type { PaymentConnectionsOverviewResponse } from './paymentTypes';
import { shouldProcessPaymentWebhook, skippedPaymentWebhookResponse } from './paymentWebhookSubscriptionAccess';
import { reportProviderSyncCompleted } from '../workspace/subscriptionAccess';
import type { PaymentTenantScope } from './paymentWorkspaceScope';
import { paymentIntegrationWhere } from './paymentWorkspaceScope';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import {
  getPaddleApiBaseUrl,
  isPaidPaddleTransaction,
  normalizePaddleCredentials,
  PADDLE_PROVIDER,
  PADDLE_PROVIDER_DB,
  PADDLE_RECENT_SYNC_DAYS,
  resolvePaddleAdjustmentAmount,
  resolvePaddleAdjustmentOccurredAt,
  resolvePaddleCustomerEmail,
  resolvePaddleCustomerId,
  resolvePaddleCustomerName,
  resolvePaddleLineItemContext,
  resolvePaddlePaymentKind,
  paddleRefundState,
  readPaddleCashAction,
  settlePaddleDisputes,
  resolvePaddleTransactionAmount,
  resolvePaddleTransactionOccurredAt,
  verifyPaddleWebhookSignature,
  type PaddleAdjustment,
  type PaddleConnectInput,
  type PaddleCredentials,
  type PaddleEnvironment,
  type PaddleListResponse,
  type PaddleTransaction,
} from './paddlePaymentUtils';

type PaddleIntegration = NonNullable<Awaited<ReturnType<typeof prisma.paymentIntegration.findUnique>>>;
type PaddleWebhookEvent = {
  event_id?: string;
  occurred_at?: string;
  id?: string;
  event_type?: string;
  type?: string;
  data?: unknown;
};

const WEBHOOK_PROCESSING_RECLAIM_MS = 5 * 60 * 1000;

function toIsoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function readRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readMetadata(value: unknown) {
  return readRecord(value) || {};
}

function normalizeOptionalText(value: string | null | undefined, maxLength = 255) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function parseWebhookJson(rawBody: string) {
  try {
    const payload = JSON.parse(rawBody);
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return payload as PaddleWebhookEvent;
    }
  } catch {
    throw new BadRequestError('Paddle webhook payload must be valid JSON');
  }

  throw new BadRequestError('Paddle webhook payload must be a JSON object');
}

function resolvePaddleEnvironment(metadata: unknown): PaddleEnvironment {
  return readMetadata(metadata).environment === 'sandbox' ? 'sandbox' : 'production';
}

function buildPaddleRequestUrl(credentials: PaddleCredentials, pathnameOrUrl: string) {
  const url = sameOriginProviderUrl(pathnameOrUrl, getPaddleApiBaseUrl(credentials.environment));
  if (!url) throw new Error('Invalid Paddle API URL');
  return url;
}

function isWithinSyncWindow(occurredAt: Date, fromDate: Date | null) {
  return !fromDate || occurredAt.getTime() >= fromDate.getTime();
}

export class PaddlePaymentService {
  async getOverview(scope: PaymentTenantScope): Promise<PaymentConnectionsOverviewResponse> {
    return paymentConnectionsService.getOverview(scope);
  }

  private async paddleGet<T extends PaddleListResponse<unknown>>(
    credentials: PaddleCredentials,
    pathnameOrUrl: string,
    params?: Record<string, string | number | undefined>,
  ): Promise<T> {
    const response = await withProviderRetry(() => axios.get<T>(buildPaddleRequestUrl(credentials, pathnameOrUrl), {
      maxRedirects: 0,
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        'Content-Type': 'application/json',
      },
      ...(params ? { params } : {}),
    }));

    return response.data;
  }

  private async *listPaddlePages<T>(
    credentials: PaddleCredentials,
    pathname: string,
    params?: Record<string, string | number | undefined>,
  ) {
    const seen = new Set<string>();
    let nextUrl: string | null = null;
    let nextCursor: string | null = null;

    while (true) {
      visitProviderPage(seen, nextUrl || nextCursor || '');
      const data: PaddleListResponse<T> = await this.paddleGet<PaddleListResponse<T>>(
        credentials,
        nextUrl || pathname,
        nextUrl ? undefined : { ...params, ...(nextCursor ? { after: nextCursor } : {}) },
      );
      requireProviderRows(data?.data);
      const items = data.data!;

      const pagination: NonNullable<PaddleListResponse<T>['meta']>['pagination'] = data.meta?.pagination;
      if (pagination?.has_more === false) {
        yield items;
        return;
      }

      const nextPage = readProviderCursor(pagination?.next);
      if (pagination?.has_more !== true || !nextPage) throw new Error('Paddle returned malformed pagination');
      yield items;
      const isNextUrl = /^https?:\/\//i.test(nextPage) || nextPage.startsWith('/');
      nextUrl = isNextUrl ? nextPage : null;
      nextCursor = nextUrl ? null : nextPage;
    }
  }

  private listTransactions(credentials: PaddleCredentials, perPage = 100) {
    return this.listPaddlePages<PaddleTransaction>(credentials, '/transactions', { per_page: perPage });
  }

  private listAdjustments(credentials: PaddleCredentials, perPage = 100) {
    return this.listPaddlePages<PaddleAdjustment>(credentials, '/adjustments', { per_page: perPage });
  }

  private buildCredentials(integration: PaddleIntegration): PaddleCredentials {
    const apiKey = tokenEncryptionService.decrypt(integration.encryptedApiKey);
    if (!apiKey) {
      throw new BadRequestError('Reconnect Paddle before syncing payments');
    }

    return {
      apiKey,
      environment: resolvePaddleEnvironment(integration.metadata),
    };
  }

  private async requireConnectedIntegration(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, PADDLE_PROVIDER_DB),
    });

    if (isSyntheticConnection(integration)) {
      throw new BadRequestError('Synthetic payment integrations use saved demo data');
    }

    if (!integration || !integration.encryptedApiKey) {
      throw new NotFoundError('Connect Paddle before syncing payments');
    }

    if (integration.status === 'DISCONNECTED') {
      throw new BadRequestError('Reconnect Paddle before syncing payments');
    }

    return integration;
  }

  private async upsertPaymentRecord(scope: PaymentTenantScope, connection: PaymentConnection, transaction: PaddleTransaction) {
    return prisma.$transaction(async (tx) => {
      if (!await lockPaymentConnection(tx, connection)) throw new ConflictError('Paddle connection was superseded');
      getProviderSignal()?.throwIfAborted();
      return this.upsertPaymentRecordTx(tx, scope, connection.id, transaction);
    });
  }

  private async upsertPaymentRecordTx(tx: Prisma.TransactionClient, scope: PaymentTenantScope, paymentIntegrationId: string, transaction: PaddleTransaction) {
    const externalPaymentId = normalizeOptionalText(transaction.id || null, 191);
    const amount = resolvePaddleTransactionAmount(transaction);
    if (!externalPaymentId || !amount?.gt(0) || !isPaidPaddleTransaction(transaction)) {
      return null;
    }

    const lineItem = resolvePaddleLineItemContext(transaction);
    const currency = requirePaymentCurrency(transaction.currency_code || null, 'Paddle transaction currency is required');
    const occurredAt = resolvePaddleTransactionOccurredAt(transaction);
    const externalCustomerId = resolvePaddleCustomerId(transaction);
    const customerEmail = resolvePaddleCustomerEmail(transaction);
    const customerName = resolvePaddleCustomerName(transaction);
    const subscriptionId = normalizeOptionalText(transaction.subscription_id || null, 191);
    const invoiceId = normalizeOptionalText(transaction.invoice_id || null, 191);
    const paymentKind = resolvePaddlePaymentKind(transaction);
    const sourceLabel = lineItem.productName || lineItem.priceName || 'Paddle transaction';

    await lockPayment(tx, paymentIntegrationId, externalPaymentId);
    const paymentRecord = await tx.paymentRecord.upsert({
      where: {
        paymentIntegrationId_externalPaymentId: {
          paymentIntegrationId,
          externalPaymentId,
        },
      },
      update: {
        paymentKind,
        amount,
        currency,
        occurredAt,
        externalCustomerId,
        customerEmail,
        customerName,
        sourceType: 'paddle_transaction',
        sourceLabel,
        productId: lineItem.productId,
        productName: lineItem.productName,
        priceId: lineItem.priceId,
        priceName: lineItem.priceName,
        subscriptionId,
        invoiceId,
        metadata: toNullableJson({
          status: normalizeOptionalText(transaction.status || null, 80),
          environmentProvider: PADDLE_PROVIDER,
        }),
        rawPayload: toNullableJson(paymentReportingPayload(transaction)),
      },
      create: {
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        paymentIntegrationId,
        provider: PADDLE_PROVIDER,
        paymentKind,
        externalPaymentId,
        amount,
        currency,
        occurredAt,
        externalCustomerId,
        customerEmail,
        customerName,
        sourceType: 'paddle_transaction',
        sourceLabel,
        productId: lineItem.productId,
        productName: lineItem.productName,
        priceId: lineItem.priceId,
        priceName: lineItem.priceName,
        subscriptionId,
        invoiceId,
        metadata: toNullableJson({
          status: normalizeOptionalText(transaction.status || null, 80),
          environmentProvider: PADDLE_PROVIDER,
        }),
        rawPayload: toNullableJson(paymentReportingPayload(transaction)),
      },
    });

    await tx.paymentRefund.updateMany({
      where: {
        workspaceId: scope.workspaceId,
        paymentIntegrationId,
        provider: PADDLE_PROVIDER,
        externalPaymentId,
        paymentRecordId: null,
      },
      data: {
        paymentRecordId: paymentRecord.id,
      },
    });

    const adPulsePurchase = await adPulseEventStoreService.recordPurchase({
      tenantId: scope.userId,
      workspaceId: scope.workspaceId,
      email: customerEmail,
      externalIdentities: [
        { type: 'paddle_transaction_id', value: externalPaymentId },
        externalCustomerId ? { type: 'paddle_customer_id', value: externalCustomerId } : null,
        subscriptionId ? { type: 'paddle_subscription_id', value: subscriptionId } : null,
      ].filter((item): item is { type: string; value: string } => Boolean(item)),
      provider: PADDLE_PROVIDER_DB,
      purchaseKind: paymentKind,
      externalId: externalPaymentId,
      amount,
      currency,
      occurredAt,
      sourceApp: 'express',
      sourcePlatform: 'web',
      planId: lineItem.priceId || undefined,
      productId: lineItem.productId || undefined,
      metadata: {
        paddleTransactionId: externalPaymentId,
        paddleCustomerId: externalCustomerId,
        paddleSubscriptionId: subscriptionId,
        paddleInvoiceId: invoiceId,
        sourceLabel,
        customerName,
      },
      rawPayload: paymentReportingPayload(transaction),
    }, tx);

    const resolvedPerson = await identityResolutionService.resolvePerson({
      projectId: scope.userId,
      workspaceId: scope.workspaceId,
      provider: PADDLE_PROVIDER,
      providerAccountId: paymentIntegrationId,
      providerUserId: externalCustomerId,
      externalId: externalPaymentId,
      email: customerEmail,
      displayName: customerName,
      identityConfidence: externalCustomerId || customerEmail ? 'strong' : 'weak',
      rawPayload: paymentReportingPayload(transaction),
      occurredAt,
      metadata: {
        paddleSubscriptionId: subscriptionId,
        paddleInvoiceId: invoiceId,
      },
    }, tx);

    await Promise.all([
      tx.paymentRecord.update({
        where: { id: paymentRecord.id },
        data: { personId: resolvedPerson.person.id },
      }),
      tx.paymentRefund.updateMany({
        where: { workspaceId: scope.workspaceId, paymentIntegrationId, externalPaymentId },
        data: { paymentRecordId: paymentRecord.id, personId: resolvedPerson.person.id },
      }),
      adPulsePurchase
        ? adPulseEventStoreService.linkPurchaseToPerson(scope.workspaceId, adPulsePurchase.id, resolvedPerson.person.id, tx)
        : Promise.resolve(null),
    ]);
    await identityResolutionService.recalculatePersonRevenue(scope.userId, scope.workspaceId, resolvedPerson.person.id, tx);

    return paymentRecord;
  }

  private async upsertRefundRecord(
    scope: PaymentTenantScope, connection: PaymentConnection, adjustment: PaddleAdjustment, observedAt = new Date(),
  ) {
    return prisma.$transaction(async (tx) => {
      if (!await lockPaymentConnection(tx, connection)) throw new ConflictError('Paddle connection was superseded');
      getProviderSignal()?.throwIfAborted();
      return this.upsertRefundRecordTx(tx, scope, connection.id, adjustment, observedAt);
    });
  }

  private async upsertRefundRecordTx(
    tx: Prisma.TransactionClient,
    scope: PaymentTenantScope,
    paymentIntegrationId: string,
    adjustment: PaddleAdjustment,
    observedAt: Date,
  ) {
    const externalRefundId = normalizeOptionalText(adjustment.id || null, 191);
    const externalPaymentId = normalizeOptionalText(adjustment.transaction_id || null, 191);
    const amount = resolvePaddleAdjustmentAmount(adjustment)?.abs();
    const action = readPaddleCashAction(adjustment.action);
    if (!externalRefundId || !externalPaymentId || !action) return null;

    const currency = requirePaymentCurrency(adjustment.currency_code, 'Paddle adjustment currency is required');
    const providerTimestamp = new Date(adjustment.updated_at || '');
    const stateObservedAt = Number.isFinite(providerTimestamp.getTime()) ? providerTimestamp : observedAt;
    const isDispute = action !== 'refund';
    const state = paddleRefundState(adjustment.status);
    if (!amount?.gt(0) && state === 'SETTLED') throw new BadRequestError('Invalid Paddle refund amount');

    await lockPayment(tx, paymentIntegrationId, externalPaymentId);
    const payment = await tx.paymentRecord.findFirst({
      where: { workspaceId: scope.workspaceId, paymentIntegrationId, externalPaymentId },
      select: { id: true, personId: true },
    });
    await writeObservedRefund(tx, {
      ...scope,
      paymentIntegrationId,
      paymentRecordId: payment?.id,
      personId: payment?.personId,
      provider: PADDLE_PROVIDER,
      externalRefundId,
      externalPaymentId,
      amount: amount ?? 0,
      currency,
      occurredAt: resolvePaddleAdjustmentOccurredAt(adjustment),
      // A reversal is never money returned to the customer. It restates the chargeback below.
      state: action.endsWith('_reverse') ? 'CANCELED' : state,
      stateObservedAt,
      reason: isDispute ? action : normalizeOptionalText(adjustment.reason || adjustment.action || null, 255),
      metadata: toNullableJson({
        status: adjustment.status, action: adjustment.action, providerAmount: adjustment.totals?.total,
        ...(isDispute ? { providerReason: normalizeOptionalText(adjustment.reason, 255) } : {}),
      }),
      rawPayload: toNullableJson(paymentReportingPayload(adjustment)),
    });
    if (isDispute) await this.settleDisputes(tx, paymentIntegrationId, externalPaymentId);
    if (payment?.personId) {
      await identityResolutionService.recalculatePersonRevenue(scope.userId, scope.workspaceId, payment.personId, tx);
    }
    return true;
  }

  /** The caller holds the lock of the payment, so two events of one dispute cannot miss each other. */
  private async settleDisputes(tx: Prisma.TransactionClient, paymentIntegrationId: string, externalPaymentId: string) {
    const rows = await tx.paymentRefund.findMany({
      where: { paymentIntegrationId, externalPaymentId },
      select: { id: true, amount: true, currency: true, occurredAt: true, state: true, metadata: true },
    });
    const states = settlePaddleDisputes(rows);
    for (const { id, state } of rows) {
      const settled = states.get(id);
      if (settled && settled !== state) await tx.paymentRefund.update({ where: { id }, data: { state: settled } });
    }
  }

  /** Chargebacks were not imported before. One of a stored payment is taken in whatever its age, so old figures correct themselves. */
  private async isMissedDispute(connection: PaymentConnection, adjustment: PaddleAdjustment) {
    const action = readPaddleCashAction(adjustment.action);
    if (!action || action === 'refund' || !adjustment.id || !adjustment.transaction_id) return false;
    const [payments, stored] = await Promise.all([
      prisma.paymentRecord.count({ where: { paymentIntegrationId: connection.id, externalPaymentId: adjustment.transaction_id } }),
      prisma.paymentRefund.count({ where: { paymentIntegrationId: connection.id, externalRefundId: adjustment.id } }),
    ]);
    return payments > 0 && stored === 0;
  }

  async connect(scope: PaymentTenantScope, input: PaddleConnectInput) {
    requirePaymentWebhookBaseUrl();
    const normalized = normalizePaddleCredentials(input);
    const credentials: PaddleCredentials = {
      apiKey: normalized.apiKey,
      environment: normalized.environment,
    };
    async function verifyListing(pages: AsyncIterable<unknown>) {
      for await (const _page of pages) { /* Validate each page without retaining it. */ }
    }
    const attempt = await beginPaymentConnection(scope, PADDLE_PROVIDER_DB);
    try {
      await Promise.all([
        verifyListing(this.listTransactions(credentials, 1)),
        verifyListing(this.listAdjustments(credentials, 1)),
      ]);
      await promotePaymentConnection(attempt, {
        externalAccountId: normalized.environment,
        accountName: `Paddle (${normalized.environment})`,
        encryptedApiKey: tokenEncryptionService.encrypt(normalized.apiKey),
        encryptedWebhookSecret: tokenEncryptionService.encrypt(normalized.webhookSecret),
        connectedAt: attempt.connectedAt || new Date(),
        metadata: toNullableJson({ environment: normalized.environment, apiBaseUrl: getPaddleApiBaseUrl(normalized.environment),
          webhookGeneration: attempt.pendingAuthorization }),
      });
    } catch (error) {
      await abandonPaymentConnection(attempt);
      throw error;
    }

    try {
      await this.syncPayments(scope, PADDLE_RECENT_SYNC_DAYS, attempt.generation + 1);
    } catch (error) {
      logger.warn('paddle_payment_initial_sync_failed', {
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        paymentIntegrationId: attempt.id,
        error,
      });
    }

    return this.getOverview(scope);
  }

  async disconnect(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, PADDLE_PROVIDER_DB),
    });

    if (!integration) {
      return this.getOverview(scope);
    }

    await prisma.paymentIntegration.updateMany({
      where: { id: integration.id, generation: integration.generation },
      data: {
        status: 'DISCONNECTED', generation: { increment: 1 }, pendingAuthorization: null,
        encryptedApiKey: null,
        encryptedWebhookSecret: null,
        connectedAt: null,
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });

    return this.getOverview(scope);
  }

  private async syncPayments(scope: PaymentTenantScope, days?: number, generation?: number) {
    const signal = getProviderSignal();
    const integration = await this.requireConnectedIntegration(scope);
    if (generation !== undefined && integration.generation !== generation) throw new ConflictError('Paddle connection was superseded');
    const credentials = this.buildCredentials(integration);
    const now = new Date();
    const fromDate = typeof days === 'number'
      ? new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
      : null;
    let storedPaymentCount = 0;
    let storedRefundCount = 0;
    let earliestSyncedTimestamp: number | null = null;

    for await (const transactions of this.listTransactions(credentials)) {
      for (const transaction of transactions) {
        signal?.throwIfAborted();
        const occurredAt = resolvePaddleTransactionOccurredAt(transaction);
        if (!isWithinSyncWindow(occurredAt, fromDate)) {
          continue;
        }

        earliestSyncedTimestamp = earliestSyncedTimestamp === null
          ? occurredAt.getTime()
          : Math.min(earliestSyncedTimestamp, occurredAt.getTime());

        const result = await this.upsertPaymentRecord(scope, integration, transaction);
        if (result) {
          storedPaymentCount += 1;
        }
      }
    }

    for await (const adjustments of this.listAdjustments(credentials)) {
      for (const adjustment of adjustments) {
        signal?.throwIfAborted();
        const occurredAt = resolvePaddleAdjustmentOccurredAt(adjustment);
        const lastUpdate = adjustment.updated_at ? new Date(adjustment.updated_at) : occurredAt;
        if (!isWithinSyncWindow(occurredAt, fromDate) && !isWithinSyncWindow(lastUpdate, fromDate) && !await this.isMissedDispute(integration, adjustment)) {
          continue;
        }

        earliestSyncedTimestamp = earliestSyncedTimestamp === null
          ? occurredAt.getTime()
          : Math.min(earliestSyncedTimestamp, occurredAt.getTime());

        const result = await this.upsertRefundRecord(scope, integration, adjustment);
        if (result) {
          storedRefundCount += 1;
        }
      }
    }

    signal?.throwIfAborted();
    // The connection may have been removed while the sync was running.
    const isLive = credentials.environment !== 'sandbox';
    const isCurrent = await recordPaymentCoverage(integration, fromDate ?? new Date(0), now, isLive ? 'paddle' : null);
    if (isCurrent && isLive) await reportProviderSyncCompleted({ id: scope.workspaceId, ownerUserId: scope.userId }, 'paddle');

    const earliestSyncedAt = earliestSyncedTimestamp !== null
      ? new Date(earliestSyncedTimestamp)
      : fromDate || now;

    return {
      dateFrom: toIsoDate(earliestSyncedAt),
      dateTo: toIsoDate(now),
      storedPaymentCount,
      storedRefundCount,
    };
  }

  async syncRecent(scope: PaymentTenantScope, days = PADDLE_RECENT_SYNC_DAYS) {
    return this.syncPayments(scope, days);
  }

  async syncAll(scope: PaymentTenantScope) {
    return this.syncPayments(scope);
  }

  async handleWebhook(integrationId: string, rawBody: string | undefined, signature: string, generation?: string) {
    const integration = await prisma.paymentIntegration.findUnique({ where: { id: integrationId } });
    if (!integration || integration.provider !== (PADDLE_PROVIDER_DB) || !integration.encryptedWebhookSecret) {
      throw new NotFoundError('Paddle payment integration not found');
    }

    const webhookSecret = tokenEncryptionService.decrypt(integration.encryptedWebhookSecret);
    if (!webhookSecret) {
      throw new BadRequestError('Reconnect Paddle before processing payment webhooks');
    }

    if (typeof rawBody !== 'string') {
      throw new BadRequestError('Paddle webhook raw body is unavailable');
    }

    verifyPaddleWebhookSignature({ rawBody, signature, webhookSecret });
    if ((readMetadata(integration.metadata)?.webhookGeneration ?? undefined) !== generation) {
      return { duplicate: false, received: true };
    }
    const event = parseWebhookJson(rawBody);
    const eventId = normalizeOptionalText(event.event_id || event.id || null, 191);
    const eventType = normalizeOptionalText(event.event_type || event.type || null, 120) || 'paddle/webhook';
    if (!eventId) {
      throw new BadRequestError('Paddle webhook event id is required');
    }

    if (!(await shouldProcessPaymentWebhook({
      paymentIntegrationId: integration.id,
      provider: PADDLE_PROVIDER_DB,
      userId: integration.userId,
      workspaceId: integration.workspaceId,
      externalEventId: eventId,
      eventType,
    }))) {
      return skippedPaymentWebhookResponse(eventType);
    }

    const startedAt = new Date();
    const claim = await claimPaymentWebhook(integration, eventId, eventType, WEBHOOK_PROCESSING_RECLAIM_MS);
    if (!claim) return { duplicate: true, received: true };

    try {
      const data = readRecord(event.data);
      const scope = { userId: integration.userId, workspaceId: integration.workspaceId };
      await persistClaimedPaymentWebhook(claim, 'PROCESSED', async (tx) => {
        if (data && eventType.startsWith('transaction.')) {
          await this.upsertPaymentRecordTx(tx, scope, integration.id, data as PaddleTransaction);
        }
        if (data && eventType.startsWith('adjustment.')) {
          await this.upsertRefundRecordTx(tx, scope, integration.id, data as PaddleAdjustment, new Date(event.occurred_at || Date.now()));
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

    return { duplicate: false, received: true, eventType };
  }
}

export const paddlePaymentService = new PaddlePaymentService();
