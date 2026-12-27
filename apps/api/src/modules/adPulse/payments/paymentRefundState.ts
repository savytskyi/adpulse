import type { Prisma } from '../../../generated/prisma/client';

// A provider snapshot can finish processing after a newer snapshot. Keep the
// order check in the UPDATE so it also applies to concurrent webhooks and sync.
export async function writeObservedRefund(
  tx: Prisma.TransactionClient,
  data: Prisma.PaymentRefundCreateManyInput & { stateObservedAt: Date },
) {
  const { paymentIntegrationId, externalRefundId, workspaceId, userId, provider, ...update } = data;
  await tx.paymentRefund.createMany({ data, skipDuplicates: true });
  await tx.paymentRefund.updateMany({
    where: {
      paymentIntegrationId,
      externalRefundId,
      workspaceId,
      OR: [{ stateObservedAt: null }, { stateObservedAt: { lt: data.stateObservedAt } }],
    },
    data: update,
  });
}

export async function lockPayment(tx: Prisma.TransactionClient, integrationId: string, externalPaymentId: string) {
  // A refund arriving during the original payment write must see its person linkage.
  const key = JSON.stringify([integrationId, externalPaymentId]);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}
