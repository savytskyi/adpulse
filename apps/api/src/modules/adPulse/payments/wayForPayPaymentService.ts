import type { Prisma } from '../../../generated/prisma/client';
import { abandonPaymentConnection, beginPaymentConnection, lockPaymentConnection, paymentConnectionBefore, promotePaymentConnection, type PaymentConnection } from './paymentConnectionGeneration';
import { requireProviderRows } from '../../../lib/providerPagination';
import { getProviderSignal, withProviderRetry } from '../../../lib/providerRequests';
import { readMoney } from '../money/paymentMoney';
import { lockPayment, writeObservedRefund } from './paymentRefundState';
import { paymentReportingPayload } from '../events/reportingPayload';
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
  decryptJson,
  encryptJson,
  normalizeOptionalText,
  requirePaymentCurrency,
  toNullableJson,
} from './paymentUtils';
import type { PaymentConnectionsOverviewResponse } from './paymentTypes';
import {
  buildWayForPayPaymentExternalId,
  buildWayForPayRefundExternalId,
  buildWayForPaySignature,
  hasWayForPayGrossPaymentStatus,
  normalizeWayForPayPaymentStatus,
  normalizeWayForPayAmount,
  normalizeWayForPayCredentials,
  normalizeWayForPayEmail,
  normalizeWayForPayPhone,
  resolveWayForPayOccurredAt,
  resolveWayForPayPaymentKind,
  type WayForPayCheckStatusResponse,
  type WayForPayConnectInput,
  type WayForPayCredentials,
  type WayForPayTransaction,
  type WayForPayTransactionListResponse,
  WayForPayApiError,
  WAYFORPAY_API_URL,
  WAYFORPAY_HISTORY_SYNC_DAYS,
  WAYFORPAY_PROVIDER,
  WAYFORPAY_RECENT_SYNC_DAYS,
  WAYFORPAY_SYNC_WINDOW_DAYS,
} from './wayForPayPaymentUtils';

const WAYFORPAY_PROVIDER_DB = 'WAYFORPAY' as const;
const WAYFORPAY_RECONNECT_REASON_CODES = new Set(['1113', '1117', '1118', '1121']);

function toUnixTimestampSeconds(value: Date) {
  return Math.floor(value.getTime() / 1000);
}

function buildWindows(input: { start: Date; end: Date }) {
  const windows: Array<{ start: Date; end: Date }> = [];
  let currentStart = new Date(input.start);

  while (currentStart <= input.end) {
    const currentEnd = new Date(Math.min(
      currentStart.getTime() + WAYFORPAY_SYNC_WINDOW_DAYS * 24 * 60 * 60 * 1000 - 1000,
      input.end.getTime(),
    ));
    windows.push({ start: currentStart, end: currentEnd });
    currentStart = new Date(currentEnd.getTime() + 1000);
  }

  return windows;
}

function toIsoDate(value: Date) {
  return value.toISOString().slice(0, 10);
}

function normalizeWayForPayReasonCode(value: string | number | null | undefined) {
  return value === null || value === undefined ? null : String(value);
}

function shouldRequireReconnect(error: unknown) {
  return error instanceof WayForPayApiError
    && Boolean(error.reasonCode)
    && WAYFORPAY_RECONNECT_REASON_CODES.has(String(error.reasonCode));
}

function buildWayForPayCustomerId(transaction: WayForPayTransaction) {
  return normalizeWayForPayEmail(transaction.email) || normalizeWayForPayPhone(transaction.phone);
}

export class WayForPayPaymentService {
  async getOverview(scope: PaymentTenantScope): Promise<PaymentConnectionsOverviewResponse> {
    return paymentConnectionsService.getOverview(scope);
  }

