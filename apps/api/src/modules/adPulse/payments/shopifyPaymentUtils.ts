import { readProviderVersion } from '../../../config/providerVersions';
import { MoneyDecimal, readMoney } from '../money/paymentMoney';
import crypto from 'node:crypto';
import { BadRequestError, ForbiddenError } from '../../../middleware/errorHandler';
import { buildPaymentAttributionTouch } from './paymentAttributionUtils';
import { normalizeCurrency } from '../money/reportCurrency';
import { normalizeOptionalText } from './paymentUtils';

export const SHOPIFY_PROVIDER = 'shopify';
export const SHOPIFY_PROVIDER_DB = 'SHOPIFY' as const;
export const SHOPIFY_OAUTH_SCOPES = ['read_orders', 'read_customers', 'read_products'];
export const SHOPIFY_WEBHOOK_TOPICS = ['orders/paid', 'orders/updated', 'refunds/create', 'app/uninstalled'] as const;

type ShopifyMoneySet = {
  shop_money?: {
    amount?: string | number | null;
    currency_code?: string | null;
  } | null;
};

export type ShopifyCustomer = {
  id?: string | number | null;
  admin_graphql_api_id?: string | null;
  email?: string | null;
  phone?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

export type ShopifyAddress = {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
};

export type ShopifyLineItem = {
  id?: string | number | null;
  product_id?: string | number | null;
  variant_id?: string | number | null;
  title?: string | null;
  name?: string | null;
  variant_title?: string | null;
  sku?: string | null;
  quantity?: number | null;
};

export type ShopifyRefund = {
  id?: string | number | null;
  admin_graphql_api_id?: string | null;
  order_id?: string | number | null;
  created_at?: string | null;
  note?: string | null;
  refund_line_items?: Array<{
    subtotal?: string | number | null;
    total_tax?: string | number | null;
    subtotal_set?: ShopifyMoneySet | null;
    total_tax_set?: ShopifyMoneySet | null;
  }> | null;
  order_adjustments?: Array<{
    amount?: string | number | null;
    amount_set?: ShopifyMoneySet | null;
  }> | null;
  transactions?: Array<{
    id?: string | number | null;
    kind?: string | null;
    status?: string | null;
    amount_set?: ShopifyMoneySet | null;
    test?: boolean;
    amount?: string | number | null;
    currency?: string | null;
    created_at?: string | null;
  }> | null;
};

export type ShopifyOrder = {
  id?: string | number | null;
  admin_graphql_api_id?: string | null;
  name?: string | null;
  order_number?: string | number | null;
  email?: string | null;
  contact_email?: string | null;
  phone?: string | null;
  currency?: string | null;
  presentment_currency?: string | null;
  total_price?: string | number | null;
  total_price_set?: ShopifyMoneySet | null;
  current_total_price?: string | number | null;
  processed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  financial_status?: string | null;
  test?: boolean;
  fulfillment_status?: string | null;
  source_name?: string | null;
  landing_site?: string | null;
  referring_site?: string | null;
  tags?: string | null;
  customer?: ShopifyCustomer | null;
  billing_address?: ShopifyAddress | null;
  shipping_address?: ShopifyAddress | null;
  line_items?: ShopifyLineItem[] | null;
  refunds?: ShopifyRefund[] | null;
  note_attributes?: Array<{
    name?: string | null;
    value?: string | number | null;
  }> | null;
};

export type ShopifyShop = {
  id?: string | number | null;
  name?: string | null;
  myshopify_domain?: string | null;
  domain?: string | null;
  email?: string | null;
  shop_owner?: string | null;
  currency?: string | null;
};

export type ShopifyOAuthInput = {
  code: string;
  state: string;
  shop: string;
  hmac: string;
  platform?: string | null;
  host?: string | null;
  timestamp?: string | number | null;
};

export function getShopifyApiVersion() {
  return readProviderVersion('shopify');
}

export function readShopifyClientId() {
  return normalizeOptionalText(process.env.SHOPIFY_CLIENT_ID || process.env.SHOPIFY_API_KEY, 255);
}

export function readShopifyClientSecret() {
  return normalizeOptionalText(process.env.SHOPIFY_CLIENT_SECRET || process.env.SHOPIFY_API_SECRET, 1024);
}

export function requireShopifyAppConfig() {
  const clientId = readShopifyClientId();
  const clientSecret = readShopifyClientSecret();

  if (!clientId || !clientSecret) {
    throw new BadRequestError('SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET must be configured before connecting Shopify');
  }

  return { clientId, clientSecret };
}

export function normalizeShopifyShopDomain(value: string) {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) {
    throw new BadRequestError('Shopify store is required');
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let hostname: string;

  try {
    hostname = new URL(withProtocol).hostname.toLowerCase();
  } catch {
    hostname = trimmed;
  }

  const shopDomain = hostname.includes('.') ? hostname : `${hostname}.myshopify.com`;
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shopDomain)) {
    throw new BadRequestError('Enter the store myshopify.com domain, for example mystore.myshopify.com');
  }

  return shopDomain;
}

