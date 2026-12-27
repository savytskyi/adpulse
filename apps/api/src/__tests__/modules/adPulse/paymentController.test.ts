const mockAppleWebhook = jest.fn();
const mockGoogleWebhook = jest.fn();
const mockPaddleWebhook = jest.fn();
const mockShopifyWebhook = jest.fn();
const mockStripeWebhook = jest.fn();
const mockPaymentsReport = jest.fn();
const mockPaymentConnectionsOverview = jest.fn();

jest.mock('../../../lib/observability', () => ({
  captureHttpResponseFailure: jest.fn(),
  captureServerException: jest.fn(),
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

jest.mock('../../../modules/adPulse/payments/appleIapPaymentService', () => ({
  appleIapPaymentService: {
    handleWebhook: mockAppleWebhook,
  },
}));

jest.mock('../../../modules/adPulse/payments/googlePlayPaymentService', () => ({
  googlePlayPaymentService: {
    handleWebhook: mockGoogleWebhook,
  },
}));

jest.mock('../../../modules/adPulse/payments/shopifyPaymentService', () => ({
  shopifyPaymentService: {
    handleWebhook: mockShopifyWebhook,
  },
}));

jest.mock('../../../modules/adPulse/payments/paymentConnectionsService', () => ({
  paymentConnectionsService: {
    getOverview: mockPaymentConnectionsOverview,
  },
}));

jest.mock('../../../modules/adPulse/payments/paymentReportingService', () => ({
  paymentReportingService: {
    getPaymentsReport: mockPaymentsReport,
  },
}));

jest.mock('../../../modules/adPulse/payments/paddlePaymentService', () => ({
  paddlePaymentService: {
    handleWebhook: mockPaddleWebhook,
  },
}));

jest.mock('../../../modules/adPulse/payments/stripePaymentService', () => ({
  stripePaymentService: {
    handleWebhook: mockStripeWebhook,
  },
}));

jest.mock('../../../modules/adPulse/payments/wayForPayPaymentService', () => ({
  wayForPayPaymentService: {},
}));

import {
  appleIapPaymentsWebhook,
  googlePlayPaymentsWebhook,
  getPaymentConnectionsOverview,
  getPaymentsReport,
  paddlePaymentsWebhook,
  shopifyPaymentsWebhook,
  stripePaymentsWebhook,
} from '../../../modules/adPulse/payments/paymentController';
import express from 'express';
import request from 'supertest';
import { asyncHandler, BadRequestError, errorHandler } from '../../../middleware/errorHandler';
import { ADPULSE_WEBHOOK_TOKEN_HEADER, ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM } from '../../../modules/adPulse/payments/paymentUtils';

function createStripeWebhookApp() {
  const app = express();
  app.post('/api/ad-pulse/payments/stripe/webhook/:integrationId', express.raw({ type: 'application/json' }), asyncHandler(stripePaymentsWebhook));
  app.use(errorHandler);
  return app;
}

describe('adPulse paymentController webhooks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAppleWebhook.mockResolvedValue({ accepted: true });
    mockGoogleWebhook.mockResolvedValue({ accepted: true });
    mockPaddleWebhook.mockResolvedValue({ received: true });
    mockShopifyWebhook.mockResolvedValue({ accepted: true });
    mockStripeWebhook.mockResolvedValue({ received: true });
    mockPaymentConnectionsOverview.mockResolvedValue({ statuses: [] });
    mockPaymentsReport.mockResolvedValue({ summary: { netReceived: 0 } });
  });

  it('keeps payment connection overview reads non-mutating for read-only workspaces', async () => {
    const res = { json: jest.fn() } as any;

    await getPaymentConnectionsOverview({
      user: { id: 'guest-1' },
      workspace: { id: 'workspace-1', ownerUserId: 'owner-1', canWrite: false },
    } as any, res);

    expect(mockPaymentConnectionsOverview).toHaveBeenCalledWith({ userId: 'owner-1', workspaceId: 'workspace-1' }, {
      allowReadMaintenance: false,
    });
    expect(res.json).toHaveBeenCalledWith({ statuses: [] });
  });

  it('passes Stripe webhook signatures and raw request bodies to the service', async () => {
    const res = { json: jest.fn() } as any;
    const rawBody = Buffer.from('{"id":"evt_1"}');

    await stripePaymentsWebhook({
      headers: { 'stripe-signature': 'stripe-signature-1' },
      params: { integrationId: 'stripe-int-1' },
      body: rawBody,
    } as any, res);

    expect(mockStripeWebhook).toHaveBeenCalledWith('stripe-int-1', rawBody, 'stripe-signature-1');
    expect(res.json).toHaveBeenCalledWith({ received: true });

    await expect(stripePaymentsWebhook({
      headers: {},
      params: { integrationId: 'stripe-int-1' },
      body: rawBody,
    } as any, res)).rejects.toThrow('Missing Stripe signature');
  });

  it('returns 400 when Stripe webhook signature verification fails', async () => {
    mockStripeWebhook.mockRejectedValueOnce(new BadRequestError('Invalid Stripe signature'));

    const response = await request(createStripeWebhookApp())
      .post('/api/ad-pulse/payments/stripe/webhook/stripe-int-1')
      .set('stripe-signature', 'bad-signature')
      .set('Content-Type', 'application/json')
      .send(Buffer.from('{}'));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Invalid Stripe signature' });
    expect(mockStripeWebhook).toHaveBeenCalledWith('stripe-int-1', expect.any(Buffer), 'bad-signature');
  });

  it('accepts Apple webhook auth tokens from headers and legacy query strings', async () => {
    const res = { json: jest.fn() } as any;

    await appleIapPaymentsWebhook({
      headers: {},
      params: { integrationId: 'apple-int-1' },
      query: { [ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM]: 'endpoint-token-1' },
      body: { signedPayload: 'payload' },
    } as any, res);

    expect(mockAppleWebhook).toHaveBeenCalledWith('apple-int-1', 'endpoint-token-1', { signedPayload: 'payload' });
    expect(res.json).toHaveBeenCalledWith({ accepted: true });

    await appleIapPaymentsWebhook({
      headers: { [ADPULSE_WEBHOOK_TOKEN_HEADER]: 'legacy-secret' },
      params: { integrationId: 'apple-int-1' },
      query: {},
      body: { signedPayload: 'payload' },
    } as any, res);

    expect(mockAppleWebhook).toHaveBeenLastCalledWith('apple-int-1', 'legacy-secret', { signedPayload: 'payload' });

    await expect(appleIapPaymentsWebhook({
      headers: {},
      params: { integrationId: 'apple-int-1' },
      query: { token: 'query-secret' },
      body: {},
    } as any, res)).rejects.toThrow(`Missing Apple App Store webhook token (${ADPULSE_WEBHOOK_TOKEN_HEADER} header or ${ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM} query parameter)`);
  });

  it('accepts Google Play webhook auth tokens from headers and legacy query strings', async () => {
    const res = { json: jest.fn() } as any;

    await googlePlayPaymentsWebhook({
      headers: {},
      params: { integrationId: 'google-int-1' },
      query: { [ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM]: 'endpoint-token-2' },
      body: { message: {} },
    } as any, res);

    expect(mockGoogleWebhook).toHaveBeenCalledWith('google-int-1', 'endpoint-token-2', { message: {} });
    expect(res.json).toHaveBeenCalledWith({ accepted: true });

    await googlePlayPaymentsWebhook({
      headers: { [ADPULSE_WEBHOOK_TOKEN_HEADER]: 'legacy-secret' },
      params: { integrationId: 'google-int-1' },
      query: {},
      body: { message: {} },
    } as any, res);

    expect(mockGoogleWebhook).toHaveBeenLastCalledWith('google-int-1', 'legacy-secret', { message: {} });

    await expect(googlePlayPaymentsWebhook({
      headers: {},
      params: { integrationId: 'google-int-1' },
      query: { token: 'query-secret' },
      body: {},
    } as any, res)).rejects.toThrow(`Missing Google Play webhook token (${ADPULSE_WEBHOOK_TOKEN_HEADER} header or ${ADPULSE_WEBHOOK_TOKEN_QUERY_PARAM} query parameter)`);
  });

  it('passes Shopify webhook signature headers and raw body to the service', async () => {
    const res = { json: jest.fn() } as any;

    await shopifyPaymentsWebhook({
      headers: {
        'x-shopify-hmac-sha256': 'hmac-1',
        'x-shopify-topic': 'orders/paid',
        'x-shopify-webhook-id': 'webhook-1',
        'x-shopify-shop-domain': 'mystore.myshopify.com',
      },
      params: { integrationId: 'shopify-int-1' },
      rawBody: '{"id":123}',
      body: { id: 123 },
    } as any, res);

    expect(mockShopifyWebhook).toHaveBeenCalledWith('shopify-int-1', {
      rawBody: '{"id":123}',
      body: { id: 123 },
      signature: 'hmac-1',
      topic: 'orders/paid',
      webhookId: 'webhook-1',
      shopDomain: 'mystore.myshopify.com',
    });
    expect(res.json).toHaveBeenCalledWith({ accepted: true });

    await expect(shopifyPaymentsWebhook({
      headers: {},
      params: { integrationId: 'shopify-int-1' },
      body: {},
    } as any, res)).rejects.toThrow('Missing Shopify webhook signature');
  });

  it('passes Paddle webhook signatures and captured raw body to the service', async () => {
    const res = { json: jest.fn() } as any;

    await paddlePaymentsWebhook({
      headers: { 'paddle-signature': 'ts=1712887200;h1=signed' },
      params: { integrationId: 'paddle-int-1' },
      rawBody: '{"event_id":"evt_1"}',
      body: { event_id: 'evt_1' },
    } as any, res);

    expect(mockPaddleWebhook).toHaveBeenCalledWith('paddle-int-1', '{"event_id":"evt_1"}', 'ts=1712887200;h1=signed', undefined);
    expect(res.json).toHaveBeenCalledWith({ received: true });

    await expect(paddlePaymentsWebhook({
      headers: {},
      params: { integrationId: 'paddle-int-1' },
      body: {},
    } as any, res)).rejects.toThrow('Missing Paddle signature');
  });

  it('validates payment report date ranges before querying the report service', async () => {
    const res = { json: jest.fn() } as any;

    await expect(getPaymentsReport({
      user: { id: 'user-1' },
      query: { startDate: '2026/04/10', endDate: '2026-04-11' },
    } as any, res)).rejects.toThrow('startDate and endDate must be valid YYYY-MM-DD values');

    await expect(getPaymentsReport({
      user: { id: 'user-1' },
      query: { startDate: '2026-04-12', endDate: '2026-04-11' },
    } as any, res)).rejects.toThrow('endDate must be on or after startDate');

    expect(mockPaymentsReport).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('passes valid payment report filters and rejects unsupported providers', async () => {
    const res = { json: jest.fn() } as any;

    await expect(getPaymentsReport({
      user: { id: 'user-1' },
      workspace: { id: 'workspace-1', ownerUserId: 'user-1', canWrite: true },
      query: {
        startDate: '2026-04-01',
        endDate: '2026-04-30',
        paymentProviders: ['stripe', 'unknown', 'shopify', 123],
      },
    } as any, res)).rejects.toThrow('paymentProviders must contain only supported payment providers');
    expect(mockPaymentsReport).not.toHaveBeenCalled();

    await getPaymentsReport({
      user: { id: 'user-1' },
      workspace: { id: 'workspace-1', ownerUserId: 'user-1', canWrite: true },
      query: {
        startDate: '2026-04-01',
        endDate: '2026-04-30',
        paymentProviders: ['stripe', 'shopify'],
      },
    } as any, res);

    expect(mockPaymentsReport).toHaveBeenCalledWith({ userId: 'user-1', workspaceId: 'workspace-1' }, {
      startDate: '2026-04-01',
      allowRateOutage: true,
      endDate: '2026-04-30',
      paymentProviders: ['stripe', 'shopify'],
    });
    expect(res.json).toHaveBeenCalledWith({ summary: { netReceived: 0 } });
  });
});
