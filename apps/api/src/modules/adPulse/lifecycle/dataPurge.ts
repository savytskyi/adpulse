import { lockOpenWorkspace } from '../../../lib/workspaceLock';
import { archivedShopifyStore, historicalShopifyPhone, removeShopifyIdentitySources, type LegacyContact } from './shopifyIdentityOwnership';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { platformDbToSlug } from '../types';
import { identityResolutionService } from '../events/identityResolutionService';
import { commitWithLease } from '../../../lib/schedulerLock';
import { daysAfter, providerPolicies, type ProviderPolicy } from './retentionPolicies';

const BATCH_ROWS = 5_000;

type Selection = { table: string; where: Prisma.Sql };
/** Either counts the rows or deletes them, so that a dry run and a real run can never select different rows. */
type Mode = 'count' | 'delete';

const identifier = (name: string) => {
  if (!/^[A-Za-z_]+$/.test(name)) throw new Error('Unexpected table name');
  return Prisma.raw(`"${name}"`);
};

/** Short transactions keep the locks small. A stopped run continues where it ended. */
async function run({ table, where }: Selection, mode: Mode, signal?: AbortSignal) {
  if (mode === 'count') {
    const [row] = await prisma.$queryRaw<Array<{ rows: number }>>`SELECT COUNT(*)::int AS "rows" FROM ${identifier(table)} t WHERE ${where}`;
    return row?.rows || 0;
  }
  let deleted = 0;
  for (;;) {
    signal?.throwIfAborted();
    const count = await commitWithLease(prisma, (tx) => tx.$executeRaw`
      DELETE FROM ${identifier(table)} WHERE ctid = ANY(ARRAY(
        SELECT t.ctid FROM ${identifier(table)} t WHERE ${where} LIMIT ${BATCH_ROWS}))`);
    deleted += count;
    if (count < BATCH_ROWS) return deleted;
  }
}

/**
 * Deletes a closed workspace with everything in it. The large tables go first in batches, and the last statement removes
 * the workspace and whatever a late writer added. The list comes from the database, so a new table needs no change here.
 */
export async function purgeWorkspace(workspaceId: string, signal?: AbortSignal) {
  const tables = await prisma.$queryRaw<Array<{ table: string; column: string }>>`
    SELECT c.conrelid::regclass::text AS "table", a.attname AS "column"
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confdeltype = 'c' AND c.confrelid = '"Workspace"'::regclass
    ORDER BY 1`;
  let deleted = 0;
  for (const { table, column } of tables) {
    deleted += await run({ table: table.replaceAll('"', ''), where: Prisma.sql`t.${identifier(column)} = ${workspaceId}` }, 'delete', signal);
  }
  signal?.throwIfAborted();
  // Only a workspace that its owner closed can go.
  deleted += await commitWithLease(prisma, async (tx) => (
    await tx.workspace.deleteMany({ where: { id: workspaceId, deletionRequestedAt: { not: null } } })).count);
  return deleted;
}

/**
 * Reports are one document for all providers, so one provider's figures cannot be taken out of them. A report that
 * contains the provider goes as a whole. The facts of the other providers stay, and a new report can be made from them.
 */