export function buildShopifyAuthorizationUrl(input: {
  shopDomain: string;
  clientId: string;
  redirectUri: string;
  state: string;
}) {
  const url = new URL(`https://${input.shopDomain}/admin/oauth/authorize`);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('scope', SHOPIFY_OAUTH_SCOPES.join(','));
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  return url.toString();
}

function secureEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function verifyShopifyOAuthHmac(input: ShopifyOAuthInput, clientSecret: string) {
  const message = Object.entries(input)
    .filter(([key, value]) => key !== 'hmac' && key !== 'signature' && value !== undefined && value !== null && value !== '')
    .map(([key, value]) => [key, String(value)] as const)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const expected = crypto.createHmac('sha256', clientSecret).update(message).digest('hex');

  if (!secureEquals(input.hmac.toLowerCase(), expected)) {
    throw new ForbiddenError('Invalid Shopify OAuth signature');
  }
}

export function verifyShopifyWebhookHmac(rawBody: string, signature: string, clientSecret: string) {
  const expected = crypto.createHmac('sha256', clientSecret).update(rawBody, 'utf8').digest('base64');
  if (!secureEquals(signature, expected)) {
    throw new ForbiddenError('Invalid Shopify webhook signature');
  }
}

export function parseShopifyAmount(value: string | number | null | undefined) {
  return readMoney(value);
}

function readMoneySetAmount(value: ShopifyMoneySet | null | undefined) {
  return parseShopifyAmount(value?.shop_money?.amount);
}

function readMoneySetCurrency(value: ShopifyMoneySet | null | undefined) {
  return normalizeCurrency(value?.shop_money?.currency_code || undefined);
}

// Node 24 supplies the original JSON token before an integer can lose precision as a Number.
export function parseShopifyJson(text: string): unknown {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
    const source = context?.source;
    if (typeof value === 'number' && !Number.isSafeInteger(value) && source && /^-?\d+$/.test(source)) return source;
    return value;
  }) as unknown;
}

