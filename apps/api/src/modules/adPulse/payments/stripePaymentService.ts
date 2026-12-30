import { recordPaymentCoverage } from './paymentCoverage';
import { abandonPaymentConnection, beginPaymentConnection, currentPaymentConnection, lockPaymentConnection, paymentConnectionBefore, promotePaymentConnection, type PaymentConnection } from './paymentConnectionGeneration';
import { scopeTenantValue } from '../../../lib/tenantScopedValue';
import { isSyntheticConnection } from '../syntheticData/syntheticData';
import { claimPaymentWebhook, failPaymentWebhookClaim, persistClaimedPaymentWebhook } from './paymentWebhookProcessing';
import { awaitProviderRequest, getProviderSignal } from '../../../lib/providerRequests';
import { visitProviderPage } from '../../../lib/providerPagination';
import { stripeAmount, stripeRefundState } from '../money/paymentMoney';
import { lockPayment, writeObservedRefund } from './paymentRefundState';
import { paymentReportingPayload } from '../events/reportingPayload';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import {
  createStripeClient,
  StripeCharge,
  StripeClient,
  StripeEvent,
  StripeRefund,
  StripeWebhookEnabledEvent,
} from '../../../lib/stripeClient';
import { BadRequestError, ConflictError, NotFoundError } from '../../../middleware/errorHandler';
import { adPulseEventStoreService } from '../events/eventStoreService';
import { identityResolutionService } from '../events/identityResolutionService';
import { paymentConnectionsService } from './paymentConnectionsService';
import {
  buildPaymentWebhookUrl,
  requirePaymentCurrency,
  readMetadataRecord,
  toNullableJson,
} from './paymentUtils';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import {
  resolveStripeChargeAttributionTouch,
  resolveStripeChargeCustomerEmail,
  resolveStripeChargeCustomerId,
  resolveStripeChargeCustomerName,
  classifyStripeAllocations, unknownStripeInvoiceContext, type StripeInvoiceContext,
  resolveStripeChargeSourceContext,
} from './stripePaymentUtils';
import {
  type PaymentConnectionsOverviewResponse,
} from './paymentTypes';
import { shouldProcessPaymentWebhook, skippedPaymentWebhookResponse } from './paymentWebhookSubscriptionAccess';
import { reportProviderSyncCompleted } from '../workspace/subscriptionAccess';
import type { PaymentTenantScope } from './paymentWorkspaceScope';
import { paymentIntegrationWhere } from './paymentWorkspaceScope';

const STRIPE_PROVIDER = 'stripe';
const STRIPE_PROVIDER_DB = 'STRIPE';
const STRIPE_WEBHOOK_EVENTS: StripeWebhookEnabledEvent[] = [
  'charge.succeeded',
  'charge.captured',
  'charge.updated',
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.refund.updated',
];
const SUPPORTED_STRIPE_WEBHOOK_EVENT_TYPES = new Set<string>(STRIPE_WEBHOOK_EVENTS);
const WEBHOOK_PROCESSING_RECLAIM_MS = 10 * 60 * 1000;

type PaymentWriteTransaction = Prisma.TransactionClient;

function readStripeWebhookObjectId(value: unknown): string {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string' || !value.id.trim()) {
    throw new BadRequestError('Stripe webhook object is missing its ID');
  }
  return value.id;
}

function normalizeApiKey(value: string) {
  const normalized = value.trim();
  if (!normalized) {
    throw new BadRequestError('Stripe API key is required');
  }

  return normalized;
}

function buildWebhookUrl(integrationId: string) {
  return buildPaymentWebhookUrl(`/api/ad-pulse/payments/stripe/webhook/${integrationId}`);
}

function isStripeSignatureError(error: unknown) {
  return error instanceof Error
    && (('type' in error && error.type === 'StripeSignatureVerificationError')
      || error.name === 'StripeSignatureVerificationError'
      || error.message.toLowerCase().includes('signature'));
}

function toIsoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function normalizeOptionalText(value: string | null | undefined, maxLength = 255) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function readStripeObjectId(value: string | { id?: string | null } | null | undefined) {
  return typeof value === 'string' ? normalizeOptionalText(value) : normalizeOptionalText(value?.id || null);
}

