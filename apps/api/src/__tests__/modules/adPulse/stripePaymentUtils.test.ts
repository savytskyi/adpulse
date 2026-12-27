import type { StripeCharge, StripeClient } from '../../../lib/stripeClient';
import {
  classifyStripeAllocations,
  resolveStripeChargeAttributionTouch,
  resolveStripeChargeCustomerEmail,
  resolveStripeChargeCustomerName,
  resolveStripeChargeSourceContext,
  type StripeInvoice,
} from '../../../modules/adPulse/payments/stripePaymentUtils';

type InvoicePayment = Awaited<ReturnType<StripeClient['invoicePayments']['list']>>['data'][number];
const recurringInvoice = {
  id: 'in_recurring',
  billing_reason: 'subscription_cycle',
  parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1' } },
  lines: { data: [{ pricing: { price_details: { price: 'price_1', product: 'prod_1' } } }] },
} as StripeInvoice;
const capture = { id: 'ch_1', amount_captured: 1000, currency: 'usd' } as StripeCharge;

describe('stripePaymentUtils', () => {
  it('classifies paid allocations independently of the invoice total', () => {
    const payment = { invoice: recurringInvoice, status: 'paid', amount_paid: 1000, currency: 'usd' } as InvoicePayment;
    expect(classifyStripeAllocations(capture, [payment])).toMatchObject({
      paymentKind: 'subscription', invoice: recurringInvoice, allocations: [{ invoiceId: recurringInvoice.id, amountPaid: 1000 }],
    });
    expect(classifyStripeAllocations(capture, [{ ...payment, amount_paid: 200 }])).toMatchObject({ paymentKind: 'unknown', invoice: null });
    expect(classifyStripeAllocations(capture, [{ ...payment, status: 'open', amount_paid: null }]))
      .toMatchObject({ paymentKind: 'unknown', invoice: null, allocations: [] });
    expect(classifyStripeAllocations(capture, [])).toMatchObject({ paymentKind: 'one_time' });
  });

  it('prefers billing details before customer defaults for contact fields', () => {
    const charge = {
      billing_details: { email: 'buyer@example.com', name: 'Buyer Name' },
      customer: { id: 'cus_1', email: 'customer@example.com', name: 'Stored Customer' },
    } as StripeCharge;
    expect(resolveStripeChargeCustomerEmail(charge, recurringInvoice)).toBe('buyer@example.com');
    expect(resolveStripeChargeCustomerName(charge, recurringInvoice)).toBe('Buyer Name');
  });

  it('reads Basil invoice line price and product identifiers', () => {
    expect(resolveStripeChargeSourceContext(capture, recurringInvoice)).toMatchObject({
      sourceType: 'price', sourceLabel: 'Subscription payment', productId: 'prod_1', priceId: 'price_1',
      subscriptionId: 'sub_1', invoiceId: recurringInvoice.id,
    });
  });

  it('uses charge metadata without an invoice', () => {
    expect(resolveStripeChargeSourceContext({ ...capture, metadata: {
      source_label: 'Founders cohort', source_type: 'campaign', payment_link_id: 'plink_1',
    } }, null)).toMatchObject({ sourceType: 'campaign', sourceLabel: 'Founders cohort', paymentLinkId: 'plink_1' });
  });

  it('builds checkout attribution from charge metadata before invoice metadata', () => {
    const charge = { ...capture, metadata: { utm_source: 'google',
      landing_url: 'https://store.example/checkout?utm_medium=cpc&gclid=gclid-1' } };
    expect(resolveStripeChargeAttributionTouch(charge, { ...recurringInvoice, metadata: { utm_source: 'newsletter', utm_campaign: 'spring' } }))
      .toMatchObject({ source: 'google', medium: 'cpc', campaign: 'spring', gclid: 'gclid-1', landingPath: '/checkout',
        metadata: { provider: 'stripe', stripeChargeId: charge.id, stripeInvoiceId: recurringInvoice.id } });
  });

  it('uses expanded PaymentIntent metadata for checkout attribution', () => {
    const charge = { ...capture, metadata: {}, payment_intent: {
      id: 'pi_1', metadata: { utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'retargeting', landing_url: '/checkout?fbclid=fb-1' },
    } } as StripeCharge;
    expect(resolveStripeChargeAttributionTouch(charge, null)).toMatchObject({
      source: 'meta', medium: 'paid_social', campaign: 'retargeting', fbclid: 'fb-1', landingPath: '/checkout',
      metadata: { provider: 'stripe', stripeChargeId: charge.id, stripePaymentIntentId: 'pi_1' },
    });
  });
});