export function parseShopifyResponse(value: unknown): unknown {
  return typeof value === 'string' && /^[\s]*[\[{]/.test(value) ? parseShopifyJson(value) : value;
}

export function resolveShopifyOrderExternalId(order: ShopifyOrder) {
  return normalizeOptionalText(String(order.admin_graphql_api_id || (order.id ?? '')), 191);
}

export function resolveShopifyOrderAmount(order: ShopifyOrder) {
  return readMoneySetAmount(order.total_price_set) || parseShopifyAmount(order.total_price);
}

export function resolveShopifyOrderCurrency(order: ShopifyOrder) {
  return normalizeCurrency(readMoneySetCurrency(order.total_price_set) || order.currency);
}

export function resolveShopifyOrderOccurredAt(order: ShopifyOrder) {
  return new Date(order.processed_at || order.created_at || order.updated_at || Date.now());
}

export function resolveShopifyRefundExternalId(refund: ShopifyRefund, orderId: string | number | null | undefined) {
  const refundId = normalizeOptionalText(String(refund.id ?? refund.admin_graphql_api_id ?? ''), 191);
  const normalizedOrderId = normalizeOptionalText(String(orderId ?? refund.order_id ?? ''), 191);

  if (!refundId) {
    return null;
  }

  return normalizedOrderId ? `${normalizedOrderId}:${refundId}` : refundId;
}

function shopifyRefundTransactions(refund: ShopifyRefund) {
  return (refund.transactions ?? []).filter((transaction) => transaction.test !== true && transaction.kind?.toLowerCase() === 'refund');
}

export function resolveShopifyRefundAmount(refund: ShopifyRefund) {
  const settled = shopifyRefundTransactions(refund).filter((transaction) => transaction.status?.toLowerCase() === 'success');
  const unique = new Map(settled.filter((row) => row.id != null).map((row) => [String(row.id), row]));
  return [...unique.values(), ...settled.filter((row) => row.id == null)].reduce(
    (total, transaction) => total.plus(
      (readMoneySetAmount(transaction.amount_set) ?? parseShopifyAmount(transaction.amount))?.abs() ?? 0,
    ),
    new MoneyDecimal(0),
  );
}

export function resolveShopifyRefundCurrency(refund: ShopifyRefund, order: ShopifyOrder | null) {
  const transactions = shopifyRefundTransactions(refund);
  const settled = transactions.filter((transaction) => transaction.status?.toLowerCase() === 'success');
  const currencies = new Set((settled.length ? settled : transactions).flatMap((transaction) => {
    const currency = readMoneySetCurrency(transaction.amount_set) ?? normalizeCurrency(transaction.currency);
    return currency ? [currency] : [];
  }));
  if (currencies.size > 1) return null;
  return [...currencies][0] ?? (order ? resolveShopifyOrderCurrency(order) : null);
}

export function resolveShopifyRefundState(refund: ShopifyRefund) {
  const statuses = shopifyRefundTransactions(refund).map((transaction) => transaction.status?.toLowerCase());
  if (statuses.includes('success')) return 'SETTLED';
  if (statuses.includes('pending') || statuses.includes('awaiting_response')) return 'PENDING';
  if (statuses.includes('failure') || statuses.includes('error')) return 'FAILED';
  return 'UNKNOWN';
}

export function resolveShopifyRefundOccurredAt(refund: ShopifyRefund) {
  const transactionDate = refund.transactions?.find((transaction) => transaction.created_at)?.created_at;
  return new Date(refund.created_at || transactionDate || Date.now());
}

export function resolveShopifyCustomerEmail(order: ShopifyOrder) {
  return normalizeOptionalText(order.email || order.contact_email || order.customer?.email || null, 320);
}

export function resolveShopifyCustomerPhone(order: ShopifyOrder) {
  return normalizeOptionalText(order.phone || order.customer?.phone || order.billing_address?.phone || order.shipping_address?.phone || null, 80);
}

export function resolveShopifyCustomerName(order: ShopifyOrder) {
  const customerName = [order.customer?.first_name, order.customer?.last_name].filter(Boolean).join(' ').trim();
  const billingName = order.billing_address?.name || [order.billing_address?.first_name, order.billing_address?.last_name].filter(Boolean).join(' ').trim();
  const shippingName = order.shipping_address?.name || [order.shipping_address?.first_name, order.shipping_address?.last_name].filter(Boolean).join(' ').trim();
  return normalizeOptionalText(customerName || billingName || shippingName || null, 255);
}

export function resolveShopifyCustomerId(order: ShopifyOrder) {
  return normalizeOptionalText(String(order.customer?.admin_graphql_api_id || (order.customer?.id ?? '')), 191);
}

export function resolvePrimaryShopifyLineItem(order: ShopifyOrder) {
  return order.line_items?.[0] || null;
}

function readShopifyOrderNoteAttributes(order: ShopifyOrder) {
  const entries = (order.note_attributes || [])
    .map((attribute) => {
      const key = normalizeOptionalText(attribute.name || null, 120);
      const value = normalizeOptionalText(String(attribute.value ?? ''), 500);
      return key && value ? [key, value] as const : null;
    })
    .filter((entry): entry is readonly [string, string] => Boolean(entry));

  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

export function resolveShopifyOrderAttributionTouch(order: ShopifyOrder) {
  const shopifyOrderId = resolveShopifyOrderExternalId(order)?.replace(/^gid:\/\/shopify\/Order\//, '');

  return buildPaymentAttributionTouch({
    sourceType: 'checkout_context',
    sourcePlatform: 'web',
    metadataRecords: [readShopifyOrderNoteAttributes(order)],
    landingUrl: order.landing_site || null,
    referrer: order.referring_site || null,
    metadata: {
      provider: 'shopify',
      shopifyOrderId,
      sourceName: normalizeOptionalText(order.source_name || null),
    },
  });
}