function stripeRequest<T>(load: () => PromiseLike<T>) {
  const parentSignal = getProviderSignal();
  const timeout = AbortSignal.timeout(45_000);
  return awaitProviderRequest(parentSignal ? AbortSignal.any([parentSignal, timeout]) : timeout, load);
}

async function* listStripePages<T extends { id: string; created: number }>(
  loadPage: (startingAfter?: string) => PromiseLike<{ data: T[]; has_more: boolean }>,
) {
  const seen = new Set<string>();
  let startingAfter: string | undefined;
  do {
    visitProviderPage(seen, startingAfter ?? '');
    const page = await stripeRequest(() => loadPage(startingAfter));
    if (typeof page?.has_more !== 'boolean' || !Array.isArray(page.data) ||
        page.data.some((row) => !row || typeof row.id !== 'string' || !row.id || !Number.isFinite(row.created)) ||
        (page.has_more && !page.data.length)) {
      throw new Error('Stripe returned a malformed list page');
    }
    const next = page.has_more ? page.data.at(-1)!.id : undefined;
    if (next && seen.has(next)) throw new Error('Stripe repeated a pagination cursor');
    yield page.data;
    startingAfter = next;
  } while (startingAfter);
}

export class StripePaymentService {
  async getOverview(scope: PaymentTenantScope): Promise<PaymentConnectionsOverviewResponse> {
    return paymentConnectionsService.getOverview(scope);
  }