function reportsWithPlatform(platform: string): Prisma.Sql {
  const slug = platformDbToSlug[platform as keyof typeof platformDbToSlug];
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM unnest(t."accountScopeKeys") k WHERE k LIKE ${`${slug}:%`})
    OR EXISTS (SELECT 1 FROM "ReportCampaignRow" r WHERE r."reportRunId" = t."id" AND r."platform"::text = ${platform})
    OR EXISTS (SELECT 1 FROM "ReportMetricRow" r WHERE r."reportRunId" = t."id" AND r."platform"::text = ${platform})
    OR t."summary"::text LIKE ${`%"${slug}"%`})`;
}

const text = (column: string, values: readonly string[]) => (
  Prisma.sql`t.${identifier(column)}::text IN (${Prisma.join([...values])})`);

/** Connections that the workspace uses again keep their data. */
const unused = Prisma.sql`t."status"::text = 'DISCONNECTED'`;

async function isConnected(workspaceId: string, { sources }: ProviderPolicy) {
  const [row] = await prisma.$queryRaw<Array<{ connected: boolean }>>`
    SELECT EXISTS (SELECT 1 FROM "PlatformConnection" WHERE "workspaceId" = ${workspaceId}
        AND "platform"::text = ${sources.ads || ''} AND "status"::text <> 'DISCONNECTED')
      OR EXISTS (SELECT 1 FROM "PaymentIntegration" WHERE "workspaceId" = ${workspaceId}
        AND "provider"::text = ${sources.payments || ''} AND "status"::text <> 'DISCONNECTED')
      OR EXISTS (SELECT 1 FROM "AttributionProviderAccount" WHERE "workspaceId" = ${workspaceId}
        AND "provider"::text = ${sources.attribution || ''} AND "status"::text <> 'DISCONNECTED')
      OR EXISTS (SELECT 1 FROM "SocialAudienceAuthConnection" WHERE "workspaceId" = ${workspaceId}
        AND "provider" = ANY(${sources.audienceAuth || []}) AND "status"::text <> 'DISCONNECTED')
      OR EXISTS (SELECT 1 FROM "OrganicSocialAuthConnection" WHERE "workspaceId" = ${workspaceId}
        AND "provider" = ANY(${sources.organic || []}) AND "status"::text <> 'DISCONNECTED')
      OR EXISTS (SELECT 1 FROM "MessagingConnection" WHERE "workspaceId" = ${workspaceId}
        AND "provider" = ANY(${sources.messaging || []}) AND "status" <> 'disconnected')
      OR EXISTS (SELECT 1 FROM "TelegramChatConnection" WHERE "workspaceId" = ${workspaceId}
        AND ${Boolean(sources.telegram)} AND "isActive")
      AS "connected"`;
  return Boolean(row?.connected);
}

/** The rows of one provider in one workspace. Children come before the rows that they refer to. */
function providerSelections(workspaceId: string, { sources }: ProviderPolicy): Selection[] {
  const here = Prisma.sql`t."workspaceId" = ${workspaceId}`;
  const and = (table: string, condition: Prisma.Sql): Selection => ({ table, where: Prisma.sql`${here} AND ${condition}` });
  const selections: Selection[] = [];
  if (sources.ads) {
    const platform = text('platform', [sources.ads]);
    const slug = platformDbToSlug[sources.ads];
    selections.push(
      and('ReportRun', reportsWithPlatform(sources.ads)),
      { table: 'DailyInsightSnapshot', where: here }, { table: 'OperatorAlertState', where: here }, { table: 'Incident', where: here },
      { table: 'DerivedResult', where: here },
      and('AdPulseDailyAdMetric', platform), and('AdPulseDailyConversionMetric', platform),
      and('AdPulseDailySyncState', Prisma.sql`t."sourceType" = 'ADS' AND lower(t."source") = ${slug}`),
      // Accounts, their coverage rows and the connection itself.
      and('AdAccount', Prisma.sql`EXISTS (SELECT 1 FROM "PlatformConnection" c
        WHERE c."id" = t."platformConnectionId" AND c."platform"::text = ${sources.ads})`),
      and('PlatformConnection', platform),
    );
  }
  if (sources.audience) {
    const provider = text('provider', sources.audience);
    selections.push(
      and('SocialAudienceDailyMetric', provider),
      and('SocialAudienceConnection', Prisma.sql`${provider} AND ${unused}`),
    );
  }
  if (sources.audienceAuth) {
    selections.push(and('SocialAudienceAuthConnection', Prisma.sql`${text('provider', sources.audienceAuth)} AND ${unused}`));
  }
  if (sources.organic) {
    const provider = text('provider', sources.organic);
    selections.push(and('OrganicSocialDailyMetric', provider),
      and('OrganicSocialConnection', provider), and('OrganicSocialAuthConnection', provider));
  }
  if (sources.messaging) {
    const provider = text('provider', sources.messaging);
    selections.push(and('Conversation', provider), and('MessagingConnection', provider));
  }
  if (sources.payments) {
    const source = sources.payments.toLowerCase();
    if (source === 'shopify') {
      const ownedTouch = Prisma.sql`x."workspaceId" = ${workspaceId} AND x."sourceType" = 'checkout_context'
        AND x."metadata"->>'provider' = 'shopify'`;
      selections.push(
        and('AdPulseEvent', Prisma.sql`t."type" = 'attribution_touch' AND EXISTS (
          SELECT 1 FROM "AdPulseAttributionTouch" x WHERE x."id" = t."attributionTouchId" AND ${ownedTouch})`),
        and('AdPulseAttributionTouch', Prisma.sql`t."sourceType" = 'checkout_context' AND t."metadata"->>'provider' = 'shopify'`),
      );
    }
    selections.push(
      // Attributed revenue is part of every report and snapshot, without a provider name.
      { table: 'ReportRun', where: here },
      { table: 'DailyInsightSnapshot', where: here }, { table: 'OperatorAlertState', where: here }, { table: 'Incident', where: here },
      { table: 'DerivedResult', where: here },
      and('AdPulseDailyPaymentMetric', Prisma.sql`t."source" = ${source}`),
      and('AdPulseEvent', Prisma.sql`EXISTS (SELECT 1 FROM "AdPulsePurchase" p
        WHERE p."id" = t."purchaseId" AND lower(p."provider") = ${source})`),
      and('AdPulsePurchase', Prisma.sql`lower(t."provider") = ${source}`),
      // Payments, refunds and webhook events belong to the integration.
      and('PaymentRefund', Prisma.sql`lower(t."provider") = ${source}`),
      and('PaymentRecord', Prisma.sql`lower(t."provider") = ${source}`),
      and('PaymentIntegration', text('provider', [sources.payments])),
    );
  }
  if (sources.attribution) {
    selections.push(...['AttributionEvent', 'AttributionTouchpoint', 'AttributionCohort', 'AttributionLink', 'AttributionProviderAccount']
      .map((table) => and(table, text('provider', [sources.attribution!]))));
  }
  if (sources.telegram) {
    selections.push(...['TelegramInboundEvent', 'TelegramDailyAggregate', 'TelegramRedirectClick', 'TelegramIntegration', 'TelegramCustomerBotSender']
      .map((table) => ({ table, where: here })));
  }
  if (sources.people) {
    const provider = text('provider', sources.people);
    selections.push(
      and('AdPulseEvent', text('sourcePlatform', sources.people)),
      and('AdPulseAttributionTouch', text('sourcePlatform', sources.people)),
      and('PersonEvent', provider), and('AudienceMembership', provider), and('AudienceSource', provider), and('PersonIdentity', provider),
    );
  }
  return selections;
}

async function findPeople(workspaceId: string, { sources }: ProviderPolicy) {
  if (!sources.people) return [];
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT DISTINCT "personId" AS "id" FROM "PersonIdentity"
    WHERE "workspaceId" = ${workspaceId} AND "provider" IN (${Prisma.join(sources.people)})`;
  return rows.map(({ id }) => id);
}

