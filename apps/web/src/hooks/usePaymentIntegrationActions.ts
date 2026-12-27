import type { Dispatch, SetStateAction } from 'react';
import { adPulseApi } from '../lib/api';
import { storeIntegrationOAuthWorkspace } from '../lib/integrationOAuthWorkspace';
import { trackEvent } from '../lib/telemetry';
import type {
  AppleIapConnectionInput,
  GooglePlayConnectionInput,
  PaddleConnectionInput,
  PaymentProvider,
  WayForPayConnectionInput,
} from '../lib/types';
import { clearIfCurrent, type IntegrationActionRunner } from './useIntegrationActionRunner';

type SyncedRange = { dateFrom: string; dateTo: string };

export function usePaymentIntegrationActions({ runner: { reload, run }, setActivePaymentProvider, setConnectionSummary }: {
  runner: IntegrationActionRunner;
  setActivePaymentProvider: Dispatch<SetStateAction<PaymentProvider | null>>;
  setConnectionSummary: (summary: { platform: string; message: string }) => void;
}) {
  function progress(provider: PaymentProvider) {
    return {
      start: () => setActivePaymentProvider(provider),
      stop: () => setActivePaymentProvider(clearIfCurrent((current) => current === provider)),
    };
  }

  async function connect(provider: PaymentProvider, name: string, request: (token: string) => Promise<unknown>, message: string, eventProperties = {}) {
    await run({
      area: `${provider}_payments_connect`,
      accessPlatform: provider,
      fallbackMessage: `Unable to connect ${name} payments`,
      progress: progress(provider),
      request,
      onSuccess: async (_result, workspaceId) => {
        trackEvent('payment_integration_connected', { provider, ...eventProperties });
        setConnectionSummary({ platform: provider, message });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function sync(provider: PaymentProvider, name: string, request: (token: string) => Promise<SyncedRange>, describe: (range: SyncedRange) => string) {
    await run({
      area: `${provider}_payments_sync`,
      fallbackMessage: `Unable to sync ${name} payments`,
      progress: progress(provider),
      request,
      onSuccess: async (range, workspaceId) => {
        trackEvent('payment_integration_synced', { provider });
        setConnectionSummary({ platform: provider, message: describe(range) });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  async function disconnect(provider: PaymentProvider, name: string, request: (token: string) => Promise<unknown>) {
    await run({
      area: `${provider}_payments_disconnect`,
      fallbackMessage: `Unable to disconnect ${name} payments`,
      progress: progress(provider),
      request,
      onSuccess: async (_result, workspaceId) => {
        trackEvent('payment_integration_disconnected', { provider });
        await reload(workspaceId, { showLoading: false });
      },
    });
  }

  return {
    handleStripePaymentsConnect: (apiKey: string) => connect('stripe', 'Stripe', (token) => adPulseApi.connectStripePayments(token, apiKey),
      'Stripe payments are connected. Use Sync full history any time to refresh the Stripe backfill.'),
    handleStripePaymentsSync: () => sync('stripe', 'Stripe', (token) => adPulseApi.syncStripePayments(token),
      (range) => `Stripe payments synced across the available history (${range.dateFrom} to ${range.dateTo}).`),
    handleStripePaymentsDisconnect: () => disconnect('stripe', 'Stripe', (token) => adPulseApi.disconnectStripePayments(token)),

    handleAppleIapPaymentsConnect: (input: AppleIapConnectionInput) => connect('apple_iap', 'Apple App Store', (token) => adPulseApi.connectAppleIapPayments(token, input),
      'Apple App Store notifications are connected and ready to verify iOS payments.'),
    handleAppleIapPaymentsDisconnect: () => disconnect('apple_iap', 'Apple App Store', (token) => adPulseApi.disconnectAppleIapPayments(token)),

    handleGooglePlayPaymentsConnect: (input: GooglePlayConnectionInput) => connect('google_play', 'Google Play', (token) => adPulseApi.connectGooglePlayPayments(token, input),
      'Google Play notifications are connected and ready to verify Android payments.'),
    handleGooglePlayPaymentsDisconnect: () => disconnect('google_play', 'Google Play', (token) => adPulseApi.disconnectGooglePlayPayments(token)),

    handleWayForPayPaymentsConnect: (input: WayForPayConnectionInput) => connect('wayforpay', 'WayForPay', (token) => adPulseApi.connectWayForPayPayments(token, input),
      'WayForPay is connected and AdPulse is syncing your recent payment history for reports and attribution.'),
    handleWayForPayPaymentsSync: () => sync('wayforpay', 'WayForPay', (token) => adPulseApi.syncWayForPayPayments(token),
      (range) => `WayForPay payment history synced for ${range.dateFrom} to ${range.dateTo}.`),
    handleWayForPayPaymentsDisconnect: () => disconnect('wayforpay', 'WayForPay', (token) => adPulseApi.disconnectWayForPayPayments(token)),

    handlePaddlePaymentsConnect: (input: PaddleConnectionInput) => connect('paddle', 'Paddle', (token) => adPulseApi.connectPaddlePayments(token, input),
      'Paddle is connected. AdPulse will use webhooks for new payments and manual syncs for transaction history.', { environment: input.environment }),
    handlePaddlePaymentsSync: () => sync('paddle', 'Paddle', (token) => adPulseApi.syncPaddlePayments(token),
      (range) => `Paddle payments synced across the available history (${range.dateFrom} to ${range.dateTo}).`),
    handlePaddlePaymentsDisconnect: () => disconnect('paddle', 'Paddle', (token) => adPulseApi.disconnectPaddlePayments(token)),

    /** Shopify connects through its own page, so this leaves AdPulse instead of reporting a connection. */
    handleShopifyPaymentsConnect: async (shop: string) => {
      await run({
        area: 'shopify_payments_connect',
        accessPlatform: 'shopify',
        fallbackMessage: 'Unable to connect Shopify payments',
        progress: progress('shopify'),
        request: (token) => adPulseApi.startShopifyPayments(token, {
          shop,
          redirectUri: `${window.location.origin}/app/integrations?platform=shopify`,
        }),
        onSuccess: (result, workspaceId) => {
          trackEvent('payment_integration_connect_started', { provider: 'shopify' });
          storeIntegrationOAuthWorkspace('shopify', workspaceId, result.state);
          window.location.href = result.authUrl;
        },
      });
    },
    handleShopifyPaymentsSync: () => sync('shopify', 'Shopify', (token) => adPulseApi.syncShopifyPayments(token),
      (range) => `Shopify orders synced for ${range.dateFrom} to ${range.dateTo}.`),
    handleShopifyPaymentsDisconnect: () => disconnect('shopify', 'Shopify', (token) => adPulseApi.disconnectShopifyPayments(token)),
  };
}
