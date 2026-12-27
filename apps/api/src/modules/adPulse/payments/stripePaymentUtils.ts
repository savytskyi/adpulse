import type { StripeCharge, StripeClient } from '../../../lib/stripeClient';
import { buildPaymentAttributionTouch } from './paymentAttributionUtils';

type StripeCustomer = Exclude<NonNullable<StripeCharge['customer']>, string>;
type StripeInvoicePayment = Awaited<ReturnType<StripeClient['invoicePayments']['list']>>['data'][number];
export type StripeInvoice = Exclude<StripeInvoicePayment['invoice'], string | { deleted: true }>;
export type StripeInvoiceContext = {
  paymentKind: 'one_time' | 'subscription' | 'unknown';
  invoice: StripeInvoice | null;
  allocations: Array<{ invoiceId: string; amountPaid: number; currency: string }>;
};

export const unknownStripeInvoiceContext: StripeInvoiceContext = { paymentKind: 'unknown', invoice: null, allocations: [] };

function normalizeOptionalText(value: string | null | undefined, maxLength = 255) {
  const normalized = value?.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function readMetadataValue(metadata: Record<string, string> | null | undefined, key: string) {
  return normalizeOptionalText(metadata?.[key]);
}

function readExpandedCustomer(value: string | StripeCustomer | null | undefined) {
  return !value || typeof value === 'string' || ('deleted' in value && value.deleted) ? null : value;
}

function readInvoiceSubscriptionId(invoice: StripeInvoice | null) {
  const subscription = invoice?.parent?.subscription_details?.subscription;
  return typeof subscription === 'string' ? subscription : subscription?.id ?? null;
}

function classifyInvoice(invoice: StripeInvoice): StripeInvoiceContext['paymentKind'] {
  if (readInvoiceSubscriptionId(invoice) || invoice.billing_reason?.startsWith('subscription')) return 'subscription';
  if (invoice.parent?.type === 'subscription_details') return 'subscription';
  return invoice.billing_reason === 'manual' || invoice.billing_reason === 'automatic_pending_invoice_item_invoice'
    ? 'one_time'
    : 'unknown';
}

export function classifyStripeAllocations(charge: StripeCharge, payments: StripeInvoicePayment[]): StripeInvoiceContext {
  const allocations = payments.flatMap((payment) => {
    if (payment.status !== 'paid' || !payment.amount_paid || payment.currency !== charge.currency) return [];
    return [{
      invoiceId: typeof payment.invoice === 'string' ? payment.invoice : payment.invoice.id,
      amountPaid: payment.amount_paid,
      currency: payment.currency,
    }];
  });
  const invoices = payments.flatMap((payment) => payment.status === 'paid' && payment.amount_paid
    && payment.currency === charge.currency && typeof payment.invoice !== 'string' && !payment.invoice.deleted ? [payment.invoice] : []);
  const amountAllocated = allocations.reduce((sum, allocation) => sum + allocation.amountPaid, 0);
  const kinds = new Set(invoices.map(classifyInvoice));
  const distinctInvoices = new Set(allocations.map(({ invoiceId }) => invoiceId));
  const paymentKind = payments.length === 0 ? 'one_time'
    : amountAllocated === charge.amount_captured && invoices.length === allocations.length && kinds.size === 1
      ? kinds.values().next().value ?? 'unknown'
      : 'unknown';
  // Several invoices may share one capture. Never choose one invoice's customer, product or attribution arbitrarily.
  return { paymentKind, invoice: distinctInvoices.size === 1 && amountAllocated === charge.amount_captured ? invoices[0] ?? null : null, allocations };
}

export function resolveStripeChargeCustomerId(charge: StripeCharge) {
  return typeof charge.customer === 'string' ? charge.customer : readExpandedCustomer(charge.customer)?.id ?? null;
}

export function resolveStripeChargeCustomerEmail(charge: StripeCharge, invoice: StripeInvoice | null) {
  const customer = readExpandedCustomer(charge.customer) ?? readExpandedCustomer(invoice?.customer);
  return normalizeOptionalText(charge.billing_details?.email || invoice?.customer_email || customer?.email || charge.receipt_email, 320);
}

export function resolveStripeChargeCustomerName(charge: StripeCharge, invoice: StripeInvoice | null) {
  const customer = readExpandedCustomer(charge.customer) ?? readExpandedCustomer(invoice?.customer);
  return normalizeOptionalText(charge.billing_details?.name || customer?.name);
}

export function resolveStripeChargeSourceContext(charge: StripeCharge, invoice: StripeInvoice | null) {
  const details = invoice?.lines?.data?.[0]?.pricing?.price_details;
  const price = details?.price;
  const product = details?.product;
  const expandedPrice = typeof price === 'object' ? price : null;
  const subscriptionId = readInvoiceSubscriptionId(invoice);
  return {
    sourceLabel: readMetadataValue(charge.metadata, 'source_label')
      || readMetadataValue(invoice?.metadata, 'source_label')
      || normalizeOptionalText(expandedPrice?.nickname)
      || (subscriptionId ? 'Subscription payment' : null)
      || normalizeOptionalText(charge.description || charge.statement_descriptor || charge.payment_method_details?.type),
    sourceType: readMetadataValue(charge.metadata, 'source_type')
      || readMetadataValue(invoice?.metadata, 'source_type')
      || (price ? 'price' : product ? 'product' : subscriptionId ? 'subscription' : null)
      || normalizeOptionalText(charge.payment_method_details?.type),
    productId: typeof product === 'string' ? product : null,
    productName: null,
    priceId: typeof price === 'string' ? price : price?.id ?? null,
    priceName: normalizeOptionalText(expandedPrice?.nickname),
    subscriptionId,
    invoiceId: invoice?.id ?? null,
    paymentLinkId: readMetadataValue(charge.metadata, 'payment_link_id') || readMetadataValue(invoice?.metadata, 'payment_link_id'),
  };
}

export function resolveStripeChargeAttributionTouch(charge: StripeCharge, invoice: StripeInvoice | null) {
  const paymentIntent = typeof charge.payment_intent === 'object' ? charge.payment_intent : null;
  return buildPaymentAttributionTouch({
    sourceType: 'checkout_context',
    sourcePlatform: 'web',
    metadataRecords: [charge.metadata, paymentIntent?.metadata, invoice?.metadata],
    metadata: {
      provider: 'stripe',
      stripeChargeId: charge.id,
      stripePaymentIntentId: typeof charge.payment_intent === 'string' ? charge.payment_intent : paymentIntent?.id ?? null,
      stripeInvoiceId: invoice?.id ?? null,
    },
  });
}