  private async requireConnectedIntegration(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, WAYFORPAY_PROVIDER_DB),
    });

    if (!integration || !integration.encryptedApiKey) {
      throw new NotFoundError('Connect WayForPay before syncing payments');
    }

    if (integration.status === 'DISCONNECTED') {
      throw new BadRequestError('Reconnect WayForPay before syncing payments');
    }

    return integration;
  }

  private async requestApi<T extends Record<string, unknown>>(payload: Record<string, unknown>) {
    const response = await axios.post<T>(WAYFORPAY_API_URL, payload, {
      headers: {
        'Content-Type': 'application/json',
      },
    });
    const data = response.data as Record<string, unknown>;
    const reasonCode = normalizeWayForPayReasonCode(data.reasonCode as string | number | undefined);

    if (reasonCode && reasonCode !== '1100') {
      throw new WayForPayApiError(
        normalizeOptionalText(data.reason as string | undefined, 255)
          || `WayForPay request failed with code ${reasonCode}`,
        reasonCode,
      );
    }

    return data as T;
  }

  private async listTransactions(credentials: WayForPayCredentials, input: { start: Date; end: Date }) {
    const response = await withProviderRetry(() => this.requestApi<WayForPayTransactionListResponse>({
      transactionType: 'TRANSACTION_LIST',
      merchantAccount: credentials.merchantAccount,
      merchantSignature: buildWayForPaySignature(credentials.secretKey, [
        credentials.merchantAccount,
        toUnixTimestampSeconds(input.start),
        toUnixTimestampSeconds(input.end),
      ]),
      apiVersion: 1,
      dateBegin: toUnixTimestampSeconds(input.start),
      dateEnd: toUnixTimestampSeconds(input.end),
    }));

    requireProviderRows(response.transactionList);
    return response.transactionList!;
  }

  private async checkStatus(credentials: WayForPayCredentials, orderReference: string) {
    return this.requestApi<WayForPayCheckStatusResponse>({
      transactionType: 'CHECK_STATUS',
      merchantAccount: credentials.merchantAccount,
      orderReference,
      merchantSignature: buildWayForPaySignature(credentials.secretKey, [
        credentials.merchantAccount,
        orderReference,
      ]),
      apiVersion: 1,
    });
  }

  private async upsertPaymentRecord(tx: Prisma.TransactionClient, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    merchantAccount: string;
    accountLabel: string;
    transaction: WayForPayTransaction;
  }) {
    const orderReference = normalizeOptionalText(input.transaction.orderReference);
    const amount = readMoney(input.transaction.amount);

    if (!orderReference || !amount?.gt(0) || !hasWayForPayGrossPaymentStatus(input.transaction.transactionStatus)) {
      return null;
    }

    const externalPaymentId = buildWayForPayPaymentExternalId(input.merchantAccount, orderReference);
    const customerEmail = normalizeWayForPayEmail(input.transaction.email);
    const occurredAt = resolveWayForPayOccurredAt({ createdDate: input.transaction.createdDate ?? input.transaction.processingDate });
    const sourceLabel = normalizeOptionalText(input.transaction.paymentSystem)
      || input.accountLabel
      || input.merchantAccount;

    const currency = requirePaymentCurrency(input.transaction.currency, 'WayForPay transaction currency is required');

    await lockPayment(tx, input.paymentIntegrationId, externalPaymentId);
    return tx.paymentRecord.upsert({
      where: {
        paymentIntegrationId_externalPaymentId: {
          paymentIntegrationId: input.paymentIntegrationId,
          externalPaymentId,
        },
      },
      update: {
        paymentKind: resolveWayForPayPaymentKind(input.transaction.transactionType),
        amount,
        currency,
        occurredAt,
        externalCustomerId: buildWayForPayCustomerId(input.transaction),
        customerEmail,
        sourceType: 'payment_system',
        sourceLabel,
        metadata: toNullableJson({ fee: normalizeWayForPayAmount(input.transaction.fee) }),
        rawPayload: toNullableJson(paymentReportingPayload(input.transaction)),
      },
      create: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        paymentIntegrationId: input.paymentIntegrationId,
        provider: WAYFORPAY_PROVIDER,
        paymentKind: resolveWayForPayPaymentKind(input.transaction.transactionType),
        externalPaymentId,
        amount,
        currency,
        occurredAt,
        externalCustomerId: buildWayForPayCustomerId(input.transaction),
        customerEmail,
        sourceType: 'payment_system',
        sourceLabel,
        metadata: toNullableJson({ fee: normalizeWayForPayAmount(input.transaction.fee) }),
        rawPayload: toNullableJson(paymentReportingPayload(input.transaction)),
      },
    });
  }

  private async upsertRefundRecord(connection: PaymentConnection, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    paymentRecord: { id: string; externalPaymentId: string; currency: string };
    status: WayForPayCheckStatusResponse;
    personId: string;
    observedAt: Date;
  }) {
    const state = normalizeWayForPayPaymentStatus(input.status.transactionStatus);
    if (state !== 'PAID' && state !== 'REFUNDED' && state !== 'PARTIALLY_REFUNDED') return null;

    // CHECK_STATUS exposes a cumulative refund, with one stable key per order.
    // The order amount cannot establish how much cash was returned.
    const amount = readMoney(input.status.refundAmount);
    if (!amount || amount.lt(0)) return null;
    const currency = requirePaymentCurrency(input.status.currency || input.paymentRecord.currency);
    if (currency !== input.paymentRecord.currency) throw new BadRequestError('WayForPay refund currency differs from payment');
    const externalRefundId = buildWayForPayRefundExternalId(input.paymentRecord.externalPaymentId);
    return prisma.$transaction(async (tx) => {
      if (!await lockPaymentConnection(tx, connection)) throw new ConflictError('WayForPay connection was superseded');
      getProviderSignal()?.throwIfAborted();
      await lockPayment(tx, input.paymentIntegrationId, input.paymentRecord.externalPaymentId);
      if (amount.isZero()) {
        await tx.paymentRefund.updateMany({
          where: {
            workspaceId: input.workspaceId,
            paymentIntegrationId: input.paymentIntegrationId,
            externalRefundId,
            OR: [{ stateObservedAt: null }, { stateObservedAt: { lt: input.observedAt } }],
          },
          data: { state: 'CANCELED', stateObservedAt: input.observedAt },
        });
      } else {
        const existing = await tx.paymentRefund.findUnique({
          where: { paymentIntegrationId_externalRefundId: { paymentIntegrationId: input.paymentIntegrationId, externalRefundId } },
          select: { occurredAt: true },
        });
        await writeObservedRefund(tx, {
          userId: input.userId,
          workspaceId: input.workspaceId,
          paymentIntegrationId: input.paymentIntegrationId,
          paymentRecordId: input.paymentRecord.id,
          personId: input.personId,
          provider: WAYFORPAY_PROVIDER,
          externalRefundId,
          externalPaymentId: input.paymentRecord.externalPaymentId,
          amount,
          currency,
          occurredAt: existing?.occurredAt ?? resolveWayForPayOccurredAt(input.status),
          state: 'SETTLED',
          stateObservedAt: input.observedAt,
          reason: input.status.transactionStatus,
          metadata: toNullableJson({ refundAmount: input.status.refundAmount, transactionStatus: input.status.transactionStatus }),
          rawPayload: toNullableJson(paymentReportingPayload(input.status)),
        });
      }
      await identityResolutionService.recalculatePersonRevenue(input.userId, input.workspaceId, input.personId, tx);
      return amount.gt(0);
    });
  }

  private async recordAttributedPurchase(tx: Prisma.TransactionClient, input: {
    userId: string;
    workspaceId: string;
    paymentRecord: {
      externalPaymentId: string;
      amount: unknown;
      currency: string;
      occurredAt: Date;
    };
    transaction: WayForPayTransaction;
    merchantAccount: string;
  }) {
    const orderReference = normalizeOptionalText(input.transaction.orderReference);
    const customerEmail = normalizeWayForPayEmail(input.transaction.email);
    const customerPhone = normalizeWayForPayPhone(input.transaction.phone);

    return adPulseEventStoreService.recordPurchase({
      tenantId: input.userId,
      workspaceId: input.workspaceId,
      email: customerEmail,
      externalIdentities: [
        customerPhone ? { type: 'phone', value: customerPhone } : null,
        orderReference ? { type: 'wayforpay_order_reference', value: orderReference } : null,
      ].filter((item): item is { type: string; value: string } => Boolean(item)),
      provider: WAYFORPAY_PROVIDER_DB,
      purchaseKind: resolveWayForPayPaymentKind(input.transaction.transactionType),
      externalId: input.paymentRecord.externalPaymentId,
      amount: readMoney(input.paymentRecord.amount) ?? 0,
      currency: input.paymentRecord.currency,
      occurredAt: input.paymentRecord.occurredAt,
      sourceApp: 'express',
      sourcePlatform: 'web',
      metadata: {
        merchantAccount: input.merchantAccount,
        orderReference,
        paymentSystem: normalizeOptionalText(input.transaction.paymentSystem),
        transactionStatus: normalizeOptionalText(input.transaction.transactionStatus),
        reasonCode: normalizeWayForPayReasonCode(input.transaction.reasonCode),
      },
      rawPayload: paymentReportingPayload(input.transaction),
    }, tx);
  }

  async connect(scope: PaymentTenantScope, input: WayForPayConnectInput) {
    const credentials = normalizeWayForPayCredentials(input);
    const attempt = await beginPaymentConnection(scope, WAYFORPAY_PROVIDER_DB);
    try {
      await this.listTransactions(credentials, {
        start: new Date(Date.now() - 24 * 60 * 60 * 1000),
        end: new Date(),
      });
      await promotePaymentConnection(attempt, {
        externalAccountId: credentials.merchantAccount,
        accountName: credentials.merchantAccount,
        encryptedApiKey: encryptJson(credentials),
        connectedAt: attempt.connectedAt || new Date(),
        metadata: toNullableJson({ merchantAccount: credentials.merchantAccount }),
      });
    } catch (error) {
      await abandonPaymentConnection(attempt);
      throw error;
    }

    try {
      await this.syncPayments(scope, WAYFORPAY_HISTORY_SYNC_DAYS, attempt.generation + 1);
    } catch (error) {
      logger.warn('wayforpay_payment_initial_sync_failed', { workspaceId: scope.workspaceId, paymentIntegrationId: attempt.id, error });
    }

    return this.getOverview(scope);
  }

  async disconnect(scope: PaymentTenantScope) {
    const integration = await prisma.paymentIntegration.findUnique({
      where: paymentIntegrationWhere(scope, WAYFORPAY_PROVIDER_DB),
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

  private async syncWindow(connection: PaymentConnection, input: {
    userId: string;
    workspaceId: string;
    paymentIntegrationId: string;
    merchantAccount: string;
    accountLabel: string;
    credentials: WayForPayCredentials;
    start: Date;
    end: Date;
  }) {
    const transactions = await this.listTransactions(input.credentials, {
      start: input.start,
      end: input.end,
    });
    let storedPaymentCount = 0;
    let storedRefundCount = 0;

    for (const transaction of transactions) {
      getProviderSignal()?.throwIfAborted();
      const observation = await prisma.$transaction(async (tx) => {
        if (!await lockPaymentConnection(tx, connection)) throw new ConflictError('WayForPay connection was superseded');
        getProviderSignal()?.throwIfAborted();
        const paymentRecord = await this.upsertPaymentRecord(tx, { ...input, transaction });
        if (!paymentRecord) return null;

        const purchase = await this.recordAttributedPurchase(tx, { ...input, paymentRecord, transaction });
        const { person } = await identityResolutionService.resolvePerson({
          projectId: input.userId,
          workspaceId: input.workspaceId,
          provider: WAYFORPAY_PROVIDER,
          providerAccountId: input.merchantAccount,
          providerUserId: buildWayForPayCustomerId(transaction),
          externalId: paymentRecord.externalPaymentId,
          email: normalizeWayForPayEmail(transaction.email),
          phone: normalizeWayForPayPhone(transaction.phone),
          identityConfidence: 'strong',
          rawPayload: paymentReportingPayload(transaction),
          occurredAt: paymentRecord.occurredAt,
          metadata: { merchantAccount: input.merchantAccount, orderReference: normalizeOptionalText(transaction.orderReference) },
        }, tx);
        await tx.paymentRecord.update({ where: { id: paymentRecord.id }, data: { personId: person.id } });
        await adPulseEventStoreService.linkPurchaseToPerson(input.workspaceId, purchase.id, person.id, tx);
        await identityResolutionService.recalculatePersonRevenue(input.userId, input.workspaceId, person.id, tx);
        getProviderSignal()?.throwIfAborted();
        return { paymentRecord, personId: person.id };
      });
      if (!observation) continue;
      storedPaymentCount += 1;

      const orderReference = normalizeOptionalText(transaction.orderReference);
      const observedAt = new Date();
      const refundRecord = orderReference && await this.upsertRefundRecord(connection, {
        userId: input.userId,
        workspaceId: input.workspaceId,
        paymentIntegrationId: input.paymentIntegrationId,
        ...observation,
        status: await this.checkStatus(input.credentials, orderReference),
        observedAt,
      });
      if (refundRecord) {
        storedRefundCount += 1;
      }
    }

    return {
      storedPaymentCount,
      storedRefundCount,
    };
  }

  private async syncPayments(scope: PaymentTenantScope, historyDays: number, generation?: number) {
    const integration = await this.requireConnectedIntegration(scope);
    if (generation !== undefined && integration.generation !== generation) throw new ConflictError('WayForPay connection was superseded');
    const credentials = decryptJson<WayForPayCredentials>(integration.encryptedApiKey);
    if (!credentials?.merchantAccount || !credentials.secretKey) {
      throw new BadRequestError('Reconnect WayForPay before syncing payments');
    }

    const now = new Date();
    const start = new Date(now.getTime() - historyDays * 24 * 60 * 60 * 1000);
    const windows = buildWindows({ start, end: now });
    let storedPaymentCount = 0;
    let storedRefundCount = 0;

    try {
      for (const window of windows) {
        const result = await this.syncWindow(integration, {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          paymentIntegrationId: integration.id,
          merchantAccount: credentials.merchantAccount,
          accountLabel: integration.accountName || credentials.merchantAccount,
          credentials,
          start: window.start,
          end: window.end,
        });
        storedPaymentCount += result.storedPaymentCount;
        storedRefundCount += result.storedRefundCount;
      }
    } catch (error) {
      if (shouldRequireReconnect(error)) {
        await prisma.paymentIntegration.updateMany({
          where: paymentConnectionBefore(integration, now),
          data: { status: 'RECONNECT_REQUIRED', reconnectRequiredAt: new Date() },
        });
      }
      throw error;
    }

    getProviderSignal()?.throwIfAborted();
    if (await markPaymentSyncComplete(integration, now, 'wayforpay')) await reportProviderSyncCompleted({ id: scope.workspaceId, ownerUserId: scope.userId }, 'wayforpay');

    return {
      dateFrom: toIsoDate(start),
      dateTo: toIsoDate(now),
      storedPaymentCount,
      storedRefundCount,
    };
  }

  async syncRecent(scope: PaymentTenantScope, days = WAYFORPAY_RECENT_SYNC_DAYS) {
    return this.syncPayments(scope, days);
  }

  async syncAll(scope: PaymentTenantScope) {
    return this.syncPayments(scope, WAYFORPAY_HISTORY_SYNC_DAYS);
  }

}

export const wayForPayPaymentService = new WayForPayPaymentService();
