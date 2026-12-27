import { calendarLabelFilter, reportingTimestampFilter } from '../reportContract/reportCalendar';
import { createHash } from 'node:crypto';
import type { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { identityResolutionService } from '../events/identityResolutionService';
import { DailyHistoryService } from '../history/dailyHistoryService';
import { PaymentDailyAggregationService } from './paymentDailyAggregationService';
import { PURCHASE_AMOUNT_DECIMALS, splitAmount } from '../attribution/attributionCredits';
import { decodePaymentUnits, MoneyDecimal, readMoney, stripeAmount, stripeRefundState } from '../money/paymentMoney';
import { readMetadataRecord } from './paymentUtils';
import type { PaymentTenantScope } from './paymentWorkspaceScope';

const zero = new MoneyDecimal(0);

function stripeRepairAmount(
  value: unknown, currency: string, stored: Prisma.Decimal,
) {
  const decoded = stripeAmount(value, currency);
  if (!decoded || !decoded.gt(0)) return null;
  // Repair a proven match to either the old decoder or the canonical value.
  return stored.eq(decoded) || stored.eq(decodePaymentUnits(value, 2) ?? zero) ? decoded : null;
}

function purchaseExternalIds(userId: string, externalId: string) {
  const prefix = createHash('sha256').update(userId).digest('hex').slice(0, 16);
  return [externalId, `t_${prefix}:${externalId}`.slice(0, 500)];
}

export async function reconcilePaymentHistory(
  scope: PaymentTenantScope,
  options: { startDate: string; endDate: string; apply?: boolean },
) {
  const parseDay = (value: string) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new Error('Reconciliation dates must be valid YYYY-MM-DD values');
    }
    return date;
  };
  const start = parseDay(options.startDate);
  const end = parseDay(options.endDate);
  const days = (end.getTime() - start.getTime()) / 86_400_000 + 1;
  if (days < 1 || days > 366) throw new Error('Choose a reconciliation window of 1 to 366 days');
  const range = { start: options.startDate, end: options.endDate };

  return prisma.$transaction(async (tx) => {
    if (!options.apply) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const owner = await tx.workspace.findFirst({ where: { id: scope.workspaceId, ownerUserId: scope.userId }, select: { id: true } });
    if (!owner) throw new Error('Workspace and data owner do not match');

    const config = await tx.reportConfig.findFirst({ where: scope, select: { timezone: true } });
    const timezone = config?.timezone || 'UTC';
    const occurredAt = reportingTimestampFilter(range, timezone);
    const [payments, refunds, dayRows] = await Promise.all([
      tx.paymentRecord.findMany({ where: { ...scope, occurredAt } }),
      tx.paymentRefund.findMany({ where: { ...scope, occurredAt } }),
      tx.adPulseDailyPaymentMetric.count({ where: { ...scope, date: calendarLabelFilter(range) } }),
    ]);
    const result = {
      mode: options.apply ? 'apply' : 'dry-run',
      paymentsScanned: payments.length,
      refundsScanned: refunds.length,
      dailyRowsInScope: dayRows,
      stripePaymentsToChange: 0,
      stripeRefundsToChange: 0,
      linkedPurchasesToChange: 0,
      creditsToChange: 0,
      unresolvedStripePayments: 0,
      unresolvedStripeRefunds: 0,
      legacyProviderPayments: {} as Record<string, number>,
      legacyProviderRefunds: {} as Record<string, number>,
      personsToRefresh: 0,
    };
    const people = new Set<string>();

    for (const payment of payments) {
      if (payment.personId) people.add(payment.personId);
      if (payment.provider !== 'stripe') {
        result.legacyProviderPayments[payment.provider] = (result.legacyProviderPayments[payment.provider] ?? 0) + 1;
        continue;
      }

      const metadata = readMetadataRecord(payment.metadata);
      const raw = readMetadataRecord(payment.rawPayload);
      const amount = stripeRepairAmount(metadata?.amountCaptured ?? raw?.amount_captured, payment.currency, payment.amount);
      if (!amount) {
        result.unresolvedStripePayments += 1;
        continue;
      }
      if (!payment.amount.eq(amount)) {
        result.stripePaymentsToChange += 1;
        if (options.apply) await tx.paymentRecord.update({ where: { id: payment.id }, data: { amount } });
      }

      const purchases = await tx.adPulsePurchase.findMany({
        where: {
          workspaceId: scope.workspaceId,
          provider: { in: ['stripe', 'STRIPE'] },
          externalId: { in: purchaseExternalIds(scope.userId, payment.externalPaymentId) },
          currency: payment.currency,
        },
        include: { attributionCredits: { orderBy: [{ model: 'asc' }, { touchId: 'asc' }] } },
      });

      for (const purchase of purchases) {
        if (purchase.personId) people.add(purchase.personId);
        if (!purchase.amount.eq(amount)) {
          result.linkedPurchasesToChange += 1;
          if (options.apply) {
            await tx.adPulsePurchase.update({ where: { id: purchase.id }, data: { amount } });
            await tx.personEvent.updateMany({
              where: { workspaceId: scope.workspaceId, adPulsePurchaseId: purchase.id, currency: payment.currency },
              data: { amount: amount.toNumber() },
            });
            await tx.attributedConversion.updateMany({
              where: {
                workspaceId: scope.workspaceId,
                conversionEvent: { purchaseId: purchase.id, type: 'purchase_completed' },
                currency: payment.currency,
                revenueAmount: purchase.amount,
              },
              data: { revenueAmount: amount },
            });
            const conversions = await tx.attributedConversion.findMany({
              where: { workspaceId: scope.workspaceId, conversionEvent: { purchaseId: purchase.id, type: 'purchase_completed' }, currency: payment.currency, revenueAmount: amount },
              select: { attributionModel: true, credits: { select: { id: true, share: true }, orderBy: { position: 'asc' } } },
            });
            for (const { attributionModel, credits } of conversions) {
              const parts = splitAmount(amount, credits.map(({ share }) => attributionModel === 'linear' ? 1 : share), PURCHASE_AMOUNT_DECIMALS);
              for (const [index, credit] of credits.entries()) {
                await tx.attributedConversionCredit.update({ where: { id: credit.id }, data: { revenueAmount: parts[index] } });
              }
            }
          }
        }
        const groups = new Map<string, typeof purchase.attributionCredits>();
        for (const credit of purchase.attributionCredits) {
          const group = groups.get(credit.model) ?? [];
          group.push(credit);
          groups.set(credit.model, group);
        }
        for (const credits of groups.values()) {
          const weight = credits.reduce((total, credit) => total.plus(readMoney(credit.credit) ?? zero), zero);
          if (!weight.gt(0)) continue;
          let allocated = zero;
          for (const [index, credit] of credits.entries()) {
            const revenueCredit = index === credits.length - 1
              ? amount.minus(allocated)
              : amount.times(credit.credit).div(weight).toDecimalPlaces(9, MoneyDecimal.ROUND_DOWN);
            allocated = allocated.plus(revenueCredit);
            if (credit.revenueCredit.eq(revenueCredit)) continue;
            result.creditsToChange += 1;
            if (options.apply) await tx.adPulsePurchaseAttributionCredit.update({ where: { id: credit.id }, data: { revenueCredit } });
          }
        }
      }
    }

    for (const refund of refunds) {
      if (refund.personId) people.add(refund.personId);
      if (refund.provider !== 'stripe') {
        result.legacyProviderRefunds[refund.provider] = (result.legacyProviderRefunds[refund.provider] ?? 0) + 1;
        continue;
      }
      const metadata = readMetadataRecord(refund.metadata);
      const raw = readMetadataRecord(refund.rawPayload);
      const amount = stripeRepairAmount(metadata?.providerAmount ?? raw?.amount, refund.currency, refund.amount);
      const snapshotStatus = metadata?.status ?? raw?.status;
      const state = refund.stateObservedAt ? refund.state
        : stripeRefundState(typeof snapshotStatus === 'string' ? snapshotStatus : null);
      if (!amount || state === 'UNKNOWN') result.unresolvedStripeRefunds += 1;
      if ((!amount || refund.amount.eq(amount)) && refund.state === state) continue;
      result.stripeRefundsToChange += 1;
      if (options.apply) {
        await tx.paymentRefund.update({
          where: { id: refund.id },
          data: { ...(amount ? { amount } : {}), state },
        });
      }
    }

    result.personsToRefresh = people.size;
    if (options.apply) {
      for (const personId of people) {
        await identityResolutionService.recalculatePersonRevenue(scope.userId, scope.workspaceId, personId, tx);
      }
      // Replace the scope so stale refund-only buckets cannot survive a correction.
      await new PaymentDailyAggregationService(new DailyHistoryService(tx), tx)
        .aggregateForUser(scope, days, end, { endDate: range.end, timezone, updateSyncState: false, pruneStaleRows: true });
    }
    return result;
  }, { isolationLevel: 'Serializable', timeout: 120_000 });
}
