import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { BadRequestError, UnauthorizedError } from '../../../middleware/errorHandler';
import { requestDeletion } from '../lifecycle/deletionLedger';
import { settlePeopleTx } from '../lifecycle/dataPurge';
import { normalizeEmail, normalizePhone } from '../events/identityResolutionService';
import { findShopifyPurchases, shopifyId, shopifyIdVariants, shopifyLegacyOrderKeys, shopifyOrderKey, shopifyRedactionKey } from './shopifyOrderIdentity';
import { archivedShopifyStore, historicalShopifyPhone, removeShopifyIdentitySources, type LegacyContact } from '../lifecycle/shopifyIdentityOwnership';
import { lockOpenWorkspace } from '../../../lib/workspaceLock';
import { readMetadataRecord } from './paymentUtils';
import { daysAfter } from '../lifecycle/retentionPolicies';
import { normalizeShopifyShopDomain, parseShopifyJson, readShopifyClientSecret, SHOPIFY_PROVIDER, verifyShopifyWebhookHmac } from './shopifyPaymentUtils';

/**
 * The three webhooks that Shopify requires from every app in its store. They belong to the app, not to one connection,
 * so they also arrive after the store was disconnected.
 * https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance
 */
const SHOPIFY_DEADLINE_DAYS = 30;

type ComplianceInput = { rawBody?: string; signature?: string; topic?: string; webhookId?: string };
type CompliancePayload = {
  shop_domain?: string;
  customer?: { id?: string | number; email?: string | null; phone?: string | null };
  orders_requested?: Array<string | number>;
  orders_to_redact?: Array<string | number>;
  data_request?: { id?: string | number };
};

const ids = (values: unknown) => Array.isArray(values)
  ? [...new Set(values.map((value: unknown) => shopifyId(value, 'Order')).filter((id): id is string => Boolean(id)))]
  : [];

type ShopIntegration = { id: string; workspaceId: string; userId: string; externalAccountId: string | null };

function historicalShopifyOrders(tx: Prisma.TransactionClient, current: ShopIntegration, shopDomain: string, match: Prisma.Sql) {
  // Recover the provider's original keys when legacy compliance cleared the payment before finding the purchase.
  return tx.$queryRaw<Array<{ orderId: string; customerId: string | null }>>`
    SELECT p."rawPayload"->>'id' AS "orderId",
           p."rawPayload"->'customer'->>'id' AS "customerId"
    FROM "AdPulsePurchase" p
    WHERE p."workspaceId" = ${current.workspaceId} AND lower(p."provider") = 'shopify'
      AND COALESCE(p."metadata"->>'shopDomain', ${current.externalAccountId}) = ${shopDomain}
      AND p."rawPayload"->>'id' IS NOT NULL AND (${match})`;
}

function shopifyCustomerMarkers(workspaceId: string, shopDomain: string, orders: string[], subjects: string[], email?: string | null, phone?: string | null) {
  return [
    ...orders.map((id) => shopifyRedactionKey(workspaceId, shopDomain, 'order', id)),
    ...subjects.map((id) => shopifyRedactionKey(workspaceId, shopDomain, 'customer', id)),
    ...(email ? [shopifyRedactionKey(workspaceId, shopDomain, 'email', email)] : []),
    ...(phone && /\d/.test(phone) ? [shopifyRedactionKey(workspaceId, shopDomain, 'phone', phone)] : []),
  ].map((key) => ({ workspaceId, shopDomain, ...key }));
}

