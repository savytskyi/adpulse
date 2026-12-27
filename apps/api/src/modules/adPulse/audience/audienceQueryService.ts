import { MoneyDecimal, readMoney } from '../money/paymentMoney';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { containsIgnoringCase } from '../../../lib/ignoringCase';
import { BadRequestError, ConflictError, NotFoundError } from '../../../middleware/errorHandler';
import { identityResolutionService, normalizeEmail, normalizePhone, normalizeProvider } from '../events/identityResolutionService';
import { FxRateService, buildFxRateLookupKey } from '../money/fxRateService';
import { moneyToNumber } from '../money/paymentMoney';
import { readLifetimeValues, readTotalLifetimeValue, sourcePeopleSql } from './lifetimeValue';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';

type PeopleListFilters = {
  search?: string;
  provider?: string;
  source?: string;
  hasPurchase?: boolean;
  joinedAfter?: Date;
  joinedBefore?: Date;
  firstSeenAfter?: Date;
  firstSeenBefore?: Date;
  minLtv?: string;
  maxLtv?: string;
  cursor?: string;
  limit?: number;
};

function normalizeOptionalText(value: string | null | undefined, maxLength = 500) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function parseLimit(value: number | undefined) {
  if (!value || !Number.isFinite(value)) {
    return 50;
  }

  return Math.max(1, Math.min(100, Math.floor(value)));
}

function providerLabel(value: string) {
  return value.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function personStatus(person: { purchaseCount: number; email: string | null; phone: string | null; identities: Array<{ provider: string }> }) {
  if (person.purchaseCount > 0) {
    return 'customer';
  }

  if (person.email || person.phone) {
    return 'identified';
  }

  return person.identities.length > 0 ? 'anonymous_social_only' : 'anonymous';
}

function unique<T>(values: T[]) {
  return Array.from(new Set(values));
}

const attributionModelOrder = ['community_aware', 'first_touch', 'last_touch', 'linear'];

function attributionModelSortValue(model: string) {
  const index = attributionModelOrder.indexOf(model);
  return index === -1 ? attributionModelOrder.length : index;
}

function summarizeAttributionModelCredits(purchases: Array<{
  currency: string;
  attributionCredits?: Array<{ model: string; touchId: string; revenueCredit: unknown }>;
}>) {
  const totals = new Map<string, { model: string; currency: string; revenueCredit: InstanceType<typeof MoneyDecimal>; touchIds: Set<string> }>();

  purchases.forEach((purchase) => {
    (purchase.attributionCredits || []).forEach((credit) => {
      const key = `${credit.model}:${purchase.currency}`;
      const current = totals.get(key) || {
        model: credit.model,
        currency: purchase.currency,
        revenueCredit: new MoneyDecimal(0),
        touchIds: new Set<string>(),
      };

      current.revenueCredit = current.revenueCredit.plus(readMoney(credit.revenueCredit) ?? 0);
      current.touchIds.add(credit.touchId);
      totals.set(key, current);
    });
  });

  return Array.from(totals.values())
    .sort((left, right) => attributionModelSortValue(left.model) - attributionModelSortValue(right.model)
      || left.currency.localeCompare(right.currency))
    .map((item) => ({
      model: item.model,
      currency: item.currency,
      revenueCredit: item.revenueCredit.toNumber(),
      touchCount: item.touchIds.size,
    }));
}

type PersonPosition = { id: string; lastSeenAt: Date };
type PersonValue = { amount: number | null; exact: string | null; currency: string; byCurrency: Array<{ currency: string; amount: number }> };

function readPeopleCursor(cursor: string | undefined): PersonPosition | undefined {
  if (!cursor) return undefined;
  try {
    if (cursor.length > 512 || !/^[\w-]+$/.test(cursor)) throw new Error();
    const [timestamp, id]: unknown[] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof timestamp !== 'string' || typeof id !== 'string' || !id || id.length > 200) throw new Error();
    const lastSeenAt = new Date(timestamp);
    if (lastSeenAt.toISOString() !== timestamp) throw new Error();
    return { lastSeenAt, id };
  } catch {
    throw new BadRequestError('Invalid people cursor');
  }
}

function peopleCursor(person: PersonPosition) {
  return Buffer.from(JSON.stringify([person.lastSeenAt, person.id])).toString('base64url');
}

export class AudienceQueryService {
  constructor(private readonly fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService()) {}

