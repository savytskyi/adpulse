jest.mock('../../../lib/database', () => ({
  $queryRaw: jest.fn(),
  adPulseEvent: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  adPulsePurchase: {
    findMany: jest.fn(),
  },
  conversation: {
    findMany: jest.fn(),
  },
  messagingConnection: {
    findMany: jest.fn(),
  },
  socialAudienceConnection: {
    findMany: jest.fn(),
  },
  paymentRecord: {
    findMany: jest.fn(),
  },
  person: {
    findFirst: jest.fn(),
  },
  telegramIntegration: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
  },
}));

import { createHash } from 'node:crypto';
import prisma from '../../../lib/database';
import { ConversationQueryService } from '../../../modules/adPulse/conversations/conversationQueryService';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

function tenantScopedExternalId(userId: string, externalId: string) {
  return `t_${createHash('sha256').update(userId).digest('hex').slice(0, 16)}:${externalId}`;
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

describe('ConversationQueryService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([] as any);
    mockedPrisma.adPulseEvent.findFirst.mockResolvedValue(null as any);
    mockedPrisma.adPulseEvent.findMany.mockResolvedValue([] as any);
    mockedPrisma.$queryRaw.mockResolvedValue([] as any);
    mockedPrisma.conversation.findMany.mockResolvedValue([] as any);
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.socialAudienceConnection.findMany.mockResolvedValue([] as any);
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([] as any);
    mockedPrisma.person.findFirst.mockResolvedValue({ id: 'person-1' } as any);
    mockedPrisma.telegramIntegration.findFirst.mockResolvedValue(null as any);
    mockedPrisma.telegramIntegration.findUnique.mockResolvedValue(null as any);
  });

  it('aggregates messaging integration status across multiple connected accounts', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([
      {
        provider: 'facebook_messenger',
        status: 'connected',
        lastEventAt: new Date('2026-05-01T10:00:00.000Z'),
        lastError: null,
      },
      {
        provider: 'facebook_messenger',
        status: 'error',
        lastEventAt: new Date('2026-05-02T10:00:00.000Z'),
        lastError: 'Missing pages_messaging',
      },
      {
        provider: 'whatsapp_business',
        status: 'connected',
        lastEventAt: new Date('2026-05-03T10:00:00.000Z'),
        lastError: null,
      },
    ] as any);

    const overview = await new ConversationQueryService().getMessagingIntegrationsOverview(testScope);
    const messenger = overview.providers.find((provider) => provider.provider === 'facebook_messenger');
    const whatsapp = overview.providers.find((provider) => provider.provider === 'whatsapp_business_messaging');

    expect(messenger).toEqual(expect.objectContaining({
      status: 'ERROR',
      webhookStatus: 'error',
      lastError: 'Missing pages_messaging',
      lastEventReceivedAt: '2026-05-02T10:00:00.000Z',
    }));
    expect(whatsapp).toEqual(expect.objectContaining({
      status: 'CONNECTED',
      webhookStatus: 'configured',
      lastEventReceivedAt: '2026-05-03T10:00:00.000Z',
    }));
  });

  it('surfaces Meta app capability failures as the actual webhook error', async () => {
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([
      {
        provider: 'instagram_messaging',
        status: 'error',
        lastEventAt: null,
        lastError: '(#3) Application does not have the capability to make this API call.',
      },
    ] as any);

    const overview = await new ConversationQueryService().getMessagingIntegrationsOverview(testScope);
    const instagram = overview.providers.find((provider) => provider.provider === 'instagram_messaging');

    expect(instagram).toEqual(expect.objectContaining({
      status: 'ERROR',
      webhookStatus: 'error',
      lastError: '(#3) Application does not have the capability to make this API call.',
    }));
  });

  it('surfaces selected audience messaging setup conflicts when no messaging connection can be stored', async () => {
    mockedPrisma.socialAudienceConnection.findMany.mockResolvedValue([
      {
        provider: 'INSTAGRAM',
        metadata: {
          messagingSetupError: 'This messaging account is already connected to another workspace',
        },
      },
    ] as any);

    const overview = await new ConversationQueryService().getMessagingIntegrationsOverview(testScope);
    const instagram = overview.providers.find((provider) => provider.provider === 'instagram_messaging');

    expect(instagram).toEqual(expect.objectContaining({
      status: 'ERROR',
      webhookStatus: 'error',
      lastError: 'This messaging account is already connected to another workspace',
    }));
  });

  it('matches payments by person before falling back to weak source-token inference', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-person-1',
        source: 'payment_record',
        provider: 'stripe',
        personId: 'person-1',
        occurredAt: new Date('2024-04-25T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
      {
        id: 'payment-token-1',
        source: 'payment_record',
        provider: 'stripe',
        personId: null,
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 49,
        currency: 'USD',
        metadata: { sourceToken: 'token-1' },
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [
      {
        id: 'conversation-person-1',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: 'token-1',
        trackedLinkId: null,
        startedAt: new Date('2024-04-22T00:00:00.000Z'),
        sourceType: 'tracked_link',
      },
      {
        id: 'conversation-token-1',
        userId: 'user-1',
        personId: null,
        provider: 'telegram',
        sourceToken: 'token-1',
        trackedLinkId: null,
        startedAt: new Date('2024-04-22T00:00:00.000Z'),
        sourceType: 'smart_link',
      },
    ] as any);

    expect(matches.get('conversation-person-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'exact',
      paymentId: 'payment-person-1',
    }));
    expect(matches.get('conversation-token-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'weak_inferred',
      paymentId: 'payment-token-1',
    }));
  });

  it('does not weak-match a payment to a different known person', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-person-2',
        source: 'payment_record',
        provider: 'stripe',
        personId: 'person-2',
        occurredAt: new Date('2024-04-25T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: { sourceToken: 'token-1' },
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-person-1',
      userId: 'user-1',
      personId: 'person-1',
      provider: 'telegram',
      sourceToken: 'token-1',
      trackedLinkId: null,
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'tracked_link',
    }] as any);

    expect(matches.get('conversation-person-1')).toEqual(expect.objectContaining({
      converted: false,
      confidence: 'unknown',
      paymentId: null,
    }));
  });

  it('prefers a stronger exact payment match over an earlier weak source-token match', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-weak-1',
        paymentIntegrationId: 'stripe-int-1',
        provider: 'stripe',
        externalPaymentId: 'ch_weak',
        paymentKind: 'charge',
        personId: null,
        occurredAt: new Date('2024-04-23T00:00:00.000Z'),
        amount: 49,
        currency: 'USD',
        metadata: { sourceToken: 'token-1' },
        rawPayload: {},
      },
      {
        id: 'payment-exact-1',
        paymentIntegrationId: 'stripe-int-1',
        provider: 'stripe',
        externalPaymentId: 'ch_exact',
        paymentKind: 'charge',
        personId: 'person-1',
        occurredAt: new Date('2024-04-24T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-person-1',
      userId: 'user-1',
      personId: 'person-1',
      provider: 'telegram',
      sourceToken: 'token-1',
      trackedLinkId: null,
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'tracked_link',
    }] as any);

    expect(matches.get('conversation-person-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'exact',
      paymentId: 'payment-exact-1',
    }));
  });

  it('assigns one payment to only the best matching conversation', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-person-1',
        provider: 'stripe',
        personId: 'person-1',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [
      {
        id: 'conversation-old',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-20T00:00:00.000Z'),
        sourceType: 'unknown',
      },
      {
        id: 'conversation-new',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'instagram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-25T00:00:00.000Z'),
        sourceType: 'unknown',
      },
    ] as any);

    expect(matches.get('conversation-new')).toEqual(expect.objectContaining({
      converted: true,
      paymentId: 'payment-person-1',
    }));
    expect(matches.get('conversation-old')).toEqual(expect.objectContaining({
      converted: false,
      paymentId: null,
    }));
  });

  it('deduplicates paired payment records and purchases before matching conversations', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-record-1',
        paymentIntegrationId: 'stripe-int-1',
        provider: 'stripe',
        externalPaymentId: 'ch_1',
        paymentKind: 'charge',
        personId: 'person-1',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([
      {
        id: 'purchase-1',
        provider: 'STRIPE',
        externalId: tenantScopedExternalId('user-1', 'ch_1'),
        purchaseKind: 'charge',
        personId: 'person-1',
        attributedTouchId: null,
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [
      {
        id: 'conversation-old',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-20T00:00:00.000Z'),
        sourceType: 'unknown',
      },
      {
        id: 'conversation-new',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'instagram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-25T00:00:00.000Z'),
        sourceType: 'unknown',
      },
    ] as any);

    expect(matches.get('conversation-new')).toEqual(expect.objectContaining({
      converted: true,
      paymentId: 'payment-record-1',
      paymentSource: 'payment_record',
    }));
    expect(matches.get('conversation-old')).toEqual(expect.objectContaining({
      converted: false,
      paymentId: null,
    }));
  });

  it('does not deduplicate payment records from separate integrations with colliding external ids', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-record-1',
        paymentIntegrationId: 'stripe-int-1',
        provider: 'stripe',
        externalPaymentId: 'ch_same',
        paymentKind: 'charge',
        personId: 'person-1',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
      {
        id: 'payment-record-2',
        paymentIntegrationId: 'stripe-int-2',
        provider: 'stripe',
        externalPaymentId: 'ch_same',
        paymentKind: 'charge',
        personId: 'person-2',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 149,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [
      {
        id: 'conversation-person-1',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-22T00:00:00.000Z'),
        sourceType: 'unknown',
      },
      {
        id: 'conversation-person-2',
        userId: 'user-1',
        personId: 'person-2',
        provider: 'instagram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-22T00:00:00.000Z'),
        sourceType: 'unknown',
      },
    ] as any);

    expect(matches.get('conversation-person-1')).toEqual(expect.objectContaining({
      converted: true,
      paymentId: 'payment-record-1',
    }));
    expect(matches.get('conversation-person-2')).toEqual(expect.objectContaining({
      converted: true,
      paymentId: 'payment-record-2',
    }));
  });

  it('keeps paired purchase attribution metadata available after payment deduplication', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-record-1',
        paymentIntegrationId: 'stripe-int-1',
        provider: 'stripe',
        externalPaymentId: 'ch_1',
        paymentKind: 'charge',
        personId: null,
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([
      {
        id: 'purchase-1',
        provider: 'STRIPE',
        externalId: 'ch_1',
        purchaseKind: 'charge',
        personId: null,
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: { checkoutUrl: 'https://checkout.example.test/pay?adpulse_click_id=tracked-link-1' },
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-token-1',
      userId: 'user-1',
      personId: null,
      provider: 'telegram',
      sourceToken: null,
      trackedLinkId: 'tracked-link-1',
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'tracked_link',
    }] as any);

    expect(matches.get('conversation-token-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'weak_inferred',
      paymentId: 'payment-record-1',
      paymentSource: 'payment_record',
    }));
  });

  it('treats identity-stitched payment person ids as exact conversation conversions', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-stitched-1',
        provider: 'stripe',
        externalPaymentId: 'ch_stitched',
        paymentKind: 'charge',
        personId: 'person-stitched',
        occurredAt: new Date('2024-04-25T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-stitched-1',
      userId: 'user-1',
      personId: 'person-stitched',
      provider: 'telegram',
      sourceToken: null,
      trackedLinkId: null,
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'unknown',
    }] as any);

    expect(matches.get('conversation-stitched-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'exact',
      paymentId: 'payment-stitched-1',
    }));
  });

  it('matches purchases already attributed to the conversation touch', async () => {
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([
      {
        id: 'purchase-touch-1',
        provider: 'STRIPE',
        externalId: tenantScopedExternalId('user-1', 'ch_touch'),
        purchaseKind: 'charge',
        personId: null,
        attributedTouchId: 'touch-1',
        occurredAt: new Date('2024-04-25T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-touch-1',
      userId: 'user-1',
      personId: null,
      provider: 'telegram',
      sourceToken: null,
      trackedLinkId: null,
      attributionTouchId: 'touch-1',
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'tracked_link',
    }] as any);

    expect(matches.get('conversation-touch-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'strong_inferred',
      paymentId: 'purchase-touch-1',
      paymentSource: 'adpulse_purchase',
    }));
  });

  it('prioritizes an attributed conversation touch over a newer same-person conversation', async () => {
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValue([
      {
        id: 'purchase-touch-1',
        provider: 'STRIPE',
        externalId: tenantScopedExternalId('user-1', 'ch_touch'),
        purchaseKind: 'charge',
        personId: 'person-1',
        attributedTouchId: 'touch-old',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [
      {
        id: 'conversation-old-touch',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: null,
        trackedLinkId: null,
        attributionTouchId: 'touch-old',
        startedAt: new Date('2024-04-20T00:00:00.000Z'),
        sourceType: 'tracked_link',
      },
      {
        id: 'conversation-new-person',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'instagram',
        sourceToken: null,
        trackedLinkId: null,
        attributionTouchId: null,
        startedAt: new Date('2024-04-25T00:00:00.000Z'),
        sourceType: 'unknown',
      },
    ] as any);

    expect(matches.get('conversation-old-touch')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'exact',
      paymentId: 'purchase-touch-1',
    }));
    expect(matches.get('conversation-new-person')).toEqual(expect.objectContaining({
      converted: false,
      paymentId: null,
    }));
  });

  it('does not match source-token payments outside the 90 day lookback', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-late-1',
        source: 'payment_record',
        provider: 'stripe',
        personId: null,
        occurredAt: new Date('2024-08-01T00:00:00.000Z'),
        amount: 49,
        currency: 'USD',
        metadata: { sourceToken: 'token-1' },
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-token-1',
      userId: 'user-1',
      personId: null,
      provider: 'telegram',
      sourceToken: 'token-1',
      trackedLinkId: null,
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'smart_link',
    }] as any);

    expect(matches.get('conversation-token-1')).toEqual(expect.objectContaining({
      converted: false,
      confidence: 'unknown',
      paymentId: null,
    }));
  });

  it('matches source tokens embedded in payment URLs', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-url-1',
        source: 'payment_record',
        provider: 'stripe',
        personId: null,
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 49,
        currency: 'USD',
        metadata: { landingUrl: 'https://checkout.example.test/pay?adpulse_click_id=token-1&utm_campaign=spring' },
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-token-1',
      userId: 'user-1',
      personId: null,
      provider: 'telegram',
      sourceToken: 'token-1',
      trackedLinkId: null,
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'smart_link',
    }] as any);

    expect(matches.get('conversation-token-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'weak_inferred',
      paymentId: 'payment-url-1',
    }));
  });

  it('matches tracked link ids when source token is unavailable', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-tracked-link-1',
        source: 'payment_record',
        provider: 'stripe',
        personId: null,
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 49,
        currency: 'USD',
        metadata: { clickId: 'tracked-link-1' },
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-token-1',
      userId: 'user-1',
      personId: null,
      provider: 'telegram',
      sourceToken: null,
      trackedLinkId: 'tracked-link-1',
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'tracked_link',
    }] as any);

    expect(matches.get('conversation-token-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'weak_inferred',
      paymentId: 'payment-tracked-link-1',
    }));
  });

  it('classifies phone or email identity matches as strong inferred, not exact', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-phone-1',
        source: 'payment_record',
        provider: 'shopify',
        personId: 'person-from-payment-email',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 49,
        currency: 'USD',
        customerEmail: null,
        metadata: { phone: '+1 (555) 123-4567' },
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const matches = await service.matchConversationPayments(testScope, [{
      id: 'conversation-phone-1',
      userId: 'user-1',
      personId: 'person-from-whatsapp',
      provider: 'whatsapp_business',
      sourceToken: null,
      trackedLinkId: null,
      startedAt: new Date('2024-04-22T00:00:00.000Z'),
      sourceType: 'unknown',
      metadata: { phoneHash: sha256('+15551234567') },
    }] as any);

    expect(matches.get('conversation-phone-1')).toEqual(expect.objectContaining({
      converted: true,
      confidence: 'strong_inferred',
      paymentId: 'payment-phone-1',
    }));
  });

  it('lists tenant-scoped conversation events created without a profile user id', async () => {
    const service = new ConversationQueryService();
    await service.listEvents(testScope, 25);

    expect(mockedPrisma.adPulseEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        domain: 'conversation',
        workspaceId: 'workspace-1',
        OR: [
          { userId: 'user-1' },
          { tenantId: 'user-1' },
        ],
      },
      take: 25,
    }));
  });

  it('filters listed events by tracked link ids stored on conversations before applying the response limit', async () => {
    mockedPrisma.adPulseEvent.findMany.mockResolvedValue([
      {
        id: 'event-1',
        personId: 'person-1',
        person: null,
        sourcePlatform: 'telegram',
        type: 'conversation_started',
        occurredAt: new Date('2024-04-20T00:00:00.000Z'),
        metadata: { conversationId: 'conversation-1' },
      },
    ] as any);
    mockedPrisma.conversation.findMany.mockResolvedValue([
      {
        id: 'conversation-1',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: null,
        trackedLinkId: 'tracked-link-1',
        startedAt: new Date('2024-04-20T00:00:00.000Z'),
        sourceType: 'tracked_link',
      },
    ] as any);

    const service = new ConversationQueryService();
    const events = await service.listEvents(testScope, 10, { source: 'tracked-link-1' });

    expect(mockedPrisma.adPulseEvent.findMany.mock.calls[0][0].take).toBeUndefined();
    expect(events).toEqual([
      expect.objectContaining({
        id: 'event-1',
        sourceToken: 'tracked-link-1',
      }),
    ]);
  });

  it('uses the recent event person scope when computing conversion status', async () => {
    mockedPrisma.adPulseEvent.findMany.mockResolvedValue([
      {
        id: 'event-old',
        personId: 'person-1',
        person: null,
        sourcePlatform: 'telegram',
        type: 'conversation_started',
        occurredAt: new Date('2024-04-20T00:00:00.000Z'),
        metadata: { conversationId: 'conversation-old' },
      },
    ] as any);
    mockedPrisma.conversation.findMany.mockResolvedValue([
      {
        id: 'conversation-old',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-20T00:00:00.000Z'),
        sourceType: 'unknown',
      },
      {
        id: 'conversation-new',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'instagram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-25T00:00:00.000Z'),
        sourceType: 'unknown',
      },
    ] as any);
    mockedPrisma.paymentRecord.findMany.mockResolvedValue([
      {
        id: 'payment-1',
        provider: 'stripe',
        personId: 'person-1',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const events = await service.listEvents(testScope, 10);

    expect(mockedPrisma.conversation.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        OR: [
          { id: { in: ['conversation-old'] } },
          { personId: { in: ['person-1'] } },
        ],
      },
    });
    expect(events[0]).toEqual(expect.objectContaining({
      conversationId: 'conversation-old',
      converted: false,
      attributionConfidence: 'unknown',
    }));
  });

  it('returns person contact handles on listed conversation events', async () => {
    mockedPrisma.adPulseEvent.findMany.mockResolvedValue([
      {
        id: 'event-contact-1',
        personId: 'person-1',
        person: {
          id: 'person-1',
          displayName: null,
          email: null,
          phone: null,
          identities: [
            { username: null, displayName: null, email: null, phone: null },
            { username: 'igbuyer', displayName: 'IG Buyer', email: 'identity@example.com', phone: '+15551234567' },
          ],
        },
        sourcePlatform: 'instagram_messaging',
        type: 'conversation_started',
        occurredAt: new Date('2024-04-20T00:00:00.000Z'),
        metadata: { conversationId: 'conversation-1' },
      },
    ] as any);
    mockedPrisma.conversation.findMany.mockResolvedValue([
      {
        id: 'conversation-1',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'instagram_messaging',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-20T00:00:00.000Z'),
        sourceType: 'unknown',
      },
    ] as any);

    const service = new ConversationQueryService();
    const events = await service.listEvents(testScope, 10);

    expect(events[0]).toEqual(expect.objectContaining({
      personLabel: 'IG Buyer',
      personEmail: 'identity@example.com',
      personPhone: '+15551234567',
      personUsername: 'igbuyer',
    }));
  });

  it('labels and filters listed events by provider account', async () => {
    mockedPrisma.adPulseEvent.findMany.mockResolvedValue([
      {
        id: 'event-ig-1',
        personId: 'person-1',
        person: null,
        sourcePlatform: 'instagram_messaging',
        type: 'conversation_started',
        occurredAt: new Date('2024-04-20T00:00:00.000Z'),
        metadata: { conversationId: 'conversation-ig-1', providerAccountId: 'ig-1' },
      },
      {
        id: 'event-ig-2',
        personId: 'person-2',
        person: null,
        sourcePlatform: 'instagram_messaging',
        type: 'conversation_started',
        occurredAt: new Date('2024-04-21T00:00:00.000Z'),
        metadata: { conversationId: 'conversation-ig-2', providerAccountId: 'ig-2' },
      },
    ] as any);
    mockedPrisma.conversation.findMany.mockResolvedValue([
      {
        id: 'conversation-ig-1',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'instagram_messaging',
        providerAccountId: 'ig-1',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-20T00:00:00.000Z'),
        sourceType: 'unknown',
      },
      {
        id: 'conversation-ig-2',
        userId: 'user-1',
        personId: 'person-2',
        provider: 'instagram_messaging',
        providerAccountId: 'ig-2',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-21T00:00:00.000Z'),
        sourceType: 'unknown',
      },
    ] as any);
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([
      { provider: 'instagram_messaging', providerAccountId: 'ig-1', displayName: 'Main Instagram' },
      { provider: 'instagram_messaging', providerAccountId: 'ig-2', displayName: 'Support Instagram' },
    ] as any);

    const service = new ConversationQueryService();
    const events = await service.listEvents(testScope, 10, { providerAccountId: 'ig-1' });

    expect(mockedPrisma.adPulseEvent.findMany.mock.calls[0][0].take).toBeUndefined();
    expect(events).toEqual([
      expect.objectContaining({
        id: 'event-ig-1',
        providerAccountId: 'ig-1',
        providerAccountLabel: 'Main Instagram',
      }),
    ]);
  });

  it('deduplicates paired payment records and purchases on person timelines', async () => {
    mockedPrisma.paymentRecord.findMany.mockResolvedValueOnce([
      {
        id: 'payment-record-1',
        provider: 'stripe',
        externalPaymentId: 'ch_1',
        paymentKind: 'charge',
        personId: 'person-1',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);
    mockedPrisma.adPulsePurchase.findMany.mockResolvedValueOnce([
      {
        id: 'purchase-1',
        provider: 'STRIPE',
        externalId: tenantScopedExternalId('user-1', 'ch_1'),
        purchaseKind: 'charge',
        personId: 'person-1',
        occurredAt: new Date('2024-04-26T00:00:00.000Z'),
        amount: 99,
        currency: 'USD',
        metadata: {},
        rawPayload: {},
      },
    ] as any);

    const service = new ConversationQueryService();
    const timeline = await service.getTimeline(testScope, 'person-1');

    expect(timeline.timeline).toEqual([
      expect.objectContaining({
        id: 'payment-record-1',
        type: 'payment',
        eventType: 'payment_completed',
      }),
    ]);
  });

  it('excludes CTA-click-only conversations from summary counts', async () => {
    mockedPrisma.conversation.findMany.mockResolvedValue([
      {
        id: 'conversation-started',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'telegram',
        sourceToken: 'start-token',
        trackedLinkId: 'start-token',
        startedAt: new Date('2024-04-21T00:00:00.000Z'),
        sourceType: 'tracked_link',
      },
    ] as any);
    mockedPrisma.adPulseEvent.findMany
      .mockResolvedValueOnce([{ metadata: { conversationId: 'conversation-started' } }] as any)
      .mockResolvedValueOnce([] as any);

    const service = new ConversationQueryService();
    const summary = await service.getSummary(testScope);

    expect(mockedPrisma.conversation.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        workspaceId: 'workspace-1',
      },
      orderBy: { startedAt: 'desc' },
    });
    expect(summary.totalConversationsStarted).toBe(1);
    expect(summary.conversationsWithKnownSourceToken).toBe(1);
    expect(summary.topSources).toEqual([{ sourceToken: 'start-token', sourceType: 'tracked_link', count: 1, converted: 0, conversionRate: 0 }]);
    expect(summary.conversationsByProvider).toEqual([{ provider: 'telegram', count: 1 }]);
  });

  it('keeps provider account option counts stable when one account is selected', async () => {
    mockedPrisma.conversation.findMany
      .mockResolvedValueOnce([
        {
          id: 'conversation-ig-1',
          userId: 'user-1',
          personId: 'person-1',
          provider: 'instagram_messaging',
          providerAccountId: 'ig-1',
          sourceToken: null,
          trackedLinkId: null,
          startedAt: new Date('2024-04-21T00:00:00.000Z'),
          sourceType: 'unknown',
        },
      ] as any)
      .mockResolvedValueOnce([
        {
          id: 'conversation-ig-1',
          userId: 'user-1',
          personId: 'person-1',
          provider: 'instagram_messaging',
          providerAccountId: 'ig-1',
          sourceToken: null,
          trackedLinkId: null,
          startedAt: new Date('2024-04-21T00:00:00.000Z'),
          sourceType: 'unknown',
        },
        {
          id: 'conversation-ig-2',
          userId: 'user-1',
          personId: 'person-2',
          provider: 'instagram_messaging',
          providerAccountId: 'ig-2',
          sourceToken: null,
          trackedLinkId: null,
          startedAt: new Date('2024-04-22T00:00:00.000Z'),
          sourceType: 'unknown',
        },
      ] as any);
    mockedPrisma.messagingConnection.findMany.mockResolvedValue([
      { provider: 'instagram_messaging', providerAccountId: 'ig-1', displayName: 'Main Instagram' },
      { provider: 'instagram_messaging', providerAccountId: 'ig-2', displayName: 'Support Instagram' },
    ] as any);
    mockedPrisma.adPulseEvent.findMany
      .mockResolvedValueOnce([
        { metadata: { conversationId: 'conversation-ig-1' } },
        { metadata: { conversationId: 'conversation-ig-2' } },
      ] as any)
      .mockResolvedValueOnce([] as any);

    const service = new ConversationQueryService();
    const summary = await service.getSummary(testScope, { provider: 'instagram_messaging', providerAccountId: 'ig-1' });

    expect(summary.totalConversationsStarted).toBe(1);
    expect(summary.providerAccounts).toEqual([
      { provider: 'instagram_messaging', providerAccountId: 'ig-1', displayName: 'Main Instagram', count: 1 },
      { provider: 'instagram_messaging', providerAccountId: 'ig-2', displayName: 'Support Instagram', count: 1 },
    ]);
  });

  it('includes campaign-only conversations in top sources', async () => {
    mockedPrisma.conversation.findMany.mockResolvedValue([
      {
        id: 'conversation-campaign',
        userId: 'user-1',
        personId: 'person-1',
        provider: 'instagram',
        sourceToken: null,
        trackedLinkId: null,
        startedAt: new Date('2024-04-21T00:00:00.000Z'),
        sourceType: 'utm',
        metadata: { campaign: 'spring-launch' },
      },
    ] as any);
    mockedPrisma.adPulseEvent.findMany
      .mockResolvedValueOnce([{ metadata: { conversationId: 'conversation-campaign' } }] as any)
      .mockResolvedValueOnce([] as any);

    const service = new ConversationQueryService();
    const summary = await service.getSummary(testScope);

    expect(summary.topSources).toEqual([{ sourceToken: 'spring-launch', sourceType: 'campaign', count: 1, converted: 0, conversionRate: 0 }]);
  });
});
