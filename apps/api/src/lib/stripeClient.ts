import Stripe from 'stripe';
import { getProviderSignal } from './providerRequests';

export const STRIPE_API_VERSION = '2025-08-27.basil';

export type StripeClient = Stripe.Stripe;
type StripeListItem<T> = Awaited<T> extends { data: Array<infer Item> } ? Item : never;

export type StripeCharge = StripeListItem<ReturnType<StripeClient['charges']['list']>>;
export type StripeCheckoutSession = Awaited<ReturnType<StripeClient['checkout']['sessions']['retrieve']>>;
export type StripeEvent = ReturnType<StripeClient['webhooks']['constructEvent']>;
export type StripePaymentIntent = Awaited<ReturnType<StripeClient['paymentIntents']['create']>>;
export type StripePaymentMethod = Awaited<ReturnType<StripeClient['paymentMethods']['retrieve']>>;
export type StripeRefund = StripeListItem<ReturnType<StripeClient['refunds']['list']>>;
export type StripeSetupIntent = Awaited<ReturnType<StripeClient['setupIntents']['create']>>;
export type StripeSubscription = Awaited<ReturnType<StripeClient['subscriptions']['retrieve']>>;
export type StripeWebhookEnabledEvent = NonNullable<Parameters<StripeClient['webhookEndpoints']['create']>[0]['enabled_events']>[number];

type StripeApiVersion = NonNullable<ConstructorParameters<typeof Stripe>[1]>['apiVersion'];

export function createStripeClient(apiKey: string): StripeClient {
  const signal = getProviderSignal();
  return new Stripe(apiKey, {
    timeout: 15_000,
    telemetry: false,
    ...(signal ? {
      httpClient: Stripe.createFetchHttpClient((url, options) => {
        const signals = options?.signal ? [signal, options.signal] : [signal];
        return fetch(url, { ...options, signal: AbortSignal.any(signals) });
      }),
    } : {}),
    // Keep account behavior stable while upgrading the SDK; v22 typings only accept their bundled latest API version.
    apiVersion: STRIPE_API_VERSION as StripeApiVersion,
  });
}