  private async getLtvCurrency(userId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { preferredCurrency: true } });
    return user?.preferredCurrency || 'EUR';
  }

  private async createValueReader(
    scope: AdPulseTenantScope,
    people: Array<{ id: string; purchaseCount: number }>,
    currency: string,
    fxRateService = this.fxRateService,
  ) {
    const { values } = await readLifetimeValues(scope, currency, 'person', fxRateService, people.map(({ id }) => id));
    return (person: { id: string; purchaseCount: number }): PersonValue => {
      const value = values.get(person.id);
      // A customer whose ledger history is incomplete cannot be given a comparable value.
      const exact = value ? (value.isPartial ? null : value.amountExact ?? null) : person.purchaseCount ? null : '0';
      return { amount: exact === null ? null : Number(exact), exact, currency, byCurrency: value?.byCurrency ?? [] };
    };
  }

  async getOverview(scope: AdPulseTenantScope) {
    const { userId: projectId, workspaceId } = scope;
    const ltvCurrency = await this.getLtvCurrency(projectId);
    const periodStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [totalPeople, newPeople, identifiedPeople, customers, total, timing, sourceCustomers, reports] = await Promise.all([
      prisma.person.count({ where: { projectId, workspaceId, deletedAt: null } }),
      prisma.person.count({ where: { projectId, workspaceId, deletedAt: null, firstSeenAt: { gte: periodStart } } }),
      prisma.person.count({
        where: {
          projectId,
          workspaceId,
          deletedAt: null,
          OR: [{ normalizedEmail: { not: null } }, { normalizedPhone: { not: null } }],
        },
      }),
      prisma.person.count({ where: { projectId, workspaceId, deletedAt: null, purchaseCount: { gt: 0 } } }),
      readTotalLifetimeValue(scope, ltvCurrency, this.fxRateService),
      prisma.$queryRaw<Array<{ days: number | null }>>`
        SELECT avg(greatest(0, extract(epoch FROM purchase."firstAt" - person."firstSeenAt")) / 86400)::float8 AS "days"
        FROM "Person" person
        JOIN (
          SELECT "personId", min("occurredAt") AS "firstAt" FROM "AdPulsePurchase" WHERE "workspaceId" = ${workspaceId} GROUP BY 1
        ) purchase ON purchase."personId" = person."id"
        WHERE person."workspaceId" = ${workspaceId} AND person."projectId" = ${projectId} AND person."deletedAt" IS NULL`,
      prisma.$queryRaw<Array<{ sourceId: string; customers: number }>>`
        SELECT source."sourceId", count(*)::int AS "customers"
        FROM (${sourcePeopleSql(scope)}) source
        JOIN "Person" person ON person."id" = source."personId" AND person."deletedAt" IS NULL AND person."purchaseCount" > 0
        GROUP BY 1`,
      this.getAnalytics(scope, ltvCurrency),
    ]);
    const days = timing[0]?.days ?? null;
    const best = reports.ltvBySource.find((source) => source.ltv !== null && source.ltv > 0);

    return {
      cards: {
        totalPeople,
        newPeopleThisPeriod: newPeople,
        identifiedPeople,
        anonymousSocialOnlyPeople: Math.max(0, totalPeople - identifiedPeople),
        customers,
        totalLtv: total.value.amount,
        ltvCurrency,
        averageTimeToPurchaseDays: days === null ? null : Math.round(days * 10) / 10,
        bestSourceByLtv: best ? {
          sourceId: best.sourceId,
          name: best.sourceName,
          provider: best.provider,
          ltv: best.ltv,
          customers: sourceCustomers.find((source) => source.sourceId === best.sourceId)?.customers ?? 0,
        } : null,
      },
      reports,
      warnings: total.warnings,
    };
  }

  async listPeople(scope: AdPulseTenantScope, filters: PeopleListFilters) {
    const { userId: projectId, workspaceId } = scope;
    const where: Prisma.PersonWhereInput = {
      projectId,
      workspaceId,
      deletedAt: null,
    };
    const and: Prisma.PersonWhereInput[] = [];
    const search = normalizeOptionalText(filters.search, 120);

    if (search) {
      and.push({
        OR: [
          { displayName: containsIgnoringCase(search) },
          { firstName: containsIgnoringCase(search) },
          { lastName: containsIgnoringCase(search) },
          { email: containsIgnoringCase(search) },
          { phone: containsIgnoringCase(search) },
          { normalizedEmail: normalizeEmail(search) || undefined },
          { normalizedPhone: normalizePhone(search) || undefined },
          {
            identities: {
              some: {
                workspaceId,
                OR: [
                  { username: containsIgnoringCase(search) },
                  { displayName: containsIgnoringCase(search) },
                  { email: containsIgnoringCase(search) },
                  { phone: containsIgnoringCase(search) },
                ],
              },
            },
          },
        ].filter(Boolean) as Prisma.PersonWhereInput[],
      });
    }

    if (filters.provider) {
      and.push({ identities: { some: { workspaceId, provider: normalizeProvider(filters.provider) } } });
    }

    if (filters.source) {
      and.push({ memberships: { some: { workspaceId, audienceSourceId: filters.source } } });
    }

    if (filters.hasPurchase !== undefined) {
      and.push({ purchaseCount: filters.hasPurchase ? { gt: 0 } : 0 });
    }

    const joinedAfter = filters.joinedAfter;
    const joinedBefore = filters.joinedBefore;
    if (joinedAfter || joinedBefore) {
      and.push({ memberships: { some: { workspaceId, joinedAt: { ...(joinedAfter ? { gte: joinedAfter } : {}), ...(joinedBefore ? { lte: joinedBefore } : {}) } } } });
    }

    const firstSeenAfter = filters.firstSeenAfter;
    const firstSeenBefore = filters.firstSeenBefore;
    if (firstSeenAfter || firstSeenBefore) {
      where.firstSeenAt = { ...(firstSeenAfter ? { gte: firstSeenAfter } : {}), ...(firstSeenBefore ? { lte: firstSeenBefore } : {}) };
    }

    const min = readMoney(filters.minLtv);
    const max = readMoney(filters.maxLtv);
    if ((filters.minLtv !== undefined && !min) || (filters.maxLtv !== undefined && !max) || (min && max && min.gt(max))) {
      throw new BadRequestError('Invalid lifetime value range');
    }

    const include = {
      identities: {
        select: { provider: true, username: true, displayName: true, email: true, phone: true },
        orderBy: { lastSeenAt: 'desc' },
      },
      memberships: { include: { audienceSource: true }, orderBy: { updatedAt: 'desc' } },
    } satisfies Prisma.PersonInclude;
    const currency = await this.getLtvCurrency(projectId);
    const limit = parseLimit(filters.limit);
    let cursor = readPeopleCursor(filters.cursor);
    const matches: Array<{ person: PersonPosition; value: PersonValue }> = [];
    // Apply the other filters in PostgreSQL first. Scan only bounded batches in directory order
    // and stop as soon as the page and its lookahead are filled. Hydrate only the returned people.
    const batchSize = min || max ? 200 : limit + 1;
    // Reuse a day and pair's resolution, including a missing rate, for the duration of this request.
    const resolvedRates = new Map<string, number | undefined>();
    const fxRateService: Pick<FxRateService, 'getRates'> = {
      getRates: async (lookups, options) => {
        const requested = new Map(lookups.map((lookup) => [buildFxRateLookupKey(lookup), lookup]));
        const unresolved = Array.from(requested).filter(([key]) => !resolvedRates.has(key));
        if (unresolved.length > 0) {
          const rates = await this.fxRateService.getRates(unresolved.map(([, lookup]) => lookup), options);
          for (const [key] of unresolved) resolvedRates.set(key, rates.get(key));
        }
        const rates = new Map<string, number>();
        for (const key of requested.keys()) {
          const rate = resolvedRates.get(key);
          if (rate !== undefined) rates.set(key, rate);
        }
        return rates;
      },
    };
    while (matches.length <= limit) {
      const batch = await prisma.person.findMany({
        where: {
          ...where,
          AND: cursor ? [...and, { OR: [
            { lastSeenAt: { lt: cursor.lastSeenAt } },
            { lastSeenAt: cursor.lastSeenAt, id: { lt: cursor.id } },
          ] }] : and,
        },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
        take: batchSize,
        select: { id: true, lastSeenAt: true, purchaseCount: true },
      });
      if (!batch.length) break;
      const valueOf = await this.createValueReader(scope, batch, currency, fxRateService);
      for (const person of batch) {
        const value = valueOf(person);
        const exact = readMoney(value.exact);
        if ((min && (!exact || exact.lt(min))) || (max && (!exact || exact.gt(max)))) continue;
        matches.push({ person, value });
        if (matches.length > limit) break;
      }
      if (batch.length < batchSize) break;
      cursor = batch.at(-1);
    }

    const page = matches.slice(0, limit);
    const people = page.length ? await prisma.person.findMany({
      where: { ...where, AND: and, id: { in: page.map(({ person }) => person.id) } },
      include,
    }) : [];
    const peopleById = new Map(people.map((person) => [person.id, person]));

    return {
      ltvCurrency: currency,
      nextCursor: matches.length > limit ? peopleCursor(page[page.length - 1]!.person) : null,
      people: page.flatMap(({ person: { id }, value }) => {
        const person = peopleById.get(id);
        if (!person) return [];
        const username = person.identities.find((identity) => identity.username)?.username || null;

        return [{
          id: person.id,
          name: person.displayName || person.email || person.phone || person.identities[0]?.displayName || username || 'Anonymous person',
          email: person.email,
          phone: person.phone,
          username,
          providers: unique(person.identities.map((identity) => identity.provider)),
          identities: person.identities,
          firstSeenAt: person.firstSeenAt.toISOString(),
          lastSeenAt: person.lastSeenAt.toISOString(),
          communitiesJoined: person.memberships.filter((membership) => membership.status === 'active').length,
          memberships: person.memberships.map((membership) => ({
            id: membership.id,
            sourceId: membership.audienceSourceId,
            sourceName: membership.audienceSource.name,
            provider: membership.provider,
            status: membership.status,
            joinedAt: membership.joinedAt?.toISOString() || null,
          })),
          purchases: person.purchaseCount,
          ltv: value.amount,
          ltvExact: value.exact,
          ltvCurrency: value.currency,
          ltvByCurrency: value.byCurrency,
          status: personStatus(person),
        }];
      }),
    };
  }

  async getPerson(scope: AdPulseTenantScope, personId: string) {
    const { userId: projectId, workspaceId } = scope;
    const person = await prisma.person.findFirst({
      where: { id: personId, projectId, workspaceId, deletedAt: null },
      include: {
        identities: { orderBy: { lastSeenAt: 'desc' } },
        memberships: { include: { audienceSource: true }, orderBy: { updatedAt: 'desc' } },
        events: {
          orderBy: { occurredAt: 'desc' },
          take: 200,
          select: {
            id: true,
            eventType: true,
            provider: true,
            audienceSource: { select: { name: true } },
            occurredAt: true,
            externalEventId: true,
            utmSource: true,
            utmMedium: true,
            utmCampaign: true,
            amount: true,
            currency: true,
          },
        },
        adPulsePurchases: {
          orderBy: { occurredAt: 'desc' },
          take: 100,
          include: {
            attributionCredits: {
              include: { touch: true },
            },
          },
        },
        paymentRecords: { orderBy: { occurredAt: 'desc' }, take: 100 },
      },
    });

    if (!person) {
      throw new NotFoundError('Person not found');
    }

    const valueOf = await this.createValueReader(scope, [person], await this.getLtvCurrency(projectId));
    const value = valueOf(person);
    // The list above holds the latest 100 purchases only.
    const firstPurchase = await prisma.adPulsePurchase.findFirst({
      where: { workspaceId, personId: person.id },
      orderBy: { occurredAt: 'asc' },
      select: { occurredAt: true },
    });
    const firstUtmEvent = person.events
      .slice()
      .reverse()
      .find((event) => event.utmSource || event.utmCampaign) || null;
    const timeToPurchaseDays = firstPurchase
      ? Math.round(Math.max(0, firstPurchase.occurredAt.getTime() - person.firstSeenAt.getTime()) / (24 * 60 * 60 * 1000) * 10) / 10
      : null;

    return {
      profile: {
        id: person.id,
        displayName: person.displayName,
        firstName: person.firstName,
        lastName: person.lastName,
        email: person.email,
        phone: person.phone,
        avatarUrl: person.avatarUrl,
        firstSeenAt: person.firstSeenAt.toISOString(),
        lastSeenAt: person.lastSeenAt.toISOString(),
        ltvAmount: value.amount,
        ltvExact: value.exact,
        ltvCurrency: value.currency,
        ltvByCurrency: value.byCurrency,
        purchaseCount: person.purchaseCount,
        lastPurchaseAt: person.lastPurchaseAt?.toISOString() || null,
        metadata: person.metadata,
      },
      identities: person.identities.map((identity) => ({
        ...identity,
        firstSeenAt: identity.firstSeenAt.toISOString(),
        lastSeenAt: identity.lastSeenAt.toISOString(),
        createdAt: identity.createdAt.toISOString(),
        updatedAt: identity.updatedAt.toISOString(),
      })),
      memberships: person.memberships.map((membership) => ({
        id: membership.id,
        provider: membership.provider,
        providerUserId: membership.providerUserId,
        status: membership.status,
        joinedAt: membership.joinedAt?.toISOString() || null,
        leftAt: membership.leftAt?.toISOString() || null,
        source: {
          id: membership.audienceSource.id,
          provider: membership.audienceSource.provider,
          sourceType: membership.audienceSource.sourceType,
          name: membership.audienceSource.name,
        },
      })),
      timeline: person.events.map((event) => ({
        id: event.id,
        eventType: event.eventType,
        provider: event.provider,
        sourceName: event.audienceSource?.name || null,
        occurredAt: event.occurredAt.toISOString(),
        externalEventId: event.externalEventId,
        utmSource: event.utmSource,
        utmMedium: event.utmMedium,
        utmCampaign: event.utmCampaign,
        amount: event.amount,
        currency: event.currency,
        properties: null,
      })),
      purchases: person.adPulsePurchases.map((purchase) => ({
        id: purchase.id,
        provider: purchase.provider,
        purchaseKind: purchase.purchaseKind,
        externalId: purchase.externalId,
        amount: moneyToNumber(purchase.amount),
        currency: purchase.currency,
        occurredAt: purchase.occurredAt.toISOString(),
        productId: purchase.productId,
        planId: purchase.planId,
        attributionMethod: purchase.attributionMethod,
        attributionConfidence: purchase.attributionConfidence,
        attributionModels: (purchase.attributionCredits || [])
          .slice()
          .sort((left, right) => attributionModelSortValue(left.model) - attributionModelSortValue(right.model)
            || left.touchId.localeCompare(right.touchId))
          .map((credit) => ({
            model: credit.model,
            touchId: credit.touchId,
            credit: credit.credit,
            revenueCredit: moneyToNumber(credit.revenueCredit),
            confidence: credit.confidence,
            source: credit.touch.source,
            medium: credit.touch.medium,
            campaign: credit.touch.campaign,
          })),
      })),
      revenue: person.paymentRecords.map((payment) => ({
        id: payment.id,
        provider: payment.provider,
        amount: moneyToNumber(payment.amount),
        currency: payment.currency,
        occurredAt: payment.occurredAt.toISOString(),
        sourceLabel: payment.sourceLabel,
        productName: payment.productName,
      })),
      attributionSummary: {
        firstTouch: firstUtmEvent ? {
          occurredAt: firstUtmEvent.occurredAt.toISOString(),
          utmSource: firstUtmEvent.utmSource,
          utmMedium: firstUtmEvent.utmMedium,
          utmCampaign: firstUtmEvent.utmCampaign,
          sourceName: firstUtmEvent.audienceSource?.name || null,
        } : null,
        firstPurchaseAt: firstPurchase?.occurredAt.toISOString() || null,
        timeToPurchaseDays,
        modelCredits: summarizeAttributionModelCredits(person.adPulsePurchases),
      },
      rawEvents: person.events.map((event) => ({
        id: event.id,
        eventType: event.eventType,
        rawPayload: null,
        properties: null,
      })),
    };
  }

  async listSources(scope: AdPulseTenantScope) {
    const { userId: projectId, workspaceId } = scope;
    const sources = await prisma.audienceSource.findMany({
      where: { projectId, workspaceId },
      include: {
        _count: { select: { memberships: true, events: true } },
      },
      orderBy: [{ provider: 'asc' }, { name: 'asc' }],
    });

    return {
      sources: sources.map((source) => ({
        id: source.id,
        provider: source.provider,
        providerLabel: providerLabel(source.provider),
        sourceType: source.sourceType,
        name: source.name,
        externalSourceId: source.externalSourceId,
        status: source.status,
        metadata: source.metadata,
        membershipCount: source._count.memberships,
        eventCount: source._count.events,
        createdAt: source.createdAt.toISOString(),
        updatedAt: source.updatedAt.toISOString(),
      })),
    };
  }

  async listEvents(scope: AdPulseTenantScope, limit = 100) {
    const { userId: projectId, workspaceId } = scope;
    const events = await prisma.personEvent.findMany({
      where: { projectId, workspaceId },
      orderBy: { occurredAt: 'desc' },
      take: parseLimit(limit),
      include: {
        person: { select: { displayName: true, email: true, phone: true } },
        audienceSource: { select: { name: true } },
      },
    });

    return {
      events: events.map((event) => ({
        id: event.id,
        personId: event.personId,
        personName: event.person?.displayName || event.person?.email || event.person?.phone || null,
        eventType: event.eventType,
        provider: event.provider,
        sourceName: event.audienceSource?.name || null,
        occurredAt: event.occurredAt.toISOString(),
        amount: event.amount,
        currency: event.currency,
        utmSource: event.utmSource,
        utmCampaign: event.utmCampaign,
      })),
    };
  }

  async mergePeople(scope: AdPulseTenantScope, targetPersonId: string, duplicatePersonId: string, actorUserId?: string | null) {
    const { userId: projectId, workspaceId } = scope;
    if (targetPersonId === duplicatePersonId) {
      throw new ConflictError('Choose two different people to merge');
    }

    return prisma.$transaction(async (tx) => {
      const [target, duplicate] = await Promise.all([
        tx.person.findFirst({ where: { id: targetPersonId, projectId, workspaceId, deletedAt: null } }),
        tx.person.findFirst({ where: { id: duplicatePersonId, projectId, workspaceId, deletedAt: null } }),
      ]);

      if (!target || !duplicate) {
        throw new NotFoundError('Person not found');
      }

      const duplicateIdentities = await tx.personIdentity.findMany({ where: { personId: duplicatePersonId, projectId, workspaceId } });
      for (const identity of duplicateIdentities) {
        const identityConflictOr = [
          identity.providerUserId ? { providerUserId: identity.providerUserId } : undefined,
          identity.externalId ? { externalId: identity.externalId } : undefined,
          identity.normalizedEmail ? { normalizedEmail: identity.normalizedEmail } : undefined,
          identity.normalizedPhone ? { normalizedPhone: identity.normalizedPhone } : undefined,
        ].filter(Boolean) as Prisma.PersonIdentityWhereInput[];
        const conflict = identityConflictOr.length > 0
          ? await tx.personIdentity.findFirst({
              where: {
                projectId,
                workspaceId,
                personId: targetPersonId,
                provider: identity.provider,
                OR: identityConflictOr,
              },
            })
          : null;

        if (conflict) {
          await tx.personIdentity.delete({ where: { id: identity.id } });
        } else {
          await tx.personIdentity.update({ where: { id: identity.id }, data: { personId: targetPersonId } });
        }
      }

      const duplicateMemberships = await tx.audienceMembership.findMany({ where: { personId: duplicatePersonId, projectId, workspaceId } });
      for (const membership of duplicateMemberships) {
        const conflict = await tx.audienceMembership.findFirst({
          where: {
            projectId,
            workspaceId,
            personId: targetPersonId,
            audienceSourceId: membership.audienceSourceId,
          },
        });
        if (conflict) {
          await tx.audienceMembership.delete({ where: { id: membership.id } });
        } else {
          await tx.audienceMembership.update({ where: { id: membership.id }, data: { personId: targetPersonId } });
        }
      }

      await Promise.all([
        tx.personEvent.updateMany({ where: { personId: duplicatePersonId, projectId, workspaceId }, data: { personId: targetPersonId } }),
        tx.adPulseAttributionTouch.updateMany({ where: { personId: duplicatePersonId, workspaceId }, data: { personId: targetPersonId } }),
        tx.adPulseEvent.updateMany({ where: { personId: duplicatePersonId, workspaceId }, data: { personId: targetPersonId } }),
        tx.adPulsePurchase.updateMany({ where: { personId: duplicatePersonId, workspaceId }, data: { personId: targetPersonId } }),
        tx.paymentRecord.updateMany({ where: { personId: duplicatePersonId, userId: projectId, workspaceId }, data: { personId: targetPersonId } }),
        tx.paymentRefund.updateMany({ where: { personId: duplicatePersonId, userId: projectId, workspaceId }, data: { personId: targetPersonId } }),
      ]);

      await tx.person.delete({ where: { id: duplicatePersonId } });

      await tx.person.update({
        where: { id: targetPersonId },
        data: {
          displayName: target.displayName || duplicate.displayName,
          firstName: target.firstName || duplicate.firstName,
          lastName: target.lastName || duplicate.lastName,
          email: target.email || duplicate.email,
          normalizedEmail: target.normalizedEmail || duplicate.normalizedEmail,
          phone: target.phone || duplicate.phone,
          normalizedPhone: target.normalizedPhone || duplicate.normalizedPhone,
          avatarUrl: target.avatarUrl || duplicate.avatarUrl,
          firstSeenAt: target.firstSeenAt < duplicate.firstSeenAt ? target.firstSeenAt : duplicate.firstSeenAt,
          lastSeenAt: target.lastSeenAt > duplicate.lastSeenAt ? target.lastSeenAt : duplicate.lastSeenAt,
        },
      });

      await tx.audienceAuditLog.create({
        data: {
          projectId,
          workspaceId,
          actorUserId: actorUserId || null,
          action: 'audience_people_merged',
          subjectPersonId: targetPersonId,
          metadata: { duplicatePersonId },
        },
      });

      await identityResolutionService.recalculatePersonRevenue(projectId, workspaceId, targetPersonId, tx);
      return tx.person.findUniqueOrThrow({ where: { id: targetPersonId } });
    });
  }

  async addIdentity(scope: AdPulseTenantScope, personId: string, input: {
    provider: string;
    providerAccountId?: string | null;
    providerUserId?: string | null;
    externalId?: string | null;
    username?: string | null;
    email?: string | null;
    phone?: string | null;
    displayName?: string | null;
  }, actorUserId?: string | null) {
    const { userId: projectId, workspaceId } = scope;
    const person = await prisma.person.findFirst({ where: { id: personId, projectId, workspaceId, deletedAt: null } });
    if (!person) {
      throw new NotFoundError('Person not found');
    }

    const provider = normalizeProvider(input.provider);
    const providerAccountId = normalizeOptionalText(input.providerAccountId, 255);
    const providerUserId = normalizeOptionalText(input.providerUserId, 255);
    const externalId = normalizeOptionalText(input.externalId, 500);
    const username = normalizeOptionalText(input.username, 255);
    const email = normalizeOptionalText(input.email, 320);
    const normalizedEmail = normalizeEmail(input.email);
    const phone = normalizeOptionalText(input.phone, 80);
    const normalizedPhone = normalizePhone(input.phone);
    const displayName = normalizeOptionalText(input.displayName, 255);
    const existingIdentityOr = [
      providerUserId ? { providerUserId } : undefined,
      externalId ? { externalId } : undefined,
      normalizedEmail ? { normalizedEmail } : undefined,
      normalizedPhone ? { normalizedPhone } : undefined,
    ].filter(Boolean) as Prisma.PersonIdentityWhereInput[];
    const existing = existingIdentityOr.length > 0
      ? await prisma.personIdentity.findFirst({
          where: {
            projectId,
            workspaceId,
            provider,
            OR: existingIdentityOr,
          },
        })
      : null;
    if (existing && existing.personId !== personId) {
      throw new ConflictError('This identity is already linked to another person');
    }

    const now = new Date();
    const identity = existing
      ? await prisma.personIdentity.update({
          where: { id: existing.id },
          data: {
            providerAccountId: providerAccountId || existing.providerAccountId,
            providerUserId: providerUserId || existing.providerUserId,
            externalId: externalId || existing.externalId,
            username: username || existing.username,
            email: email || existing.email,
            normalizedEmail: normalizedEmail || existing.normalizedEmail,
            phone: phone || existing.phone,
            normalizedPhone: normalizedPhone || existing.normalizedPhone,
            displayName: displayName || existing.displayName,
            identityConfidence: 'manual',
            rawPayload: { source: 'manual_admin' } as Prisma.InputJsonValue,
            lastSeenAt: now,
          },
        })
      : await prisma.personIdentity.create({
          data: {
            personId,
            projectId,
            workspaceId,
            provider,
            providerAccountId,
            providerUserId,
            externalId,
            username,
            email,
            normalizedEmail,
            phone,
            normalizedPhone,
            displayName,
            identityConfidence: 'manual',
            rawPayload: { source: 'manual_admin' } as Prisma.InputJsonValue,
            firstSeenAt: now,
            lastSeenAt: now,
          },
        });

    await prisma.person.update({
      where: { id: personId },
      data: {
        displayName: person.displayName || displayName || username,
        email: person.email || email,
        normalizedEmail: person.normalizedEmail || normalizedEmail,
        phone: person.phone || phone,
        normalizedPhone: person.normalizedPhone || normalizedPhone,
        lastSeenAt: now,
      },
    });

    await prisma.audienceAuditLog.create({
      data: {
        projectId,
        workspaceId,
        actorUserId: actorUserId || null,
        action: 'audience_identity_linked',
        subjectPersonId: personId,
        metadata: input as Prisma.InputJsonValue,
      },
    });

    return identity;
  }

  async deleteIdentity(scope: AdPulseTenantScope, personId: string, identityId: string, actorUserId?: string | null) {
    const { userId: projectId, workspaceId } = scope;
    const identity = await prisma.personIdentity.findFirst({ where: { id: identityId, personId, projectId, workspaceId } });
    if (!identity) {
      throw new NotFoundError('Identity not found');
    }

    await prisma.personIdentity.delete({ where: { id: identityId } });
    await prisma.audienceAuditLog.create({
      data: {
        projectId,
        workspaceId,
        actorUserId: actorUserId || null,
        action: 'audience_identity_deleted',
        subjectPersonId: personId,
        metadata: { identityId, provider: identity.provider },
      },
    });
  }

  async deletePerson(scope: AdPulseTenantScope, personId: string, actorUserId?: string | null) {
    const { userId: projectId, workspaceId } = scope;
    const person = await prisma.person.findFirst({ where: { id: personId, projectId, workspaceId, deletedAt: null } });
    if (!person) {
      throw new NotFoundError('Person not found');
    }

    await prisma.$transaction(async (tx) => {
      await Promise.all([
        tx.adPulsePurchase.updateMany({
          where: { personId, workspaceId },
          data: { personId: null, email: null, metadata: Prisma.JsonNull, rawPayload: Prisma.JsonNull },
        }),
        tx.adPulseAttributionTouch.updateMany({
          where: { personId, workspaceId },
          data: { personId: null, metadata: Prisma.JsonNull, rawParams: Prisma.JsonNull },
        }),
        tx.adPulseEvent.updateMany({
          where: { personId, workspaceId },
          data: { personId: null, metadata: Prisma.JsonNull, rawPayload: Prisma.JsonNull },
        }),
        tx.paymentRecord.updateMany({
          where: { personId, userId: projectId, workspaceId },
          data: { personId: null, customerEmail: null, customerName: null, metadata: Prisma.JsonNull, rawPayload: Prisma.JsonNull },
        }),
        tx.paymentRefund.updateMany({
          where: { personId, userId: projectId, workspaceId },
          data: { personId: null, metadata: Prisma.JsonNull, rawPayload: Prisma.JsonNull },
        }),
      ]);
      await tx.person.delete({ where: { id: personId } });
      await tx.audienceAuditLog.create({
        data: {
          projectId,
          workspaceId,
          actorUserId: actorUserId || null,
          action: 'audience_person_deleted',
          subjectPersonId: personId,
          metadata: { deletedEmail: Boolean(person.email), deletedPhone: Boolean(person.phone) },
        },
      });
    });
  }

  async getAnalytics(scope: AdPulseTenantScope, currency?: string) {
    const { userId: projectId, workspaceId } = scope;
    const ltvCurrency = currency ?? await this.getLtvCurrency(projectId);
    const [growth, activity, sources, split, lifetime] = await Promise.all([
      prisma.$queryRaw<Array<{ date: string; count: number }>>`
        SELECT to_char("firstSeenAt", 'YYYY-MM-DD') AS "date", count(*)::int AS "count" FROM "Person"
        WHERE "workspaceId" = ${workspaceId} AND "projectId" = ${projectId} AND "deletedAt" IS NULL
        GROUP BY 1 ORDER BY 1`,
      prisma.$queryRaw<Array<{ sourceId: string; people: number; purchases: number }>>`
        SELECT "audienceSourceId" AS "sourceId",
          (count(DISTINCT "personId") FILTER (WHERE "eventType" IN ('first_seen', 'signed_up', 'submitted_lead', 'joined_community')))::int AS "people",
          (count(*) FILTER (WHERE "eventType" = 'purchased'))::int AS "purchases"
        FROM "PersonEvent"
        WHERE "workspaceId" = ${workspaceId} AND "projectId" = ${projectId} AND "audienceSourceId" IS NOT NULL
        GROUP BY 1`,
      prisma.audienceSource.findMany({ where: { projectId, workspaceId }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
      prisma.$queryRaw<Array<{ identified: number; anonymous: number }>>`
        SELECT (count(*) FILTER (WHERE coalesce("email", '') <> '' OR coalesce("phone", '') <> ''))::int AS "identified",
          (count(*) FILTER (WHERE coalesce("email", '') = '' AND coalesce("phone", '') = ''))::int AS "anonymous"
        FROM "Person" WHERE "workspaceId" = ${workspaceId} AND "projectId" = ${projectId} AND "deletedAt" IS NULL`,
      readLifetimeValues(scope, ltvCurrency, 'source', this.fxRateService),
    ]);
    const activityBySource = new Map(activity.map((row) => [row.sourceId, row]));
    const describe = (source: typeof sources[number]) => ({ sourceId: source.id, sourceName: source.name, provider: source.provider });

    return {
      audienceGrowthOverTime: growth,
      newPeopleBySource: sources.map((source) => ({ ...describe(source), count: activityBySource.get(source.id)?.people ?? 0 })),
      purchasesBySource: sources.map((source) => ({ ...describe(source), purchases: activityBySource.get(source.id)?.purchases ?? 0 }))
        .sort((left, right) => right.purchases - left.purchases),
      // The lifetime value of the people of each source. Somebody who used two sources counts in both.
      ltvBySource: sources.map((source) => {
        const value = lifetime.values.get(source.id);
        return { ...describe(source), ltv: value ? value.amount : 0 };
      }).sort((left, right) => (right.ltv ?? -Infinity) - (left.ltv ?? -Infinity)),
      identifiedVsAnonymous: split[0] ?? { identified: 0, anonymous: 0 },
      sourceCatalog: sources.map((source) => ({ id: source.id, name: source.name, provider: source.provider, sourceType: source.sourceType })),
    };
  }
}

export const audienceQueryService = new AudienceQueryService();