/**
 * A person can be known from several sources. Without any source left the person goes. Otherwise the name and contact
 * details that no remaining source knows are cleared, and the totals are counted again.
 */
export async function settlePeopleTx(tx: Prisma.TransactionClient, workspaceId: string, ids: string[]) {
  if (!ids.length) return 0;
  const removed = await tx.$executeRaw`
    DELETE FROM "Person" p WHERE p."workspaceId" = ${workspaceId} AND p."id" = ANY(${ids})
      AND NOT EXISTS (SELECT 1 FROM "PersonIdentity" i WHERE i."personId" = p."id")
      AND NOT EXISTS (SELECT 1 FROM "PersonEvent" e WHERE e."personId" = p."id")
      AND NOT EXISTS (SELECT 1 FROM "AdPulsePurchase" x WHERE x."personId" = p."id")
      AND NOT EXISTS (SELECT 1 FROM "PaymentRecord" r WHERE r."personId" = p."id")`;
  await tx.$executeRaw`
    UPDATE "Person" p SET "updatedAt" = now(), "metadata" = NULL, "avatarUrl" = NULL, "firstName" = NULL, "lastName" = NULL,
      "displayName" = (SELECT i."displayName" FROM "PersonIdentity" i WHERE i."personId" = p."id" AND i."displayName" IS NOT NULL ORDER BY i."lastSeenAt" DESC LIMIT 1),
      "email" = (SELECT i."email" FROM "PersonIdentity" i WHERE i."personId" = p."id" AND i."normalizedEmail" IS NOT NULL ORDER BY i."lastSeenAt" DESC LIMIT 1),
      "normalizedEmail" = (SELECT i."normalizedEmail" FROM "PersonIdentity" i WHERE i."personId" = p."id" AND i."normalizedEmail" IS NOT NULL ORDER BY i."lastSeenAt" DESC LIMIT 1),
      "phone" = (SELECT i."phone" FROM "PersonIdentity" i WHERE i."personId" = p."id" AND i."normalizedPhone" IS NOT NULL ORDER BY i."lastSeenAt" DESC LIMIT 1),
      "normalizedPhone" = (SELECT i."normalizedPhone" FROM "PersonIdentity" i WHERE i."personId" = p."id" AND i."normalizedPhone" IS NOT NULL ORDER BY i."lastSeenAt" DESC LIMIT 1)
    WHERE p."workspaceId" = ${workspaceId} AND p."id" = ANY(${ids})`;
  const remaining = await tx.person.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, projectId: true } });
  for (const { id, projectId } of remaining) {
    await identityResolutionService.recalculatePersonRevenue(projectId, workspaceId, id, tx);
  }
  return removed;
}

