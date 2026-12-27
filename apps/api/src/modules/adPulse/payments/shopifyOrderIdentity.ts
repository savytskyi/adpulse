import { createHash } from 'node:crypto';
import type { Prisma } from '../../../generated/prisma/client';
import { scopeTenantValue } from '../../../lib/tenantScopedValue';
import { readMetadataRecord } from './paymentUtils';
import { ConflictError } from '../../../middleware/errorHandler';
import { normalizePhone } from '../events/identityResolutionService';

type ShopOrder = { workspaceId: string; userId: string; shopDomain: string; orderId: string };

export function shopifyOrderKey({ workspaceId, shopDomain, orderId }: ShopOrder) {
  return `shopify:${scopeTenantValue(workspaceId, `${shopDomain}:${orderId}`)}`;
}

export function shopifyLegacyOrderKeys({ workspaceId, userId, orderId }: ShopOrder) {
  return [orderId, scopeTenantValue(userId, orderId), scopeTenantValue(workspaceId, orderId)];
}

export async function findShopifyPurchases(tx: Prisma.TransactionClient, order: ShopOrder, linkedId?: string | null) {
  const historicalKeys = shopifyIdVariants(order.orderId, 'Order').flatMap((orderId) => shopifyLegacyOrderKeys({ ...order, orderId }));
  const purchases = await tx.adPulsePurchase.findMany({
    where: {
      workspaceId: order.workspaceId,
      provider: { equals: 'SHOPIFY', mode: 'insensitive' },
      OR: [
        ...(linkedId ? [{ id: linkedId }] : []),
        { externalId: shopifyOrderKey(order) },
        { externalId: { in: historicalKeys } },
        { AND: [{ externalId: { endsWith: `:${order.orderId}` } }, { metadata: { path: ['shopDomain'], equals: order.shopDomain } }] },
      ],
    },
    select: { id: true, externalId: true, provider: true, purchaseKind: true, profileId: true, personId: true, userId: true, email: true, tenantId: true, metadata: true, rawPayload: true },
  });
  return purchases.filter((purchase) => {
    const shop = readMetadataRecord(purchase.metadata)?.shopDomain;
    return purchase.id === linkedId || !shop || shop === order.shopDomain;
  });
}

export function authoritativeShopifyPurchase(purchases: Awaited<ReturnType<typeof findShopifyPurchases>>, linkedId?: string | null) {
  const linked = purchases.find(({ id }) => id === linkedId);
  if (!linked && purchases.length > 1) throw new ConflictError('Multiple Shopify purchases match this order. Review the historical records before importing.');
  return linked ?? purchases[0];
}

type RedactionKind = 'order' | 'contact_order' | 'customer' | 'email' | 'phone';
export type RedactionKey = { kind: RedactionKind; digest: string };

export function shopifyRedactionKey(workspaceId: string, shopDomain: string, kind: RedactionKind, value: string): RedactionKey {
  const canonical = kind === 'email' ? value.trim().toLowerCase() : kind === 'phone' ? value.replace(/\D/g, '') : value.trim();
  return { kind, digest: createHash('sha256').update(JSON.stringify([workspaceId, shopDomain, kind, canonical])).digest('hex') };
}

export async function findShopifyRedactionKinds(tx: Prisma.TransactionClient, order: ShopOrder, customerId?: string | null,
  emails: Array<string | null | undefined> = [], phones: Array<string | null | undefined> = [],
) {
  const { workspaceId, shopDomain, orderId } = order;
  const keys = [
    shopifyRedactionKey(workspaceId, shopDomain, 'order', orderId),
    shopifyRedactionKey(workspaceId, shopDomain, 'contact_order', orderId),
    ...(customerId ? [shopifyRedactionKey(workspaceId, shopDomain, 'customer', customerId)] : []),
    ...emails.flatMap((email) => email?.trim() ? [shopifyRedactionKey(workspaceId, shopDomain, 'email', email)] : []),
    ...phones.flatMap((phone) => {
      const normalized = normalizePhone(phone);
      return normalized && /\d/.test(normalized) ? [shopifyRedactionKey(workspaceId, shopDomain, 'phone', normalized)] : [];
    }),
  ];
  const matches = await tx.shopifyRedaction.findMany({ where: { workspaceId, shopDomain, OR: keys }, select: { kind: true } });
  return new Set(matches.map(({ kind }) => kind));
}

export function shopifyId(value: unknown, resource: 'Order' | 'Customer') {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = String(value).trim();
  const prefix = `gid://shopify/${resource}/`;
  return (raw.startsWith(prefix) ? raw.slice(prefix.length) : raw) || null;
}

export function shopifyIdVariants(id: string, resource: 'Order' | 'Customer') {
  return [id, `gid://shopify/${resource}/${id}`];
}
