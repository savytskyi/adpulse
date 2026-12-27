import { logger } from '../../../lib/logger';
import { hasActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';

type PaymentWebhookAccessInput = {
  eventType?: string | null;
  externalEventId?: string | null;
  paymentIntegrationId: string;
  provider: string;
  userId: string;
  workspaceId: string;
};

export async function shouldProcessPaymentWebhook(input: PaymentWebhookAccessInput) {
  if (await hasActiveWorkspaceSubscription({ id: input.workspaceId, ownerUserId: input.userId })) {
    return true;
  }

  logger.info('payment_webhook_skipped_inactive_subscription', {
    eventType: input.eventType || null,
    externalEventId: input.externalEventId || null,
    paymentIntegrationId: input.paymentIntegrationId,
    provider: input.provider,
    userId: input.userId,
    workspaceId: input.workspaceId,
  });

  return false;
}

export function skippedPaymentWebhookResponse(eventType?: string | null) {
  return {
    received: true,
    skipped: true,
    ...(eventType ? { eventType } : {}),
  };
}