export async function settlePeople(workspaceId: string, people: string[], signal?: AbortSignal) {
  let deleted = 0;
  for (let start = 0; start < people.length; start += 500) {
    signal?.throwIfAborted();
    const ids = people.slice(start, start + 500);
    deleted += await commitWithLease(prisma, async (tx) => {
      return settlePeopleTx(tx, workspaceId, ids);
    });

  }
  return deleted;
}

/** Profiles that existed only for the deleted purchases and events hold hashed or plain contact details. */
const orphanProfiles = (workspaceId: string): Selection => ({
  table: 'AdPulseIdentityProfile',
  where: Prisma.sql`t."workspaceId" = ${workspaceId} AND t."userId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "AdPulsePurchase" x WHERE x."profileId" = t."id")
    AND NOT EXISTS (SELECT 1 FROM "AdPulseEvent" x WHERE x."profileId" = t."id")
    AND NOT EXISTS (SELECT 1 FROM "AdPulseAttributionTouch" x WHERE x."profileId" = t."id")`,
});

const telegramConfigurationTables = new Set([
  'TelegramIntegration', 'TelegramCustomerBotSender', 'SocialAudienceConnection', 'AudienceSource',
]);

export type ProviderInventory = { provider: string; tables: Record<string, number>; rows: number };

export async function countProviderData(workspaceId: string, policy: ProviderPolicy): Promise<ProviderInventory> {
  const tables: Record<string, number> = {};
  for (const selection of providerSelections(workspaceId, policy)) {
    // Configuration is included in erasure but does not indicate Telegram activity was collected.
    if (policy.sources.telegram && telegramConfigurationTables.has(selection.table)) continue;
    const rows = await run(selection, 'count');
    if (rows) tables[selection.table] = (tables[selection.table] || 0) + rows;
  }
  return { provider: policy.key, tables, rows: Object.values(tables).reduce((sum, rows) => sum + rows, 0) };
}

