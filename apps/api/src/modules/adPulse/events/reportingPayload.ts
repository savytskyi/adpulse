import { attributionParams, attributionReferrer, campaignLandingPath, campaignQueryKeys, reportingLandingPath } from '../../../lib/attributionPrivacy';

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function scalarFields(value: unknown, fields: readonly string[]) {
  const input = record(value);
  return Object.fromEntries(fields.flatMap((field) => {
    const value = input[field];
    const valid = typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
      || (typeof value === 'string' && value.length <= 255 && !/[\r\n]/.test(value));
    return valid ? [[field, value]] : [];
  }));
}

const identityFields = ['id', 'email', 'phone', 'customerId', 'customer_id'];
const reportingFields = [
  'id', 'orderId', 'order_id', 'orderReference', 'order_reference', 'invoiceId', 'invoice_id',
  'email', 'customerEmail', 'customer_email', 'phone', 'customerPhone', 'customer_phone',
  'customerId', 'customer_id', 'country', 'customer_country', 'currency', 'settlementCurrency', 'settlement_currency',
  'amount', 'amount_captured', 'price', 'revocationType', 'revocationPercentage', 'tax', 'tax_amount', 'discount', 'discount_amount', 'status', 'reason', 'type', 'eventType',
  'clickId', 'click_id', 'adpulse_click_id', 'sessionId', 'session_id', 'analyticsSessionId', 'analytics_session_id',
  'platformUserId', 'platform_user_id', 'appAccountToken', 'app_account_token',
];

export function paymentReportingPayload(value: unknown) {
  const raw = record(value);
  const billingDetails = record(raw.billing_details);
  const customerDetails = record(raw.customer_details);
  const customerDetailsAddress = record(customerDetails.address);
  const method = record(raw.payment_method_details);
  return {
    ...scalarFields(raw, reportingFields),
    ...attributionParams(raw, campaignQueryKeys),
    customer: scalarFields(raw.customer, identityFields),
    order: scalarFields(raw.order, ['id']),
    invoice: scalarFields(raw.invoice, ['id', 'tax', 'discount', 'billing_reason']),
    balance_transaction: scalarFields(raw.balance_transaction, ['currency', 'fee', 'net', 'amount']),
    billing_details: { ...scalarFields(billingDetails, ['email', 'phone']), address: scalarFields(billingDetails.address, ['country']) },
    customer_details: { ...scalarFields(customerDetails, ['email', 'phone']), address: scalarFields(customerDetailsAddress, ['country']) },
    payment_method_details: { card: scalarFields(method.card, ['country']) },
    landingPath: campaignLandingPath(raw.landingPath ?? raw.landing_path),
    landingUrl: campaignLandingPath(raw.landingUrl ?? raw.landing_url),
    referrer: attributionReferrer(raw.referrer),
  };
}

export function firstPartyReportingData(value: unknown) {
  const input = record(value);
  const fields = scalarFields(input, [
    'planKey', 'productId', 'sku', 'accountId', 'account_id', 'campaignId', 'campaign_id',
    'adId', 'ad_id', 'adSetId', 'adset_id', 'currency', 'amount', 'orderId', 'order_id',
    'subscriptionId', 'invoiceId', 'country', 'clickId', 'sessionId',
  ]);
  const metrics = scalarFields(input.metrics, [
    'spend', 'impressions', 'clicks', 'conversions', 'revenue', 'reach', 'views',
  ]);
  for (const key of Object.keys(metrics)) {
    if (typeof metrics[key] !== 'number') delete metrics[key];
  }

  const page = reportingLandingPath(input.page);
  return {
    ...fields,
    ...(page ? { page } : {}),
    ...(Object.keys(metrics).length ? { metrics } : {}),
  };
}
