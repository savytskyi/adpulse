import { Prisma } from '../../../generated/prisma/client';
import { scopeTenantValue } from '../../../lib/tenantScopedValue';
import { normalizeEmail, normalizePhone } from '../events/identityResolutionService';

// Keep routing signed notices after a store purge without keeping its payment records.
export const archivedShopifyStore = { kind: 'store_binding', digest: '' } as const;

const shopifyTypes = ['shopify_order_id', 'shopify_customer_id'];

export type LegacyContact = { profileId: string; personId?: string | null; userId?: string | null; tenantId?: string | null; type: string; value: string };

function jsonRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

export function historicalShopifyPhone(metadata: Prisma.JsonValue | null | undefined, payload: Prisma.JsonValue | null | undefined) {
  const raw = jsonRecord(payload);
  const number = jsonRecord(metadata)?.phone ?? raw?.phone ?? jsonRecord(raw?.customer)?.phone;
  return typeof number === 'string' ? number : null;
}

/**
 * Sources added by the event store identify the order that observed a shared identity. Earlier rows have
 * no ownership marker, so use the imported contact and corroborating records to resolve legacy copies.
 */
export async function removeShopifyIdentitySources(tx: Prisma.TransactionClient, input: {
  workspaceId: string;
  sources?: string[];
  legacy: LegacyContact[];
}) {
  const { workspaceId, sources, legacy } = input;
  const matches = legacy.flatMap(({ profileId, tenantId, type, value }) =>
    [...new Set([value, scopeTenantValue(tenantId ?? null, value, 191), scopeTenantValue(workspaceId, value, 191)])]
      .map((stored) => ({ profileId, type, value: stored })));
  const profileIds = [...new Set(legacy.map(({ profileId }) => profileId))];
  const tagged = sources ? Prisma.sql`EXISTS (SELECT 1 FROM unnest("sources") source WHERE source = ANY(${sources}))`
    : Prisma.sql`EXISTS (SELECT 1 FROM unnest("sources") source WHERE source LIKE 'shopify:%')`;
  // Lock before inspecting ownership so a concurrent observation cannot lose an independently sourced identity.
  const taggedIds = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "AdPulseExternalIdentity" WHERE "workspaceId" = ${workspaceId} AND ${tagged} FOR UPDATE`;
  const identities = await tx.adPulseExternalIdentity.findMany({
    where: {
      workspaceId,
      OR: [
        { id: { in: taggedIds.map(({ id }) => id) } },
        ...(matches.length ? [{ OR: matches }] : []),
        ...(!sources ? [{ type: { in: shopifyTypes } }] : []),
      ],
    },
    include: { profile: { select: { user: { select: { email: true, phoneNumber: true } } } } },
  });

  for (const identity of identities) {
    const remaining = identity.sources.filter((source) => sources ? !sources.includes(source) : !source.startsWith('shopify:'));
    if (remaining.length) {
      if (remaining.length !== identity.sources.length) {
        await tx.adPulseExternalIdentity.update({ where: { id: identity.id }, data: { sources: remaining } });
      }
      continue;
    }
    const candidate = matches.find(({ profileId, type, value }) =>
      profileId === identity.profileId && type === identity.type && value === identity.value);
    const providerIdentity = shopifyTypes.includes(identity.type);
    if (!providerIdentity && candidate) {
      const known = legacy.find(({ profileId, type, value, tenantId }) => profileId === candidate.profileId && type === candidate.type
        && [value, scopeTenantValue(tenantId ?? null, value, 191), scopeTenantValue(workspaceId, value, 191)].includes(candidate.value))!;
      const phone = known.type === 'phone';
      const contactValue = phone ? normalizePhone(known.value) : normalizeEmail(known.value);
      const registeredValue = phone ? normalizePhone(identity.profile.user?.phoneNumber) : normalizeEmail(identity.profile.user?.email);
      const proven = contactValue && (registeredValue === contactValue || (known.personId && await tx.personIdentity.findFirst({
        where: {
          workspaceId, personId: known.personId,
          ...(phone ? { normalizedPhone: contactValue } : { normalizedEmail: contactValue }),
        },
        select: { id: true },
      })) || (!phone && await tx.adPulsePurchase.findFirst({
        where: { workspaceId, profileId: identity.profileId, email: { equals: contactValue, mode: 'insensitive' } },
        select: { id: true },
      })));
      if (proven) continue;
    }
    // A concurrent non-Shopify observation may have supplied provenance for a legacy row.
    await tx.adPulseExternalIdentity.deleteMany({ where: { id: identity.id, sources: { equals: identity.sources } } });
  }
  return profileIds;
}