  private async requireConnectedIntegration(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, 'STRIPE'),
    });

    if (isSyntheticConnection(integration)) {
      throw new BadRequestError('Synthetic payment integrations use saved demo data');
    }

    if (!integration || !integration.encryptedApiKey) {
      throw new NotFoundError('Connect Stripe before syncing payments');
    }

    if (integration.status === 'DISCONNECTED') {
      throw new BadRequestError('Reconnect Stripe before syncing payments');
    }

    return integration;
  }

  private async loadInvoiceContext(client: StripeClient, charge: StripeCharge): Promise<StripeInvoiceContext> {
    const intentId = readStripeObjectId(charge.payment_intent);
    if (!intentId || !charge.paid || !charge.amount_captured) return unknownStripeInvoiceContext;
    const payments = [];
    const pages = listStripePages((startingAfter) => client.invoicePayments.list({
      payment: { type: 'payment_intent', payment_intent: intentId },
      expand: ['data.invoice'],
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    }));
    for await (const page of pages) payments.push(...page);
    return classifyStripeAllocations(charge, payments);
  }

  private async upsertPaymentRecordTx(
    tx: PaymentWriteTransaction,
    scope: PaymentTenantScope,
    paymentIntegrationId: string,
    charge: StripeCharge,
    context: StripeInvoiceContext,
    lookupFailed = false,
  ) {
    const capturedAmountCents = charge.amount_captured;

    if (!charge.paid || !Number.isSafeInteger(capturedAmountCents) || capturedAmountCents <= 0) {
      return null;
    }

    const sourceContext = resolveStripeChargeSourceContext(charge, context.invoice);
    const currency = requirePaymentCurrency(charge.currency, 'Stripe charge currency is required');
    const amount = stripeAmount(capturedAmountCents, currency);
    if (!amount?.gt(0)) return null;
    await lockPayment(tx, paymentIntegrationId, charge.id);
    const previous = await tx.paymentRecord.findFirst({
      where: { workspaceId: scope.workspaceId, paymentIntegrationId, externalPaymentId: charge.id },
      select: { id: true, amount: true, currency: true },
    });
    // Stripe reports cumulative captures. A delayed snapshot cannot undo a later capture;
    // refunds update a separate ledger. Keep verified classification on a no-op retry.
    if (previous?.currency === currency && (amount.lt(previous.amount) || (lookupFailed && amount.eq(previous.amount)))) {
      return previous;
    }
    const paymentKind = context.paymentKind;
    const occurredAt = new Date(charge.created * 1000);
    const externalCustomerId = resolveStripeChargeCustomerId(charge);
    const customerEmail = resolveStripeChargeCustomerEmail(charge, context.invoice);
    const customerName = resolveStripeChargeCustomerName(charge, context.invoice);
    const stripePaymentIntentId = readStripeObjectId(charge.payment_intent);
    const attributionTouch = resolveStripeChargeAttributionTouch(charge, context.invoice);

    const paymentRecord = await tx.paymentRecord.upsert({
      where: {
        paymentIntegrationId_externalPaymentId: {
          paymentIntegrationId,
          externalPaymentId: charge.id,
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
        sourceType: sourceContext.sourceType,
        sourceLabel: sourceContext.sourceLabel,
        productId: sourceContext.productId,
        productName: sourceContext.productName,
        priceId: sourceContext.priceId,
        priceName: sourceContext.priceName,
        subscriptionId: sourceContext.subscriptionId,
        invoiceId: sourceContext.invoiceId,
        paymentLinkId: sourceContext.paymentLinkId,
        metadata: toNullableJson({
          amountCaptured: capturedAmountCents,
          status: charge.status,
          refunded: charge.refunded,
          paymentMethodType: charge.payment_method_details?.type || null,
          invoiceAllocations: context.allocations,
        }),
        rawPayload: toNullableJson(paymentReportingPayload(charge)),
      },
      create: {
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        paymentIntegrationId,
        provider: STRIPE_PROVIDER,
        paymentKind,
        externalPaymentId: charge.id,
        amount,
        currency,
        occurredAt,
        externalCustomerId,
        customerEmail,
        customerName,
        sourceType: sourceContext.sourceType,
        sourceLabel: sourceContext.sourceLabel,
        productId: sourceContext.productId,
        productName: sourceContext.productName,
        priceId: sourceContext.priceId,
        priceName: sourceContext.priceName,
        subscriptionId: sourceContext.subscriptionId,
        invoiceId: sourceContext.invoiceId,
        paymentLinkId: sourceContext.paymentLinkId,
        metadata: toNullableJson({
          amountCaptured: capturedAmountCents,
          status: charge.status,
          refunded: charge.refunded,
          paymentMethodType: charge.payment_method_details?.type || null,
          invoiceAllocations: context.allocations,
        }),
        rawPayload: toNullableJson(paymentReportingPayload(charge)),
      },
    });

    const previousPurchases = await tx.adPulsePurchase.findMany({
      where: { workspaceId: scope.workspaceId, provider: STRIPE_PROVIDER_DB,
        externalId: scopeTenantValue(scope.userId, charge.id) },
      select: { id: true, purchaseKind: true, metadata: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const previousPurchase = previousPurchases.find((row) => row.purchaseKind === paymentKind) ?? previousPurchases[0];
    const previousDedupeKind = readMetadataRecord(previousPurchase?.metadata)?.stripePurchaseDedupeKind;
    const purchaseDedupeKind = typeof previousDedupeKind === 'string' ? previousDedupeKind : previousPurchase?.purchaseKind ?? 'charge';
    const adPulsePurchase = await adPulseEventStoreService.recordPurchase({
      tenantId: scope.userId,
      workspaceId: scope.workspaceId,
      email: customerEmail,
      externalIdentities: [
        { type: 'stripe_charge_id', value: charge.id },
        externalCustomerId ? { type: 'stripe_customer_id', value: externalCustomerId } : null,
        stripePaymentIntentId ? { type: 'stripe_payment_intent_id', value: stripePaymentIntentId } : null,
        sourceContext.invoiceId ? { type: 'stripe_invoice_id', value: sourceContext.invoiceId } : null,
        sourceContext.subscriptionId ? { type: 'stripe_subscription_id', value: sourceContext.subscriptionId } : null,
      ].filter((item): item is { type: string; value: string } => Boolean(item)),
      provider: STRIPE_PROVIDER_DB,
      purchaseKind: paymentKind,
      existingPurchaseId: previousPurchase?.id,
      purchaseDedupeKind,
      externalId: charge.id,
      amount,
      currency,
      occurredAt,
      sourceApp: 'express',
      sourcePlatform: 'web',
      planId: sourceContext.priceId || undefined,
      productId: sourceContext.productId || undefined,
      ...(attributionTouch ? { attributionTouch } : {}),
      metadata: {
        stripeChargeId: charge.id,
        stripePurchaseDedupeKind: purchaseDedupeKind,
        stripeCustomerId: externalCustomerId,
        stripePaymentIntentId,
        stripeInvoiceId: sourceContext.invoiceId,
        stripeSubscriptionId: sourceContext.subscriptionId,
        stripePaymentLinkId: sourceContext.paymentLinkId,
        sourceType: sourceContext.sourceType,
        sourceLabel: sourceContext.sourceLabel,
        customerName,
      },
      rawPayload: paymentReportingPayload(charge),
    }, tx);

    const resolvedPerson = await identityResolutionService.resolvePerson({
      projectId: scope.userId,
      workspaceId: scope.workspaceId,
      provider: STRIPE_PROVIDER,
      providerAccountId: paymentIntegrationId,
      providerUserId: externalCustomerId,
      externalId: charge.id,
      email: customerEmail,
      displayName: customerName,
      identityConfidence: 'strong',
      rawPayload: paymentReportingPayload(charge),
      occurredAt,
      metadata: {
        stripePaymentIntentId,
        stripeInvoiceId: sourceContext.invoiceId,
        stripeSubscriptionId: sourceContext.subscriptionId,
      },
    }, tx);

    await Promise.all([
      tx.paymentRecord.update({
        where: { id: paymentRecord.id },
        data: { personId: resolvedPerson.person.id },
      }),
      tx.paymentRefund.updateMany({
        where: {
          workspaceId: scope.workspaceId,
          paymentIntegrationId,
          provider: STRIPE_PROVIDER,
          externalPaymentId: charge.id,
        },
        data: {
          paymentRecordId: paymentRecord.id,
          personId: resolvedPerson.person.id,
        },
      }),
      adPulsePurchase
        ? adPulseEventStoreService.linkPurchaseToPerson(scope.workspaceId, adPulsePurchase.id, resolvedPerson.person.id, tx)
        : Promise.resolve(null),
    ]);
    await identityResolutionService.recalculatePersonRevenue(scope.userId, scope.workspaceId, resolvedPerson.person.id, tx);

    return paymentRecord;
  }

  private async upsertPaymentRecord(scope: PaymentTenantScope, connection: PaymentConnection, charge: StripeCharge, context: StripeInvoiceContext, lookupFailed = false) {
    return prisma.$transaction(async (tx) => {
      if (!await lockPaymentConnection(tx, connection)) throw new ConflictError('Stripe connection was superseded');
      getProviderSignal()?.throwIfAborted();
      return this.upsertPaymentRecordTx(tx, scope, connection.id, charge, context, lookupFailed);
    });
  }

  private async upsertRefundRecordTx(
    tx: PaymentWriteTransaction,
    scope: PaymentTenantScope,
    paymentIntegrationId: string,
    refund: StripeRefund,
    stateObservedAt: Date,
  ) {
    const externalPaymentId = typeof refund.charge === 'string'
      ? refund.charge
      : refund.charge?.id || null;
    if (externalPaymentId) await lockPayment(tx, paymentIntegrationId, externalPaymentId);
    const paymentRecord = externalPaymentId
      ? await tx.paymentRecord.findFirst({
          where: {
            workspaceId: scope.workspaceId,
            paymentIntegrationId,
            externalPaymentId,
          },
          select: { id: true, personId: true },
        })
      : null;

    const currency = requirePaymentCurrency(refund.currency, 'Stripe refund currency is required');

    const amount = stripeAmount(refund.amount, currency);
    if (!amount?.gt(0)) throw new BadRequestError('Invalid Stripe refund amount');

    await writeObservedRefund(tx, {
      userId: scope.userId,
      workspaceId: scope.workspaceId,
      paymentIntegrationId,
      provider: STRIPE_PROVIDER,
      paymentRecordId: paymentRecord?.id ?? null,
      personId: paymentRecord?.personId ?? null,
      externalPaymentId,
      externalRefundId: refund.id,
      amount,
      currency,
      occurredAt: new Date(refund.created * 1000),
      state: stripeRefundState(refund.status),
      stateObservedAt,
      reason: refund.reason || null,
      metadata: toNullableJson({ status: refund.status, providerAmount: refund.amount }),
      rawPayload: toNullableJson(paymentReportingPayload(refund)),
    });

    if (paymentRecord?.personId) {
      await identityResolutionService.recalculatePersonRevenue(scope.userId, scope.workspaceId, paymentRecord.personId, tx);
    }

  }

  private async upsertRefundRecord(scope: PaymentTenantScope, connection: PaymentConnection, refund: StripeRefund, observedAt: Date) {
    return prisma.$transaction(async (tx) => {
      if (!await lockPaymentConnection(tx, connection)) throw new ConflictError('Stripe connection was superseded');
      getProviderSignal()?.throwIfAborted();
      return this.upsertRefundRecordTx(tx, scope, connection.id, refund, observedAt);
    });
  }

  async connect(scope: PaymentTenantScope, apiKeyInput: string) {
    const apiKey = normalizeApiKey(apiKeyInput);
    const client = createStripeClient(apiKey);
    const attempt = await beginPaymentConnection(scope, STRIPE_PROVIDER_DB);
    let endpointId: string | undefined;
    try {
      const account = await stripeRequest(() => client.accounts.retrieveCurrent());
      const endpoint = await stripeRequest(() => client.webhookEndpoints.create({
        description: 'AdPulse payment sync',
        enabled_events: STRIPE_WEBHOOK_EVENTS,
        url: buildWebhookUrl(attempt.id),
      }));
      endpointId = endpoint.id;
      await promotePaymentConnection(attempt, {
        externalAccountId: account.id,
        accountName: account.settings?.dashboard?.display_name || account.business_profile?.name || account.email || account.id,
        encryptedApiKey: tokenEncryptionService.encrypt(apiKey),
        connectedAt: attempt.connectedAt || new Date(),
        webhookEndpointId: endpoint.id,
        encryptedWebhookSecret: tokenEncryptionService.encrypt(endpoint.secret),
        metadata: toNullableJson({ country: account.country, defaultCurrency: account.default_currency, email: account.email,
          refundLifecycleWebhookEnabled: true }),
      });
    } catch (error) {
      await abandonPaymentConnection(attempt);
      if (endpointId) await this.deleteWebhook(client, endpointId, attempt.id);
      throw error;
    }

    const oldKey = tokenEncryptionService.decrypt(attempt.encryptedApiKey);
    if (oldKey && attempt.webhookEndpointId) {
      await this.deleteWebhook(createStripeClient(oldKey), attempt.webhookEndpointId, attempt.id);
    }

    try {
      await this.syncPayments(scope, undefined, attempt.generation + 1);
    } catch (error) {
      logger.warn('stripe_payment_initial_sync_failed', { workspaceId: scope.workspaceId, paymentIntegrationId: attempt.id, error });
      if (error instanceof ConflictError) throw error;
      throw new BadRequestError('Stripe is connected, but the initial payment sync failed. Run Sync now to retry.');
    }

    return this.getOverview(scope);
  }

  private async deleteWebhook(client: StripeClient, endpointId: string, integrationId: string) {
    try {
      await stripeRequest(() => client.webhookEndpoints.del(endpointId));
    } catch (error) {
      logger.warn('stripe_payment_webhook_delete_failed', { paymentIntegrationId: integrationId, webhookEndpointId: endpointId, error });
    }
  }

  async disconnect(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, 'STRIPE'),
    });

    if (!integration) {
      return this.getOverview(scope);
    }

    const disconnected = await prisma.paymentIntegration.updateMany({
      where: { id: integration.id, generation: integration.generation },
      data: {
        generation: { increment: 1 }, pendingAuthorization: null,
        status: 'DISCONNECTED',
        encryptedApiKey: null,
        webhookEndpointId: null,
        encryptedWebhookSecret: null,
        connectedAt: null,
        lastSyncedAt: null,
        reconnectRequiredAt: null,
      },
    });
    const apiKey = tokenEncryptionService.decrypt(integration.encryptedApiKey);
    if (disconnected.count && apiKey && integration.webhookEndpointId) {
      await this.deleteWebhook(createStripeClient(apiKey), integration.webhookEndpointId, integration.id);
    }

    return this.getOverview(scope);
  }

  private async syncPayments(scope: PaymentTenantScope, days?: number, generation?: number) {
    const integration = await this.requireConnectedIntegration(scope);
    if (generation !== undefined && integration.generation !== generation) throw new ConflictError('Stripe connection was superseded');
    const apiKey = tokenEncryptionService.decrypt(integration.encryptedApiKey);
    if (!apiKey) {
      throw new BadRequestError('Reconnect Stripe before syncing payments');
    }

    const client = createStripeClient(apiKey);
    const metadata = readMetadataRecord(integration.metadata) ?? {};
    if (integration.webhookEndpointId && metadata.refundLifecycleWebhookEnabled !== true) {
      try {
        await stripeRequest(() => client.webhookEndpoints.update(integration.webhookEndpointId!, { enabled_events: STRIPE_WEBHOOK_EVENTS }));
        getProviderSignal()?.throwIfAborted();
        await prisma.paymentIntegration.updateMany({
          where: currentPaymentConnection(integration),
          data: { metadata: toNullableJson({ ...metadata, refundLifecycleWebhookEnabled: true }) },
        });
      } catch (error) {
        logger.warn('stripe_payment_webhook_lifecycle_upgrade_failed', { paymentIntegrationId: integration.id, error });
      }
    }
    const now = new Date();
    const fromDate = typeof days === 'number'
      ? new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
      : null;
    const createdFilter = fromDate
      ? { gte: Math.floor(fromDate.getTime() / 1000) }
      : undefined;
    const observedAt = new Date();
    const signal = getProviderSignal();
    const startedAt = Date.now();
    let storedPaymentCount = 0;
    let storedRefundCount = 0;
    let pageCount = 0;
    let earliestSyncedTimestamp = Infinity;
    let failedInvoiceLookups = 0;

    const charges = listStripePages<StripeCharge>((startingAfter) => client.charges.list({
      expand: ['data.customer', 'data.payment_intent'],
      limit: 100,
      ...(createdFilter ? { created: createdFilter } : {}),
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    }));
    for await (const page of charges) {
      pageCount += 1;
      for (const charge of page) {
        signal?.throwIfAborted();
        let context = unknownStripeInvoiceContext;
        let lookupFailed = false;
        try {
          context = await this.loadInvoiceContext(client, charge);
        } catch (error) {
          signal?.throwIfAborted();
          lookupFailed = true;
          failedInvoiceLookups += 1;
          logger.warn('stripe_invoice_payment_lookup_failed', { paymentIntegrationId: integration.id, error });
        }
        const result = await this.upsertPaymentRecord(scope, integration, charge, context, lookupFailed);
        if (result) storedPaymentCount += 1;
        earliestSyncedTimestamp = Math.min(earliestSyncedTimestamp, charge.created * 1000);
      }
    }

    const refunds = listStripePages<StripeRefund>((startingAfter) => client.refunds.list({
      limit: 100,
      ...(createdFilter ? { created: createdFilter } : {}),
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    }));
    for await (const page of refunds) {
      pageCount += 1;
      for (const refund of page) {
        signal?.throwIfAborted();
        await this.upsertRefundRecord(scope, integration, refund, observedAt);
        storedRefundCount += 1;
        earliestSyncedTimestamp = Math.min(earliestSyncedTimestamp, refund.created * 1000);
      }
    }

    if (createdFilter) {
      const unresolved = await prisma.paymentRefund.findMany({
        where: {
          workspaceId: scope.workspaceId,
          paymentIntegrationId: integration.id,
          state: { in: ['PENDING', 'UNKNOWN'] },
          occurredAt: { lt: new Date(createdFilter.gte * 1000) },
        },
        select: { externalRefundId: true },
      });
      for (const row of unresolved) {
        const observedAt = new Date();
        const refund = await stripeRequest(() => client.refunds.retrieve(row.externalRefundId));
        signal?.throwIfAborted();
        await this.upsertRefundRecord(scope, integration, refund, observedAt);
        storedRefundCount += 1;
      }
    }

    signal?.throwIfAborted();
    if (failedInvoiceLookups) {
      throw new BadRequestError('Stripe payments were imported, but some invoice classifications could not be verified. Retry the sync.');
    }
    // A test-mode key reads test data only.
    const isLive = !/^[a-z]+_test_/.test(apiKey);
    const isCurrent = await recordPaymentCoverage(integration, createdFilter ? new Date(createdFilter.gte * 1000) : new Date(0), now, isLive ? 'stripe' : null);
    if (isCurrent && isLive) await reportProviderSyncCompleted({ id: scope.workspaceId, ownerUserId: scope.userId }, 'stripe');

    const earliestSyncedAt = Number.isFinite(earliestSyncedTimestamp)
      ? new Date(earliestSyncedTimestamp)
      : fromDate || now;
    logger.info('stripe_payment_sync_completed', {
      paymentIntegrationId: integration.id,
      durationMs: Date.now() - startedAt,
      pageCount,
      storedPaymentCount,
      storedRefundCount,
    });

    return {
      dateFrom: toIsoDate(earliestSyncedAt),
      dateTo: toIsoDate(now),
      storedPaymentCount,
      storedRefundCount,
    };
  }

  async syncRecent(scope: PaymentTenantScope, days = 30) {
    return this.syncPayments(scope, days);
  }

  async syncAll(scope: PaymentTenantScope) {
    return this.syncPayments(scope);
  }

  private async loadWebhookCharge(client: StripeClient, chargeId: string) {
    return client.charges.retrieve(chargeId, {
      expand: ['customer', 'payment_intent'],
    });
  }

  async handleWebhook(integrationId: string, payload: string | Buffer, signature: string) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: { id: integrationId },
    });

    if (!integration || integration.provider !== 'STRIPE' || !integration.encryptedWebhookSecret) {
      throw new NotFoundError('Stripe payment integration not found');
    }

    const webhookSecret = tokenEncryptionService.decrypt(integration.encryptedWebhookSecret);
    const apiKey = tokenEncryptionService.decrypt(integration.encryptedApiKey);
    if (!webhookSecret || !apiKey) {
      throw new BadRequestError('Reconnect Stripe before processing payment webhooks');
    }

    const client = createStripeClient(apiKey);
    let event: StripeEvent;
    try {
      event = client.webhooks.constructEvent(payload, signature, webhookSecret);
    } catch (error) {
      if (isStripeSignatureError(error)) {
        throw new BadRequestError('Invalid Stripe signature');
      }

      throw error;
    }

    if (!event || typeof event.id !== 'string' || !event.id.trim() || typeof event.type !== 'string' || !event.type.trim()) {
      throw new BadRequestError('Invalid Stripe webhook event');
    }

    if (!(await shouldProcessPaymentWebhook({
      paymentIntegrationId: integration.id,
      provider: STRIPE_PROVIDER_DB,
      userId: integration.userId,
      workspaceId: integration.workspaceId,
      externalEventId: event.id,
      eventType: event.type,
    }))) {
      return skippedPaymentWebhookResponse(event.type);
    }

    const claim = await claimPaymentWebhook(integration, event.id, event.type, WEBHOOK_PROCESSING_RECLAIM_MS);
    if (!claim) return { duplicate: true, received: true };

    try {
      if (!SUPPORTED_STRIPE_WEBHOOK_EVENT_TYPES.has(event.type)) {
        logger.warn('stripe_payment_webhook_event_unsupported', {
          paymentIntegrationId: integration.id,
          eventId: event.id,
          eventType: event.type,
        });

        await persistClaimedPaymentWebhook(claim, 'UNSUPPORTED', async () => {});

        return { duplicate: false, received: true };
      }

      const scope = { userId: integration.userId, workspaceId: integration.workspaceId };
      let charge: StripeCharge | undefined;
      let refund: StripeRefund | undefined;
      let context = unknownStripeInvoiceContext;
      const observedAt = new Date();
      if (event.type === 'charge.succeeded' || event.type === 'charge.captured' || event.type === 'charge.updated') {
        charge = await this.loadWebhookCharge(client, readStripeWebhookObjectId(event.data?.object));
        try {
          context = await this.loadInvoiceContext(client, charge);
        } catch (error) {
          const capturedCharge = charge;
          await persistClaimedPaymentWebhook(claim, 'FAILED', (tx) =>
            this.upsertPaymentRecordTx(tx, scope, integration.id, capturedCharge, context, true));
          throw error;
        }
      }
      if (event.type.startsWith('refund.') || event.type === 'charge.refund.updated') {
        refund = await client.refunds.retrieve(readStripeWebhookObjectId(event.data?.object));
      }

      await persistClaimedPaymentWebhook(claim, 'PROCESSED', async (tx) => {
        if (charge) await this.upsertPaymentRecordTx(tx, scope, integration.id, charge, context);
        if (refund) await this.upsertRefundRecordTx(tx, scope, integration.id, refund, observedAt);
        await tx.paymentIntegration.updateMany({
          where: paymentConnectionBefore(integration, observedAt),
          data: { status: 'CONNECTED', lastSyncedAt: observedAt, reconnectRequiredAt: null },
        });
      });
    } catch (error) {
      await failPaymentWebhookClaim(claim);
      throw error;
    }

    return { duplicate: false, received: true };
  }
}

export const stripePaymentService = new StripePaymentService();
