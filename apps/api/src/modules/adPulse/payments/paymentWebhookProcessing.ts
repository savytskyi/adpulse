import { randomUUID } from 'node:crypto';

import { Prisma, type PaymentIntegration } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { getProviderSignal } from '../../../lib/providerRequests';
import { lockPaymentConnection, paymentConnectionBefore } from './paymentConnectionGeneration';

export class PaymentWebhookInProgressError extends Error {
  readonly statusCode = 503;
}

export async function processMobilePaymentWebhook(
  integration: PaymentIntegration,
  externalEventId: string,
  initialEventType: string,
  ingest: () => Promise<{ eventType: string | null; persist?: (tx: Prisma.TransactionClient) => Promise<void> }>,
) {
  const startedAt = new Date();
  const claim = await claimPaymentWebhook(integration, externalEventId, initialEventType, 10 * 60 * 1000);
  if (!claim) return { received: true, duplicate: true };

  try {
    const { eventType, persist } = await ingest();
    getProviderSignal()?.throwIfAborted();
    await persistClaimedPaymentWebhook(claim, 'PROCESSED', async (tx) => {
      await persist?.(tx);
      await tx.paymentIntegration.updateMany({
        where: paymentConnectionBefore(integration, startedAt),
        data: { status: 'CONNECTED', lastSyncedAt: startedAt, reconnectRequiredAt: null },
      });
      getProviderSignal()?.throwIfAborted();
    });
    return { received: true, duplicate: false, eventType };
  } catch (error) {
    await failPaymentWebhookClaim(claim);
    throw error;
  }
}

export async function claimPaymentWebhook(
  integration: PaymentIntegration,
  externalEventId: string,
  eventType: string,
  reclaimAfterMs: number,
) {
  const key = { paymentIntegrationId: integration.id, externalEventId };
  const processingAttemptId = randomUUID();
  const claim = { ...key, workspaceId: integration.workspaceId, processingAttemptId, processedAt: null };
  const connection = { id: integration.id, generation: integration.generation,
    workspaceId: integration.workspaceId, externalAccountId: integration.externalAccountId };
  const acquired = { where: claim, connection };
  const data = { status: 'PROCESSING', processingAttemptId, eventType, payload: Prisma.JsonNull };
  try {
    await prisma.paymentWebhookEvent.create({
      data: { ...key, ...data, workspaceId: integration.workspaceId, provider: integration.provider },
    });
    return acquired;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
  }

  const reclaimed = await prisma.paymentWebhookEvent.updateMany({
    where: {
      ...key,
      workspaceId: integration.workspaceId,
      processedAt: null,
      OR: [
        { status: { in: ['RECEIVED', 'FAILED', 'SUPERSEDED'] } },
        { status: 'PROCESSING', updatedAt: { lt: new Date(Date.now() - reclaimAfterMs) } },
      ],
    },
    data,
  });
  if (reclaimed.count) return acquired;

  const receipt = await prisma.paymentWebhookEvent.findUnique({
    where: { paymentIntegrationId_externalEventId: key },
    select: { processedAt: true },
  });
  if (receipt?.processedAt) return null;
  throw new PaymentWebhookInProgressError('Payment webhook is already processing');
}

type WebhookClaim = NonNullable<Awaited<ReturnType<typeof claimPaymentWebhook>>>;

export async function persistClaimedPaymentWebhook<T>(
  claim: WebhookClaim,
  status: 'PROCESSED' | 'UNSUPPORTED' | 'FAILED',
  persist: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return prisma.$transaction(async (tx) => {
    const active = await lockPaymentConnection(tx, claim.connection);
    const receipt = await tx.paymentWebhookEvent.updateMany({
      where: claim.where,
      data: { status: active ? status : 'SUPERSEDED', processedAt: active && status !== 'FAILED' ? new Date() : null, processingAttemptId: null },
    });
    if (!receipt.count) throw new PaymentWebhookInProgressError('Payment webhook claim was superseded');
    return active ? persist(tx) : undefined;
  });
}

export async function failPaymentWebhookClaim(claim: WebhookClaim) {
  await prisma.paymentWebhookEvent.updateMany({
    where: claim.where,
    data: { status: 'FAILED', processingAttemptId: null },
  });
}