async function purgeShopifyData(workspaceId: string, policy: ProviderPolicy, signal?: AbortSignal) {
  return prisma.$transaction((tx) => commitWithLease(tx, async () => {
    if (!await lockOpenWorkspace(tx, workspaceId, true)) return { outcome: 'deleted' as const, deleted: 0 };
    const [integration] = await tx.$queryRaw<Array<{ status: string; shopDomain: string | null }>>`
      SELECT "status", CASE WHEN "metadata"->>'bindingNeedsReview' IS DISTINCT FROM 'true'
        THEN "externalAccountId" END AS "shopDomain" FROM "PaymentIntegration" WHERE "workspaceId" = ${workspaceId} AND "provider" = 'SHOPIFY' FOR UPDATE`;
    if (integration && integration.status !== 'DISCONNECTED') return { outcome: 'reconnected' as const, deleted: 0 };

    const [orders, purchases, identities] = await Promise.all([
      tx.paymentRecord.findMany({
        where: { workspaceId, provider: { equals: 'shopify', mode: 'insensitive' } },
        select: { shopifyPurchaseId: true, externalPaymentId: true, customerEmail: true, metadata: true, personId: true },
      }),
      tx.adPulsePurchase.findMany({
        where: { workspaceId, provider: { equals: 'shopify', mode: 'insensitive' } },
        select: { id: true, externalId: true, profileId: true, tenantId: true, personId: true, email: true, rawPayload: true },
      }),
      tx.personIdentity.findMany({ where: { workspaceId, provider: 'shopify' }, select: { personId: true } }),
    ]);
    const orderByPurchase = new Map(orders.flatMap((order) => order.shopifyPurchaseId ? [[order.shopifyPurchaseId, order] as const] : []));
    const orderByReference = new Map(orders.map((order) => [order.externalPaymentId, order]));
    const legacy: LegacyContact[] = [];
    for (const purchase of purchases) {
      const order = orderByPurchase.get(purchase.id) ?? orderByReference.get(purchase.externalId)
        ?? orderByReference.get(purchase.externalId.slice(purchase.externalId.indexOf(':') + 1));
      const email = purchase.email || order?.customerEmail;
      const phone = historicalShopifyPhone(order?.metadata, purchase.rawPayload);
      if (email) legacy.push({ ...purchase, type: 'email', value: email });
      if (typeof phone === 'string') legacy.push({ ...purchase, type: 'phone', value: phone });
    }
    const people = [...new Set([...orders, ...purchases, ...identities].flatMap(({ personId }) => personId ? [personId] : []))];

    const shops = await tx.$queryRaw<Array<{ shopDomain: string }>>`
      SELECT "metadata"->>'shopDomain' AS "shopDomain" FROM "PaymentRecord"
        WHERE "workspaceId" = ${workspaceId} AND lower("provider") = 'shopify' AND "metadata" ? 'shopDomain'
      UNION
      SELECT "metadata"->>'shopDomain' AS "shopDomain" FROM "AdPulsePurchase"
        WHERE "workspaceId" = ${workspaceId} AND lower("provider") = 'shopify' AND "metadata" ? 'shopDomain'
    `;
    const domains = new Set(shops.map(({ shopDomain }) => shopDomain));
    if (integration?.shopDomain) domains.add(integration.shopDomain);
    await tx.shopifyRedaction.createMany({
      data: [...domains].filter((domain) => /^[a-z0-9-]+\.myshopify\.com$/.test(domain))
        .map((shopDomain) => ({ workspaceId, shopDomain, ...archivedShopifyStore })),
      skipDuplicates: true,
    });

    let deleted = 0;
    for (const { table, where } of providerSelections(workspaceId, policy)) {
      signal?.throwIfAborted();
      deleted += await tx.$executeRaw`DELETE FROM ${identifier(table)} t WHERE ${where}`;
    }

    await removeShopifyIdentitySources(tx, { workspaceId, legacy });
    // Preserve independently sourced identities even when purchases were the profile's only current activity.
    const orphan = orphanProfiles(workspaceId);
    deleted += await tx.$executeRaw`DELETE FROM "AdPulseIdentityProfile" t WHERE ${orphan.where}
      AND NOT EXISTS (SELECT 1 FROM "AdPulseExternalIdentity" x WHERE x."profileId" = t."id")`;
    deleted += await settlePeopleTx(tx, workspaceId, people);
    return { outcome: 'deleted' as const, deleted };
  }), { timeout: 60_000 });
}

