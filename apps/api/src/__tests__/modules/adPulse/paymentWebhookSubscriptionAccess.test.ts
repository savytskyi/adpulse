jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  hasActiveWorkspaceSubscription: jest.fn(),
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    info: jest.fn(),
  },
}));

import { logger } from '../../../lib/logger';
import { hasActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';
import {
  shouldProcessPaymentWebhook,
  skippedPaymentWebhookResponse,
} from '../../../modules/adPulse/payments/paymentWebhookSubscriptionAccess';

const mockedHasActiveWorkspaceSubscription = hasActiveWorkspaceSubscription as jest.MockedFunction<typeof hasActiveWorkspaceSubscription>;
const mockedLogger = logger as jest.Mocked<typeof logger>;

describe('paymentWebhookSubscriptionAccess', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allows payment webhooks for active subscriptions', async () => {
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(true);

    await expect(shouldProcessPaymentWebhook({
      paymentIntegrationId: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalEventId: 'evt_1',
      eventType: 'charge.succeeded',
    })).resolves.toBe(true);

    expect(mockedHasActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(mockedLogger.info).not.toHaveBeenCalled();
  });

  it('skips inactive subscriptions without throwing provider-retry errors', async () => {
    mockedHasActiveWorkspaceSubscription.mockResolvedValue(false);

    await expect(shouldProcessPaymentWebhook({
      paymentIntegrationId: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
      externalEventId: 'evt_1',
      eventType: 'charge.succeeded',
    })).resolves.toBe(false);

    expect(mockedLogger.info).toHaveBeenCalledWith('payment_webhook_skipped_inactive_subscription', {
      eventType: 'charge.succeeded',
      externalEventId: 'evt_1',
      paymentIntegrationId: 'payment-integration-1',
      provider: 'STRIPE',
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });
    expect(skippedPaymentWebhookResponse('charge.succeeded')).toEqual({
      received: true,
      skipped: true,
      eventType: 'charge.succeeded',
    });
  });
});