export async function redactShopifyCustomerTx(
  tx: Prisma.TransactionClient, current: ShopIntegration, shopDomain: string, payload: CompliancePayload, orderOnly = false,
) {
  const { workspaceId, userId } = current;
  const customerId = shopifyId(payload.customer?.id, 'Customer');
  const email = normalizeEmail(payload.customer?.email);
  const phone = normalizePhone(payload.customer?.phone);
  const orders = ids(payload.orders_to_redact);
  if (!orders.length && !customerId && !email && !phone) return;

  const providerScope = { workspaceId, paymentIntegrationId: current.id, provider: { equals: SHOPIFY_PROVIDER, mode: 'insensitive' as const } };
  const phoneDigits = phone?.replace(/\D/g, '');
  const phoneVariants = phoneDigits ? [phoneDigits, ...(phone?.startsWith('+') ? [`00${phoneDigits}`] : [])] : [];
  const contactOnly = !customerId && !orders.length;
  const contactMatch: Prisma.PaymentRecordWhereInput[] = [
    ...(email ? [{ customerEmail: { equals: email, mode: 'insensitive' as const } }] : []),
    ...(phoneVariants.length && !orders.length ? [{
      id: { in: (await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "PaymentRecord" WHERE "workspaceId" = ${workspaceId} AND "paymentIntegrationId" = ${current.id}
          AND regexp_replace(COALESCE("metadata"->>'phone', "rawPayload"->'customer'->>'phone', "rawPayload"->>'phone', ''), '[^0-9]', '', 'g') = ANY(${phoneVariants})
      `).map(({ id }) => id) },
    }] : []),
  ];
  const historicalContacts = contactOnly && (email || phoneVariants.length)
    ? await historicalShopifyOrders(tx, current, shopDomain, Prisma.sql`
        ${email !== null} AND ${email} = ANY(ARRAY[lower(p."email"), lower(p."rawPayload"->'customer'->>'email')])
        OR regexp_replace(COALESCE(p."rawPayload"->'customer'->>'phone', p."rawPayload"->>'phone', ''), '[^0-9]', '', 'g') = ANY(${phoneVariants})`)
    : [];
  const contactOrderIds = historicalContacts.flatMap(({ orderId }) => shopifyId(orderId, 'Order') ?? []);
  const contactRecords = contactMatch.length && !orders.length ? await tx.paymentRecord.findMany({
    where: {
      ...providerScope,
      // A contact on an ID-based request can corroborate a guest order, not a different known ID.
      ...(customerId ? { externalCustomerId: null } : {}), OR: contactMatch,
    },
  }) : [];
  const scopedContacts = contactRecords.filter((record) =>
    (readMetadataRecord(record.metadata)?.shopDomain ?? current.externalAccountId) === shopDomain);
  const listedCustomers = !orderOnly && !customerId && orders.length ? await tx.paymentRecord.findMany({
    where: { ...providerScope, externalPaymentId: { in: orders.flatMap((id) => shopifyIdVariants(id, 'Order')) } },
    select: { externalCustomerId: true, metadata: true },
  }) : [];
  const subjects = [...new Set([
    ...(customerId ? [customerId] : []),
    ...(contactOnly ? [
      ...historicalContacts.map((row) => row.customerId),
      ...scopedContacts.map((row) => row.externalCustomerId),
    ].flatMap((value) => shopifyId(value, 'Customer') ?? []) : []),
    ...listedCustomers.filter((row) => (readMetadataRecord(row.metadata)?.shopDomain ?? current.externalAccountId) === shopDomain)
      .flatMap((row) => shopifyId(row.externalCustomerId, 'Customer') ?? []),
  ])];
  const customerIds = subjects.flatMap((id) => shopifyIdVariants(id, 'Customer'));
  const historical = customerIds.length ? await historicalShopifyOrders(tx, current, shopDomain,
    Prisma.sql`p."rawPayload"->'customer'->>'id' = ANY(${customerIds})`) : [];
  const historicalOrderIds = [...contactOrderIds, ...historical.flatMap(({ orderId }) => shopifyId(orderId, 'Order') ?? [])];
  const requestedOrderIds = [...new Set([...orders, ...historicalOrderIds])];
  const records = await tx.paymentRecord.findMany({
    where: { ...providerScope, OR: [
      { externalPaymentId: { in: requestedOrderIds.flatMap((id) => shopifyIdVariants(id, 'Order')) } },
      { externalCustomerId: { in: customerIds } },
      { id: { in: scopedContacts.map(({ id }) => id) } },
    ] },
  });
  const owned = records.filter((record) => {
    const shop = readMetadataRecord(record.metadata)?.shopDomain;
    return shop ? shop === shopDomain : current.externalAccountId === shopDomain
      || historicalOrderIds.includes(shopifyId(record.externalPaymentId, 'Order') ?? '');
  });
  const orderIds = [...new Set([...requestedOrderIds, ...owned.map(({ externalPaymentId }) => shopifyId(externalPaymentId, 'Order')!)])];
  const recordIds = owned.map(({ id }) => id);
  const unresolvedContacts = contactOnly ? [...new Set([
    ...historicalContacts.filter((row) => !row.customerId).map((row) => row.orderId),
    ...scopedContacts.filter((row) => !row.externalCustomerId).map((row) => row.externalPaymentId),
  ].flatMap((value) => shopifyId(value, 'Order') ?? []))] : [];

  await tx.shopifyRedaction.createMany({
    data: [
      ...shopifyCustomerMarkers(workspaceId, shopDomain, orderIds, subjects, contactOnly ? email : null, contactOnly ? phone : null),
      ...unresolvedContacts.map((id) => ({ workspaceId, shopDomain, ...shopifyRedactionKey(workspaceId, shopDomain, 'contact_order', id) })),
    ],
    skipDuplicates: true,
  });

  const people = new Set(owned.flatMap(({ personId }) => personId ? [personId] : []));
  const legacy: LegacyContact[] = [];
  const purchaseIds: string[] = [];
  const sources: string[] = [];
  const orderReferences: string[] = [];
  const cleared = { personId: null, metadata: Prisma.DbNull, rawPayload: Prisma.DbNull };
  for (const orderId of orderIds) {
    const order = { workspaceId, userId, shopDomain, orderId };
    const record = owned.find(({ externalPaymentId }) => shopifyId(externalPaymentId, 'Order') === orderId);
    const source = shopifyOrderKey(order);
    sources.push(source);
    orderReferences.push(source, ...shopifyIdVariants(orderId, 'Order'));
    const purchases = await findShopifyPurchases(tx, order, record?.shopifyPurchaseId);
    if (record && !record.shopifyPurchaseId && purchases.length === 1) {
      await tx.paymentRecord.update({ where: { id: record.id }, data: { shopifyPurchaseId: purchases[0]!.id } });
    }
    for (const purchase of purchases) {
      purchaseIds.push(purchase.id);
      if (purchase.personId) people.add(purchase.personId);
      const contacts = [
        { type: 'shopify_order_id', value: orderId },
        ...[...new Set([...customerIds, ...(record?.externalCustomerId ? [record.externalCustomerId] : [])])]
          .map((value) => ({ type: 'shopify_customer_id', value })),
        { type: 'email', value: purchase.email ?? record?.customerEmail ?? email },
        { type: 'phone', value: historicalShopifyPhone(record?.metadata, purchase.rawPayload) ?? payload.customer?.phone },
      ];
      for (const { type, value } of contacts) {
        if (typeof value === 'string' && value) legacy.push({ ...purchase, type, value });
      }

      // A provider purchase's own checkout touch is identified by its source, never by whichever
      // independently collected touch won attribution. Historical rows used the purchase's scoped key.
      const touchSources = [purchase.externalId, source, ...shopifyLegacyOrderKeys({ ...order, userId: purchase.tenantId ?? userId })];
      const touches = await tx.adPulseAttributionTouch.findMany({
        where: {
          workspaceId, sourceType: 'checkout_context', externalSourceId: { in: touchSources },
          OR: [{ metadata: { path: ['provider'], equals: SHOPIFY_PROVIDER } }, { metadata: { path: ['shopifyOrderId'], equals: orderId } }],
        },
        select: { id: true },
      });
      const touchIds = touches.map(({ id }) => id);
      await tx.adPulseEvent.deleteMany({
        where: { workspaceId, type: 'attribution_touch', attributionTouchId: { in: touchIds }, externalSourceId: { in: touchSources } },
      });
      await tx.adPulseAttributionTouch.deleteMany({ where: { workspaceId, id: { in: touchIds } } });

      const anonymous = purchase.email || purchase.personId || purchase.userId || purchase.metadata || purchase.rawPayload
        ? await tx.adPulseIdentityProfile.create({ data: { workspaceId } })
        : { id: purchase.profileId };
      await tx.adPulsePurchase.update({
        where: { id: purchase.id },
        data: { ...cleared, email: null, userId: null, profileId: anonymous.id, attributedTouchId: null,
          attributionMethod: null, attributionConfidence: null, attributedAt: null },
      });
      // The Event is an attribution input, not a financial record. Removing it also makes a
      // pre-redaction attribution result unable to reattach the former profile through its foreign key.
      await tx.adPulseEvent.deleteMany({ where: { workspaceId, purchaseId: purchase.id } });
    }
  }

  const identities = await tx.personIdentity.findMany({
    where: {
      workspaceId, provider: { equals: SHOPIFY_PROVIDER, mode: 'insensitive' },
      AND: [
        { OR: [{ providerAccountId: shopDomain }, ...(current.externalAccountId === shopDomain ? [{ providerAccountId: null }] : [])] },
        { OR: [
          { providerUserId: { in: subjects.flatMap((id) => shopifyIdVariants(id, 'Customer')) } },
          { externalId: { in: orderReferences } },
        ] },
      ],
    },
    select: { id: true, personId: true },
  });
  for (const identity of identities) people.add(identity.personId);
  await tx.personIdentity.deleteMany({ where: { workspaceId, id: { in: identities.map(({ id }) => id) } } });
  await tx.personEvent.deleteMany({
    where: {
      workspaceId, provider: { equals: SHOPIFY_PROVIDER, mode: 'insensitive' },
      OR: [{ adPulsePurchaseId: { in: purchaseIds } }, { externalEventId: { in: orderReferences } }],
    },
  });
  await tx.adPulsePurchaseJourneyStep.deleteMany({ where: { workspaceId, purchaseId: { in: purchaseIds } } });
  await tx.adPulsePurchaseAttributionCredit.deleteMany({ where: { workspaceId, purchaseId: { in: purchaseIds } } });
  await tx.paymentRefund.updateMany({
    where: { ...providerScope, OR: [
      { paymentRecordId: { in: recordIds } },
      ...(current.externalAccountId === shopDomain ? [{ externalPaymentId: { in: orderReferences } }] : []),
    ] },
    data: { ...cleared, reason: null },
  });
  await tx.paymentRecord.updateMany({
    where: { ...providerScope, id: { in: recordIds } },
    data: { ...cleared, customerEmail: null, customerName: null, externalCustomerId: null, productName: null, priceName: null },
  });
  await tx.paymentRecord.updateMany({
    where: { ...providerScope, id: { in: recordIds }, shopifyRedactedAt: null },
    data: { shopifyRedactedAt: new Date() },
  });
  const requests = await tx.paymentWebhookEvent.findMany({
    where: { workspaceId, paymentIntegrationId: current.id, eventType: 'customers/data_request' },
  });
  for (const request of requests) {
    const data = readMetadataRecord(request.payload);
    const requestedCustomer = shopifyId(data?.customerId, 'Customer');
    if ((requestedCustomer && subjects.includes(requestedCustomer)) || ids(data?.orderIds).some((id) => orderIds.includes(id))) {
      if (!data?.dataRequestId && requestedCustomer && request.externalEventId === `data_request:${requestedCustomer}`) {
        await tx.paymentWebhookEvent.delete({ where: { id: request.id } });
      } else {
        await tx.paymentWebhookEvent.update({ where: { id: request.id }, data: { payload: Prisma.JsonNull, status: 'REDACTED' } });
      }
    }
  }
  await tx.$executeRaw`
    UPDATE "AudiencePossibleDuplicate" SET "rawPayload" = NULL
    WHERE "workspaceId" = ${workspaceId} AND "personIds"::jsonb ?| ${[...people]}
      AND ("rawPayload"->>'provider' = 'shopify'
        AND ("rawPayload"->>'externalId' = ANY(${orderReferences}) OR "rawPayload"->>'orderId' = ANY(${orderReferences})
             OR "rawPayload"->>'providerUserId' = ANY(${subjects}))
        OR ("rawPayload"->>'id' = ANY(${orderReferences}) AND "rawPayload"->'customer'->>'id' = ANY(${subjects})))
  `;
  const oldProfiles = await removeShopifyIdentitySources(tx, { workspaceId, sources, legacy });
  await tx.adPulseIdentityProfile.deleteMany({
    where: { workspaceId, id: { in: oldProfiles }, userId: null, externalIdentities: { none: {} },
      attributionTouches: { none: {} }, events: { none: {} }, purchases: { none: {} }, attributedConversions: { none: {} },
      purchaseJourneySteps: { none: {} } },
  });
  await settlePeopleTx(tx, workspaceId, [...people]);
}

async function redactCustomerInWorkspace(workspaceId: string, shopDomain: string, payload: CompliancePayload) {
  await prisma.$transaction(async (tx) => {
    // When the old integration is gone, serialize with any same-store authorization starting again.
    if (!await lockOpenWorkspace(tx, workspaceId, true)) return;
    const [current] = await tx.$queryRaw<ShopIntegration[]>`
      SELECT "id", "workspaceId", "userId", "externalAccountId" FROM "PaymentIntegration"
      WHERE "workspaceId" = ${workspaceId} AND "provider" = 'SHOPIFY' FOR UPDATE`;
    const ownsData = current && (current.externalAccountId === shopDomain
      || await tx.paymentRecord.findFirst({
        where: { workspaceId, paymentIntegrationId: current.id, metadata: { path: ['shopDomain'], equals: shopDomain } },
        select: { id: true },
      })
      || await tx.adPulsePurchase.findFirst({
        where: { workspaceId, provider: { equals: SHOPIFY_PROVIDER, mode: 'insensitive' },
          metadata: { path: ['shopDomain'], equals: shopDomain } },
        select: { id: true },
      }));
    if (current && ownsData) {
      await redactShopifyCustomerTx(tx, current, shopDomain, payload);
      return;
    }
    const archived = await tx.shopifyRedaction.findFirst({ where: { workspaceId, shopDomain, ...archivedShopifyStore } });
    if (!archived) return;
    const customer = shopifyId(payload.customer?.id, 'Customer');
    const orders = ids(payload.orders_to_redact);
    const contactOnly = !customer && !orders.length;
    await tx.shopifyRedaction.createMany({
      data: shopifyCustomerMarkers(workspaceId, shopDomain, orders, customer ? [customer] : [],
        contactOnly ? normalizeEmail(payload.customer?.email) : null, contactOnly ? normalizePhone(payload.customer?.phone) : null),
      skipDuplicates: true,
    });
  }, { timeout: 60_000 });
}

export async function handleShopifyCompliance(input: ComplianceInput) {
  const secret = readShopifyClientSecret();
  // Shopify expects 401 for a wrong signature and checks it before it lists an app.
  if (!secret || !input.signature || typeof input.rawBody !== 'string') throw new UnauthorizedError('Invalid Shopify webhook signature');
  try {
    verifyShopifyWebhookHmac(input.rawBody, input.signature, secret);
  } catch {
    throw new UnauthorizedError('Invalid Shopify webhook signature');
  }

  let payload: CompliancePayload;
  try {
    const parsed = parseShopifyJson(input.rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected object');
    payload = parsed as CompliancePayload;
  } catch {
    throw new BadRequestError('Shopify webhook payload must be valid JSON');
  }
  const shop = normalizeShopifyShopDomain(String(payload?.shop_domain || ''));
  const integrations = await prisma.paymentIntegration.findMany({
    where: { provider: 'SHOPIFY', OR: [
      { externalAccountId: shop },
      { paymentRecords: { some: { metadata: { path: ['shopDomain'], equals: shop } } } },
      { workspace: { adPulsePurchases: { some: {
        provider: { equals: SHOPIFY_PROVIDER, mode: 'insensitive' }, metadata: { path: ['shopDomain'], equals: shop },
      } } } },
    ] },
    select: { id: true, workspaceId: true, userId: true, externalAccountId: true },
  });

  if (input.topic === 'shop/redact') {
    for (const { id, workspaceId } of integrations) {
      await prisma.$transaction(async (tx) => {
        if (!await lockOpenWorkspace(tx, workspaceId)) return;
        const [store] = await tx.$queryRaw<Array<{ id: string; externalAccountId: string | null }>>`
          SELECT "id", "externalAccountId" FROM "PaymentIntegration" WHERE "id" = ${id} FOR UPDATE`;
        if (!store) return;
        if (store.externalAccountId !== shop) {
          // A legacy mixed-store binding requires a shop-scoped repair, never a workspace-wide provider purge.
          const [payments, purchases] = await Promise.all([
            tx.paymentRecord.count({ where: { workspaceId, paymentIntegrationId: id, metadata: { path: ['shopDomain'], equals: shop } } }),
            tx.adPulsePurchase.count({ where: { workspaceId, provider: { equals: SHOPIFY_PROVIDER, mode: 'insensitive' },
              metadata: { path: ['shopDomain'], equals: shop } } }),
          ]);
          const evidence = payments || purchases;
          if (evidence) {
            await tx.paymentWebhookEvent.upsert({
              where: { paymentIntegrationId_externalEventId: { paymentIntegrationId: id, externalEventId: `shop/redact:${shop}` } },
              update: {},
              create: { workspaceId, paymentIntegrationId: id, externalEventId: `shop/redact:${shop}`,
                provider: 'SHOPIFY', eventType: 'shop/redact', status: 'ACTION_REQUIRED', payload: { shopDomain: shop } },
            });
            logger.warn('shopify_legacy_store_deletion_requires_review', { workspaceId, paymentIntegrationId: id });
          }
          return;
        }
        await requestDeletion(tx, {
          kind: 'PROVIDER', subjectId: workspaceId, provider: SHOPIFY_PROVIDER, reason: 'provider_request',
          dueAt: daysAfter(new Date(), SHOPIFY_DEADLINE_DAYS),
        });
      });
    }
  } else if (input.topic === 'customers/redact') {
    const archived = await prisma.shopifyRedaction.findMany({
      where: { shopDomain: shop, ...archivedShopifyStore }, select: { workspaceId: true },
    });
    const workspaces = new Set([...integrations, ...archived].map(({ workspaceId }) => workspaceId));
    for (const workspaceId of workspaces) await redactCustomerInWorkspace(workspaceId, shop, payload);
  } else if (input.topic === 'customers/data_request') {
    // The answer goes to the store owner, and a person has to send it. Only IDs are kept: they are enough to find the rows.
    const request = {
      customerId: shopifyId(payload.customer?.id, 'Customer'), orderIds: ids(payload.orders_requested),
      dataRequestId: payload.data_request?.id === undefined ? null : String(payload.data_request.id),
    };
    for (const integration of integrations) {
      const externalEventId = `data_request:${request.dataRequestId || input.webhookId || 'unknown'}`;
      await prisma.$transaction(async (tx) => {
        if (!await lockOpenWorkspace(tx, integration.workspaceId)) return;
        const [store] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "PaymentIntegration" WHERE "id" = ${integration.id} FOR UPDATE`;
        if (!store) return;
        const keys = shopifyCustomerMarkers(integration.workspaceId, shop, request.orderIds,
          request.customerId ? [request.customerId] : [], normalizeEmail(payload.customer?.email), normalizePhone(payload.customer?.phone));
        const erased = keys.length && await tx.shopifyRedaction.findFirst({ where: { workspaceId: integration.workspaceId, shopDomain: shop, OR: keys } });
        await tx.paymentWebhookEvent.upsert({
          where: { paymentIntegrationId_externalEventId: { paymentIntegrationId: integration.id, externalEventId } },
          update: {},
          create: {
            paymentIntegrationId: integration.id, workspaceId: integration.workspaceId, provider: 'SHOPIFY', externalEventId,
            eventType: 'customers/data_request', status: erased ? 'REDACTED' : 'ACTION_REQUIRED', payload: erased ? Prisma.JsonNull : request,
          },
        });
      });
    }
    logger.warn('shopify_customer_data_request_received', { provider: 'shopify', count: integrations.length });
  } else {
    throw new BadRequestError('Unknown Shopify compliance topic');
  }
  return { received: true };
}