/** `reconnected` means that the workspace uses the provider again, so nothing was deleted. */
export async function purgeProviderData(workspaceId: string, policy: ProviderPolicy, signal?: AbortSignal) {
  if (policy.key === 'shopify') return purgeShopifyData(workspaceId, policy, signal);
  if (await isConnected(workspaceId, policy)) {
    // The channels that were not connected again still go.
    let deleted = 0;
    if (policy.sources.audience) {
      deleted += await run({
        table: 'SocialAudienceDailyMetric',
        where: Prisma.sql`t."workspaceId" = ${workspaceId} AND ${text('provider', policy.sources.audience)} AND EXISTS (
          SELECT 1 FROM "SocialAudienceConnection" c WHERE c."id" = t."socialAudienceConnectionId" AND c."status"::text = 'DISCONNECTED')`,
      }, 'delete', signal);
    }
    return { outcome: 'reconnected' as const, deleted };
  }
  const people = await findPeople(workspaceId, policy);
  let deleted = 0;
  for (const selection of providerSelections(workspaceId, policy)) deleted += await run(selection, 'delete', signal);
  if (policy.sources.audience) {
    // A delivered report can quote audience numbers in its text.
    await commitWithLease(prisma, (tx) => tx.reportRun.updateMany({
      where: { workspaceId, message: { contains: policy.label, mode: 'insensitive' } }, data: { message: null },
    }));
  }
  if (people.length) deleted += await settlePeople(workspaceId, people, signal);
  if (policy.sources.payments || policy.sources.people) deleted += await run(orphanProfiles(workspaceId), 'delete', signal);
  return { outcome: 'deleted' as const, deleted };
}

export { isConnected as isProviderConnected };

function expiredSelections(policy: ProviderPolicy, now: Date): Selection[] {
  const { sources, maxAgeDays, maxDaysWithoutAuthorization } = policy;
  const selections: Selection[] = [];
  if (maxAgeDays && sources.ads) {
    // The age of our copy counts, not the day that it describes: a day that was backfilled late is a new copy.
    const old = Prisma.sql`t."createdAt" < ${daysAfter(now, -maxAgeDays)}`;
    const platform = text('platform', [sources.ads]);
    selections.push(
      { table: 'ReportRun', where: Prisma.sql`${old} AND ${reportsWithPlatform(sources.ads)}` },
      // Before the rows below, which show that a result was made from expired data.
      { table: 'DerivedResult', where: Prisma.sql`EXISTS (SELECT 1 FROM "AdPulseDailyAdMetric" m
        WHERE m."workspaceId" = t."workspaceId" AND m."platform"::text = ${sources.ads} AND m."createdAt" < ${daysAfter(now, -maxAgeDays)})` },
      { table: 'DailyInsightSnapshot', where: Prisma.sql`${old} AND EXISTS (SELECT 1 FROM "PlatformConnection" c
        WHERE c."workspaceId" = t."workspaceId" AND c."platform"::text = ${sources.ads})` },
      // The evidence of an incident can quote these figures. An open one gets new evidence with every evaluation.
      { table: 'Incident', where: Prisma.sql`t."lastSeenAt" < ${daysAfter(now, -maxAgeDays)} AND EXISTS (SELECT 1 FROM "PlatformConnection" c
        WHERE c."workspaceId" = t."workspaceId" AND c."platform"::text = ${sources.ads})` },
      { table: 'AdPulseDailyAdMetric', where: Prisma.sql`${old} AND ${platform}` },
      { table: 'AdPulseDailyConversionMetric', where: Prisma.sql`${old} AND ${platform}` },
    );
  }
  if (maxDaysWithoutAuthorization && sources.audience) {
    selections.push({
      table: 'SocialAudienceDailyMetric',
      where: Prisma.sql`${text('provider', sources.audience)} AND EXISTS (SELECT 1 FROM "SocialAudienceConnection" c
        WHERE c."id" = t."socialAudienceConnectionId" AND c."status"::text <> 'CONNECTED'
          AND COALESCE(c."reconnectRequiredAt", c."updatedAt") < ${daysAfter(now, -maxDaysWithoutAuthorization)})`,
    });
  }
  return selections;
}

/** Data that is older than its provider allows, in all workspaces. */
export async function processExpiredProviderData(mode: Mode, now = new Date(), signal?: AbortSignal): Promise<ProviderInventory[]> {
  const found: ProviderInventory[] = [];
  for (const policy of providerPolicies) {
    const tables: Record<string, number> = {};
    for (const selection of expiredSelections(policy, now)) {
      const rows = await run(selection, mode, signal);
      if (rows) tables[selection.table] = rows;
    }
    const rows = Object.values(tables).reduce((sum, count) => sum + count, 0);
    if (rows) found.push({ provider: policy.key, tables, rows });
  }
  return found;
}
