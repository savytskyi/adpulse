import { calendarLabelFilter, reportingTimestampFilter, shiftDateString, zonedDateString } from '../reportContract/reportCalendar';
import type { Prisma } from '../../../generated/prisma/client';
import { MoneyDecimal, paymentPayerKey, paymentPayerPersonSelect, readMoney, stripeAmount } from '../money/paymentMoney';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { SchedulerLockLostError } from '../../../lib/schedulerLock';
import type { CollectionRunOptions } from '../history/collectionState';
import { hasActiveWorkspaceSubscription, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import {
  DailyHistoryService,
  HISTORY_ACCOUNT_SCOPE_ID,
  type DailyPaymentMetricInput,
  toDailyHistoryDateString,
} from '../history/dailyHistoryService';
import { moneyToNumber } from '../money/paymentMoney';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

const DEFAULT_PAYMENT_HISTORY_INITIAL_DAYS = 90;
const DEFAULT_PAYMENT_HISTORY_ROLLING_DAYS = 30;

type PaymentRecordForAggregation = {
  userId: string;
  workspaceId: string;
  paymentIntegrationId: string;
  provider: string;
  paymentKind: string;
  amount: unknown;
  currency: string;
  occurredAt: Date;
  externalPaymentId: string;
  personId?: string | null;
  person?: Parameters<typeof paymentPayerKey>[0]['person'];
  externalCustomerId: string | null;
  customerEmail: string | null;
  customerName: string | null;
  sourceType: string | null;
  sourceLabel: string | null;
  productId: string | null;
  productName: string | null;
  priceId: string | null;
  priceName: string | null;
  subscriptionId: string | null;
  invoiceId: string | null;
  paymentLinkId: string | null;
  metadata: unknown;
  rawPayload: unknown;
  paymentIntegration?: {
    id: string;
    externalAccountId: string | null;
    accountName: string | null;
    metadata?: unknown;
  } | null;
};

type PaymentRefundForAggregation = {
  userId: string;
  workspaceId: string;
  paymentIntegrationId: string;
  provider: string;
  amount: unknown;
  currency: string;
  occurredAt: Date;
  externalRefundId: string;
  state?: string;
  externalPaymentId: string | null;
  reason: string | null;
  metadata: unknown;
  rawPayload: unknown;
  paymentRecord?: {
    externalPaymentId: string;
    productId: string | null;
    productName: string | null;
    priceId: string | null;
    priceName: string | null;
    subscriptionId: string | null;
    paymentKind: string;
  } | null;
  paymentIntegration?: {
    id: string;
    externalAccountId: string | null;
    accountName: string | null;
    metadata?: unknown;
  } | null;
};

type PaymentBucket = {
  userId: string;
  workspaceId: string;
  source: string;
  integrationId: string;
  accountScopeId: string;
  date: string;
  currency: string;
  grossRevenue: Prisma.Decimal;
  refunds: Prisma.Decimal;
  ordersCount: number;
  paidOrdersCount: number;
  refundedOrdersCount: number;
  fees: Prisma.Decimal;
  taxes: Prisma.Decimal;
  discounts: Prisma.Decimal;
  chargebacks: Prisma.Decimal;
  uniqueCustomerKeys: Set<string>;
  unidentifiedPaymentCount: number;
  paymentIds: Set<string>;
  refundIds: Set<string>;
  paymentRows: PaymentRecordForAggregation[];
  refundRows: PaymentRefundForAggregation[];
};

function resolvePositiveDays(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeSource(value: string) {
  return value.trim().toLowerCase() || 'other';
}

function normalizeCurrency(value: string) {
  return value.trim().toUpperCase() || 'UNKNOWN';
}

function resolveAccountScopeId(integration?: { id: string; externalAccountId: string | null; accountName: string | null } | null) {
  return integration?.externalAccountId?.trim() || integration?.accountName?.trim() || integration?.id || HISTORY_ACCOUNT_SCOPE_ID;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readNestedRecord(value: unknown, key: string) {
  return readRecord(readRecord(value)?.[key]);
}

function normalizeText(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function firstText(...values: unknown[]) {
  for (const value of values) {
    const normalized = normalizeText(value);
    if (normalized) return normalized;
  }
  return null;
}

function firstNumber(...values: unknown[]) {
  for (const value of values) {
    const normalized = normalizeNumber(value);
    if (normalized !== null) return normalized;
  }
  return null;
}

function incrementCount(map: Record<string, number>, key: string | null | undefined, by = 1) {
  const normalized = key?.trim() || 'unknown';
  map[normalized] = (map[normalized] || 0) + by;
}

/** Adds money as decimals, so that cents do not drift. The stored JSON keeps plain numbers. */
function addMoney(total: number | Prisma.Decimal, amount: unknown) {
  return new MoneyDecimal(total).plus(readMoney(amount) ?? 0);
}

function addAmount(map: Record<string, number>, key: string | null | undefined, amount: unknown) {
  const normalized = key?.trim() || 'unknown';
  map[normalized] = addMoney(map[normalized] || 0, amount).toNumber();
}

/** The processing fee that the source reported with the payment, in the currency of the payment. Null when it named none. */
export function readPaymentFee(payment: Pick<PaymentRecordForAggregation, 'provider' | 'currency' | 'metadata' | 'rawPayload'>) {
  const metadata = readRecord(payment.metadata);
  const balanceTransaction = readNestedRecord(payment.rawPayload, 'balance_transaction');
  const explicit = firstNumber(metadata?.fee, metadata?.fees);
  if (explicit !== null) return explicit;
  if (payment.provider !== 'stripe' || normalizeText(balanceTransaction?.currency)?.toUpperCase() !== payment.currency) return null;
  return stripeAmount(balanceTransaction?.fee, payment.currency)?.toNumber() ?? null;
}

function readPaymentTax(payment: PaymentRecordForAggregation) {
  const metadata = readRecord(payment.metadata);
  const raw = readRecord(payment.rawPayload);
  const invoice = readNestedRecord(payment.rawPayload, 'invoice');
  const explicit = firstNumber(metadata?.tax, metadata?.taxAmount, raw?.tax, raw?.tax_amount);
  if (explicit !== null) return explicit;
  return payment.provider === 'stripe' ? stripeAmount(invoice?.tax, payment.currency)?.toNumber() ?? null : null;
}

function readPaymentDiscount(payment: PaymentRecordForAggregation) {
  const metadata = readRecord(payment.metadata);
  const raw = readRecord(payment.rawPayload);
  const invoice = readNestedRecord(payment.rawPayload, 'invoice');
  const explicit = firstNumber(metadata?.discount, metadata?.discountAmount, raw?.discount, raw?.discount_amount);
  if (explicit !== null) return explicit;
  return payment.provider === 'stripe' ? stripeAmount(invoice?.discount, payment.currency)?.toNumber() ?? null : null;
}

function readSettlementCurrency(record: { currency: string; metadata: unknown; rawPayload: unknown }) {
  const metadata = readRecord(record.metadata);
  const raw = readRecord(record.rawPayload);
  const balanceTransaction = readNestedRecord(record.rawPayload, 'balance_transaction');
  return normalizeCurrency(firstText(
    metadata?.settlementCurrency,
    metadata?.settlement_currency,
    raw?.settlementCurrency,
    raw?.settlement_currency,
    balanceTransaction?.currency,
    record.currency,
  ) || record.currency);
}

function readCustomerCountry(payment: PaymentRecordForAggregation) {
  const metadata = readRecord(payment.metadata);
  const raw = readRecord(payment.rawPayload);
  const billingDetails = readNestedRecord(payment.rawPayload, 'billing_details');
  const billingAddress = readRecord(billingDetails?.address);
  const customerDetails = readNestedRecord(payment.rawPayload, 'customer_details');
  const customerAddress = readRecord(customerDetails?.address);
  const paymentMethodDetails = readNestedRecord(payment.rawPayload, 'payment_method_details');
  const card = readRecord(paymentMethodDetails?.card);
  return firstText(
    metadata?.country,
    metadata?.customerCountry,
    metadata?.customer_country,
    raw?.country,
    raw?.customer_country,
    billingAddress?.country,
    customerAddress?.country,
    card?.country,
  );
}

/** What the source itself said about a payment. Null when it said nothing, which does not prove a first payment. */
export function readRecurrenceEvidence(payment: Pick<PaymentRecordForAggregation, 'metadata' | 'rawPayload'>): 'recurring' | 'new' | null {
  const metadata = readRecord(payment.metadata);
  const raw = readRecord(payment.rawPayload);
  const invoice = readNestedRecord(payment.rawPayload, 'invoice');
  const eventType = firstText(metadata?.eventType, raw?.eventType, raw?.type);
  const billingReason = firstText(metadata?.billingReason, metadata?.billing_reason, invoice?.billing_reason);

  if (billingReason && /cycle|renew|recurring/.test(billingReason)) return 'recurring';
  if (eventType && /renew|did_renew|subscription_renew/.test(eventType)) return 'recurring';
  if (billingReason && /create|start/.test(billingReason)) return 'new';
  return null;
}

function classifyPurchaseRecurrence(payment: PaymentRecordForAggregation) {
  const evidence = readRecurrenceEvidence(payment);
  if (evidence) return evidence;
  const paymentKind = String(payment.paymentKind || '').toLowerCase();
  if (!payment.subscriptionId || /one[_-]?time|purchase/.test(paymentKind)) return 'new';
  if (/subscription/.test(paymentKind)) return 'recurring';
  return 'unknown';
}

function isChargebackRefund(refund: PaymentRefundForAggregation) {
  const metadata = readRecord(refund.metadata);
  const raw = readRecord(refund.rawPayload);
  const reason = firstText(refund.reason, metadata?.reason, metadata?.status, raw?.reason, raw?.status, raw?.type);
  return Boolean(reason && /chargeback|dispute/.test(reason.toLowerCase()));
}

function summarizePaymentDimensions(bucket: PaymentBucket) {
  const paymentKinds: Record<string, number> = {};
  const purchaseRecurrence: Record<string, number> = {};
  const products: Record<string, { productId: string | null; productName: string | null; count: number; grossRevenue: number }> = {};
  const plans: Record<string, { priceId: string | null; priceName: string | null; count: number; grossRevenue: number }> = {};
  const settlementCurrencies: Record<string, number> = {};
  const customerCountries: Record<string, number> = {};
  const sourceTypes: Record<string, number> = {};
  const chargebacks: Record<string, number> = {};

  bucket.paymentRows.forEach((payment) => {
    incrementCount(paymentKinds, payment.paymentKind);
    incrementCount(purchaseRecurrence, classifyPurchaseRecurrence(payment));
    incrementCount(settlementCurrencies, readSettlementCurrency(payment));
    incrementCount(customerCountries, readCustomerCountry(payment));
    incrementCount(sourceTypes, payment.sourceType);

    const productKey = payment.productId || payment.productName || 'unknown';
    products[productKey] = products[productKey] || { productId: payment.productId, productName: payment.productName, count: 0, grossRevenue: 0 };
    products[productKey].count += 1;
    products[productKey].grossRevenue = addMoney(products[productKey].grossRevenue, payment.amount).toNumber();

    const planKey = payment.priceId || payment.priceName || 'unknown';
    plans[planKey] = plans[planKey] || { priceId: payment.priceId, priceName: payment.priceName, count: 0, grossRevenue: 0 };
    plans[planKey].count += 1;
    plans[planKey].grossRevenue = addMoney(plans[planKey].grossRevenue, payment.amount).toNumber();
  });

  bucket.refundRows.forEach((refund) => {
    incrementCount(settlementCurrencies, readSettlementCurrency(refund));
    if (isChargebackRefund(refund)) {
      addAmount(chargebacks, refund.reason || 'chargeback', refund.amount);
    }
  });

  return {
    paymentKinds,
    purchaseRecurrence,
    products: Object.values(products),
    plans: Object.values(plans),
    settlementCurrencies,
    customerCountries,
    sourceTypes,
    chargebacks,
  };
}

function serializePayment(payment: PaymentRecordForAggregation) {
  return {
    externalPaymentId: payment.externalPaymentId,
    amount: moneyToNumber(payment.amount),
    currency: payment.currency,
    paymentKind: payment.paymentKind,
    purchaseRecurrence: classifyPurchaseRecurrence(payment),
    productId: payment.productId,
    productName: payment.productName,
    priceId: payment.priceId,
    priceName: payment.priceName,
    subscriptionId: payment.subscriptionId,
    invoiceId: payment.invoiceId,
    paymentLinkId: payment.paymentLinkId,
    sourceType: payment.sourceType,
    sourceLabel: payment.sourceLabel,
    settlementCurrency: readSettlementCurrency(payment),
    customerCountry: readCustomerCountry(payment),
    fee: readPaymentFee(payment),
    tax: readPaymentTax(payment),
    discount: readPaymentDiscount(payment),
    metadata: payment.metadata || null,
    rawPayload: payment.rawPayload || null,
  };
}

function serializeRefund(refund: PaymentRefundForAggregation) {
  return {
    externalRefundId: refund.externalRefundId,
    externalPaymentId: refund.externalPaymentId,
    amount: moneyToNumber(refund.amount),
    currency: refund.currency,
    reason: refund.reason,
    isChargeback: isChargebackRefund(refund),
    settlementCurrency: readSettlementCurrency(refund),
    paymentProductId: refund.paymentRecord?.productId || null,
    paymentProductName: refund.paymentRecord?.productName || null,
    paymentPriceId: refund.paymentRecord?.priceId || null,
    paymentPriceName: refund.paymentRecord?.priceName || null,
    paymentKind: refund.paymentRecord?.paymentKind || null,
    metadata: refund.metadata || null,
    rawPayload: refund.rawPayload || null,
  };
}

function buildBucketKey(input: Pick<PaymentBucket, 'workspaceId' | 'source' | 'integrationId' | 'accountScopeId' | 'date' | 'currency'>) {
  return [input.workspaceId, input.source, input.integrationId, input.accountScopeId, input.date, input.currency].join('\u0001');
}

function getOrCreateBucket(buckets: Map<string, PaymentBucket>, input: Pick<PaymentBucket, 'userId' | 'workspaceId' | 'source' | 'integrationId' | 'accountScopeId' | 'date' | 'currency'>) {
  const key = buildBucketKey(input);
  const existing = buckets.get(key);
  if (existing) {
    return existing;
  }

  const bucket: PaymentBucket = {
    ...input,
    grossRevenue: new MoneyDecimal(0),
    refunds: new MoneyDecimal(0),
    ordersCount: 0,
    paidOrdersCount: 0,
    refundedOrdersCount: 0,
    fees: new MoneyDecimal(0),
    taxes: new MoneyDecimal(0),
    discounts: new MoneyDecimal(0),
    chargebacks: new MoneyDecimal(0),
    uniqueCustomerKeys: new Set<string>(),
    unidentifiedPaymentCount: 0,
    paymentIds: new Set<string>(),
    refundIds: new Set<string>(),
    paymentRows: [],
    refundRows: [],
  };
  buckets.set(key, bucket);
  return bucket;
}

function bucketToDailyMetric(bucket: PaymentBucket): DailyPaymentMetricInput {
  const dimensions = summarizePaymentDimensions(bucket);

  return {
    userId: bucket.userId,
    workspaceId: bucket.workspaceId,
    source: bucket.source,
    integrationId: bucket.integrationId,
    accountScopeId: bucket.accountScopeId,
    date: bucket.date,
    currency: bucket.currency,
    grossRevenue: bucket.grossRevenue,
    refunds: bucket.refunds,
    netRevenue: bucket.grossRevenue.minus(bucket.refunds),
    fees: bucket.fees.isZero() ? null : bucket.fees,
    chargebacks: bucket.chargebacks.isZero() ? null : bucket.chargebacks,
    ordersCount: bucket.ordersCount,
    paidOrdersCount: bucket.paidOrdersCount,
    refundedOrdersCount: bucket.refundedOrdersCount,
    uniqueCustomers: bucket.uniqueCustomerKeys.size,
    rawMetrics: {
      paymentCount: bucket.paymentIds.size,
      unidentifiedPaymentCount: bucket.unidentifiedPaymentCount,
      refundCount: bucket.refundIds.size,
      fees: bucket.fees.toNumber(),
      taxes: bucket.taxes.toNumber(),
      discounts: bucket.discounts.toNumber(),
      chargebacks: bucket.chargebacks.toNumber(),
      dimensions,
      payments: bucket.paymentRows.map(serializePayment),
      refunds: bucket.refundRows.map(serializeRefund),
    },
  };
}

export class PaymentDailyAggregationService {
  constructor(
    private readonly historyService = new DailyHistoryService(),
    private readonly prismaClient: Prisma.TransactionClient = prisma,
  ) {}

  getInitialDays() {
    return resolvePositiveDays(process.env.ADPULSE_PAYMENT_HISTORY_INITIAL_DAYS, DEFAULT_PAYMENT_HISTORY_INITIAL_DAYS);
  }

  getRollingDays() {
    return resolvePositiveDays(process.env.ADPULSE_PAYMENT_HISTORY_ROLLING_DAYS, DEFAULT_PAYMENT_HISTORY_ROLLING_DAYS);
  }

  private async getReportingTimezone(scope: Pick<AdPulseTenantScope, 'userId' | 'workspaceId'>) {
    const config = await this.prismaClient.reportConfig.findFirst({ where: scope, select: { timezone: true } });
    return config?.timezone || 'UTC';
  }

  async aggregateForUser(scope: Pick<AdPulseTenantScope, 'userId' | 'workspaceId'>, days = this.getRollingDays(), now = new Date(), options?: { updateSyncState?: boolean; pruneStaleRows?: boolean; endDate?: string; timezone?: string }) {
    const { userId, workspaceId } = scope;
    const timezone = options?.timezone ?? await this.getReportingTimezone(scope);
    const end = options?.endDate ?? zonedDateString(now, timezone);
    const start = shiftDateString(end, -(days - 1));
    const range = { start, end };
    const occurredAt = reportingTimestampFilter(range, timezone);
    const [payments, refunds] = await Promise.all([
      this.prismaClient.paymentRecord.findMany({
        where: {
          userId,
          workspaceId,
          occurredAt,
        },
        include: {
          person: { select: paymentPayerPersonSelect },
          paymentIntegration: {
            select: { id: true, externalAccountId: true, accountName: true, metadata: true },
          },
        },
      }),
      this.prismaClient.paymentRefund.findMany({
        where: {
          userId,
          workspaceId,
          occurredAt,
        },
        include: {
          paymentIntegration: {
            select: { id: true, externalAccountId: true, accountName: true, metadata: true },
          },
          paymentRecord: {
            select: {
              externalPaymentId: true,
              productId: true,
              productName: true,
              priceId: true,
              priceName: true,
              subscriptionId: true,
              paymentKind: true,
            },
          },
        },
      }),
    ]) as [PaymentRecordForAggregation[], PaymentRefundForAggregation[]];

    const buckets = new Map<string, PaymentBucket>();

    payments.forEach((payment) => {
      const bucket = getOrCreateBucket(buckets, {
        userId: payment.userId,
        workspaceId,
        source: normalizeSource(payment.provider),
        integrationId: payment.paymentIntegrationId,
        accountScopeId: resolveAccountScopeId(payment.paymentIntegration),
        date: zonedDateString(payment.occurredAt, timezone),
        currency: normalizeCurrency(payment.currency),
      });
      bucket.grossRevenue = bucket.grossRevenue.plus(readMoney(payment.amount) ?? 0);
      bucket.ordersCount += 1;
      bucket.paidOrdersCount += 1;
      const payerKey = paymentPayerKey(payment);
      if (payerKey) bucket.uniqueCustomerKeys.add(payerKey);
      else bucket.unidentifiedPaymentCount += 1;
      bucket.paymentIds.add(payment.externalPaymentId);
      bucket.fees = addMoney(bucket.fees, readPaymentFee(payment));
      bucket.taxes = addMoney(bucket.taxes, readPaymentTax(payment));
      bucket.discounts = addMoney(bucket.discounts, readPaymentDiscount(payment));
      bucket.paymentRows.push(payment);
    });

    refunds.forEach((refund) => {
      const bucket = getOrCreateBucket(buckets, {
        userId: refund.userId,
        workspaceId,
        source: normalizeSource(refund.provider),
        integrationId: refund.paymentIntegrationId,
        accountScopeId: resolveAccountScopeId(refund.paymentIntegration),
        date: zonedDateString(refund.occurredAt, timezone),
        currency: normalizeCurrency(refund.currency),
      });
      if (refund.state && refund.state !== 'SETTLED') return;
      bucket.refunds = bucket.refunds.plus(readMoney(refund.amount) ?? 0);
      bucket.refundedOrdersCount += 1;
      bucket.refundIds.add(refund.externalRefundId);
      if (isChargebackRefund(refund)) {
        bucket.chargebacks = addMoney(bucket.chargebacks, refund.amount);
      }
      bucket.refundRows.push(refund);
    });

    const rows = Array.from(buckets.values(), (bucket) => ({ ...bucketToDailyMetric(bucket), timezone }));
    const result = await this.historyService.upsertDailyPaymentMetrics(rows);
    if (options?.pruneStaleRows) {
      const current = new Set(rows.map((row) => JSON.stringify([row.source, row.integrationId, row.accountScopeId, row.date, row.currency])));
      const stored = await this.prismaClient.adPulseDailyPaymentMetric.findMany({
        where: { userId, workspaceId, date: calendarLabelFilter(range) },
        select: { id: true, source: true, integrationId: true, accountScopeId: true, date: true, currency: true },
      });
      const stale = stored.filter((row) => !current.has(JSON.stringify([
        row.source, row.integrationId, row.accountScopeId, toDailyHistoryDateString(row.date), row.currency,
      ]))).map((row) => row.id);
      if (stale.length) {
        await this.prismaClient.adPulseDailyPaymentMetric.deleteMany({ where: { userId, workspaceId, id: { in: stale } } });
      }
    }
    const integrationIds = Array.from(new Set([...payments, ...refunds].map((record) => record.paymentIntegrationId)));

    if (options?.updateSyncState !== false) await Promise.all(integrationIds.map((integrationId) => this.historyService.recordSyncSuccess({
      userId,
      workspaceId,
      sourceType: 'PAYMENTS',
      source: 'payments',
      connectionId: integrationId,
      accountId: HISTORY_ACCOUNT_SCOPE_ID,
      lastSyncedDate: end,
    })));

    logger.info('payment_daily_history_aggregated', {
      userId,
      workspaceId,
      dateFrom: start,
      dateTo: end,
      paymentCount: payments.length,
      refundCount: refunds.filter((row) => !row.state || row.state === 'SETTLED').length,
      rowsUpserted: result.upserted,
      rowsSkipped: result.skipped,
    });

    return {
      ...result,
      paymentCount: payments.length,
      refundCount: refunds.filter((row) => !row.state || row.state === 'SETTLED').length,
      dateFrom: start,
      dateTo: end,
    };
  }

  private async refreshChangedHistoricalDays(scope: AdPulseTenantScope, days: number, now: Date, timezone: string, signal?: AbortSignal) {
    const startDate = shiftDateString(zonedDateString(now, timezone), -(days - 1));
    const { gte: start } = reportingTimestampFilter({ start: startDate, end: startDate }, timezone);
    const latest = await this.prismaClient.adPulseDailySyncState.findFirst({
      where: { ...scope, sourceType: 'PAYMENTS', source: 'payments', lastSuccessfulSyncAt: { not: null } },
      orderBy: { lastSuccessfulSyncAt: 'desc' },
      select: { lastSuccessfulSyncAt: true },
    });
    // Overlap the last run to cover updates between its ledger read and cursor write.
    const since = new Date(latest?.lastSuccessfulSyncAt
      ? latest.lastSuccessfulSyncAt.getTime() - 3_600_000
      : now.getTime() - 172_800_000);
    const dates = await this.prismaClient.$queryRaw<Array<{ date: string }>>`
      SELECT to_char(("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS date
      FROM "PaymentRecord"
      WHERE "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.userId}
        AND "updatedAt" >= ${since} AND "occurredAt" < ${start}
      UNION
      SELECT to_char(("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS date
      FROM "PaymentRefund"
      WHERE "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.userId}
        AND "updatedAt" >= ${since} AND "occurredAt" < ${start}
    `;
    for (const { date } of dates) {
      signal?.throwIfAborted();
      await this.aggregateForUser(scope, 1, now, { endDate: date, timezone, updateSyncState: false, pruneStaleRows: true });
    }
  }

  async aggregateRecentForAll(days = this.getRollingDays(), signal?: AbortSignal, { onlyIds, onIncomplete }: CollectionRunOptions = {}) {
    signal?.throwIfAborted();
    const integrations = await this.prismaClient.paymentIntegration.findMany({
      where: { status: 'CONNECTED', ...(onlyIds ? { workspaceId: { in: [...onlyIds] } } : {}) },
      select: { userId: true, workspaceId: true },
      distinct: ['userId', 'workspaceId'],
      orderBy: [{ userId: 'asc' }, { workspaceId: 'asc' }],
    });

    const processedWorkspaceIds = new Set<string>();

    for (const integration of integrations) {
      signal?.throwIfAborted();

      const scope = { userId: integration.userId, workspaceId: integration.workspaceId };

      if (processedWorkspaceIds.has(scope.workspaceId)) continue;

      if (!(await hasActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId }, workspaceSubscriptionMaintenanceOptions))) {
        continue;
      }

      try {
        const now = new Date();
        const timezone = await this.getReportingTimezone(scope);
        await this.refreshChangedHistoricalDays(scope, days, now, timezone, signal);
        await this.aggregateForUser(scope, days, now, { timezone });
        processedWorkspaceIds.add(scope.workspaceId);
      } catch (error) {
        if ((signal?.aborted && error === signal.reason) || error instanceof SchedulerLockLostError) {
          throw error;
        }

        onIncomplete?.(scope.workspaceId, error);
        await this.historyService.recordSyncFailure({
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          sourceType: 'PAYMENTS',
          source: 'payments',
          error,
        });
        logger.error('payment_daily_history_aggregation_failed', {
          stage: 'payments',
          outcome: 'failed',
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          error,
        });
      }
    }

    return [...processedWorkspaceIds];
  }
}
