import { MoneyDecimal, readMoney } from '../money/paymentMoney';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';

type PrismaClientLike = typeof prisma | Prisma.TransactionClient;

export type IdentityConfidence = 'exact' | 'strong' | 'weak' | 'manual';

export type PersonIdentityInput = {
  projectId: string;
  workspaceId: string;
  provider: string;
  matchProviderIdentityOnly?: boolean;
  providerAccountId?: string | null;
  providerUserId?: string | null;
  externalId?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  identityConfidence?: IdentityConfidence;
  rawPayload?: Record<string, unknown> | null;
  occurredAt?: Date | null;
  metadata?: Record<string, unknown> | null;
};

type MatchedPerson = {
  person: {
    id: string;
    projectId: string;
    displayName: string | null;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    normalizedEmail: string | null;
    phone: string | null;
    normalizedPhone: string | null;
    avatarUrl: string | null;
    firstSeenAt: Date;
    lastSeenAt: Date;
    createdAt: Date;
  };
  reasons: Set<string>;
};

function toJson(value: Record<string, unknown> | null | undefined) {
  return value && Object.keys(value).length > 0 ? value as Prisma.InputJsonValue : Prisma.JsonNull;
}

function normalizeOptionalText(value: string | null | undefined, maxLength = 500) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

export function normalizeProvider(value: string | null | undefined) {
  return normalizeOptionalText(value, 80)?.toLowerCase().replace(/[^a-z0-9_:-]/g, '_') || 'other';
}

function normalizedWorkspaceWhere(input: Pick<PersonIdentityInput, 'workspaceId'>) {
  const workspaceId = normalizeOptionalText(input.workspaceId, 191);
  if (!workspaceId) {
    throw new Error('Active workspace selection is required');
  }

  return { workspaceId };
}

export function normalizeEmail(value: string | null | undefined) {
  return normalizeOptionalText(value, 320)?.toLowerCase() || null;
}

export function normalizePhone(value: string | null | undefined) {
  const normalized = normalizeOptionalText(value, 80);
  if (!normalized) {
    return null;
  }

  const digits = normalized.replace(/\D/g, '');
  if (normalized.startsWith('+') && digits.length >= 8 && digits.length <= 15) {
    return `+${digits}`;
  }

  if (normalized.startsWith('00') && digits.length >= 10 && digits.length <= 17) {
    return `+${digits.slice(2)}`;
  }

  return digits.length >= 7 ? digits.slice(0, 20) : normalized.toLowerCase();
}

function splitDisplayName(value: string | null | undefined) {
  const displayName = normalizeOptionalText(value, 255);
  if (!displayName) {
    return { displayName: null, firstName: null, lastName: null };
  }

  const parts = displayName.split(/\s+/).filter(Boolean);
  return {
    displayName,
    firstName: parts[0] || null,
    lastName: parts.length > 1 ? parts.slice(1).join(' ') : null,
  };
}

function addMatchedPerson(matches: Map<string, MatchedPerson>, person: MatchedPerson['person'], reason: string) {
  const existing = matches.get(person.id);
  if (existing) {
    existing.reasons.add(reason);
    return;
  }

  matches.set(person.id, {
    person,
    reasons: new Set([reason]),
  });
}

function confidenceRank(value: string | null | undefined) {
  if (value === 'exact') return 4;
  if (value === 'manual') return 3;
  if (value === 'strong') return 2;
  return 1;
}

function maxConfidence(current: string | null | undefined, next: IdentityConfidence) {
  return confidenceRank(next) > confidenceRank(current) ? next : current || next;
}

export class IdentityResolutionService {
  private buildPersonCreateInput(input: PersonIdentityInput, occurredAt: Date) {
    const normalizedEmail = normalizeEmail(input.email);
    const normalizedPhone = normalizePhone(input.phone);
    const displayNameParts = splitDisplayName(input.displayName || input.username || input.email || input.phone);

    return {
      projectId: input.projectId,
      ...normalizedWorkspaceWhere(input),
      displayName: displayNameParts.displayName,
      firstName: normalizeOptionalText(input.firstName, 120) || displayNameParts.firstName,
      lastName: normalizeOptionalText(input.lastName, 120) || displayNameParts.lastName,
      email: normalizeOptionalText(input.email, 320),
      normalizedEmail,
      phone: normalizeOptionalText(input.phone, 80),
      normalizedPhone,
      avatarUrl: normalizeOptionalText(input.avatarUrl, 2000),
      firstSeenAt: occurredAt,
      lastSeenAt: occurredAt,
      metadata: toJson(input.metadata),
    };
  }

  private async findMatches(client: PrismaClientLike, input: PersonIdentityInput) {
    const provider = normalizeProvider(input.provider);
    const providerAccountId = normalizeOptionalText(input.providerAccountId, 255);
    const providerUserId = normalizeOptionalText(input.providerUserId, 255);
    const externalId = normalizeOptionalText(input.externalId, 500);
    const normalizedEmail = normalizeEmail(input.email);
    const normalizedPhone = normalizePhone(input.phone);
    const matches = new Map<string, MatchedPerson>();

    const identityOr: Prisma.PersonIdentityWhereInput[] = [];
    if (providerUserId) {
      identityOr.push({
        projectId: input.projectId,
        ...normalizedWorkspaceWhere(input),
        provider,
        providerUserId,
        ...(providerAccountId ? { providerAccountId } : {}),
      });
    }
    if (externalId) {
      identityOr.push({ projectId: input.projectId, ...normalizedWorkspaceWhere(input), provider, externalId });
    }
    if (normalizedEmail) {
      identityOr.push({ projectId: input.projectId, ...normalizedWorkspaceWhere(input), normalizedEmail });
    }
    if (normalizedPhone) {
      identityOr.push({ projectId: input.projectId, ...normalizedWorkspaceWhere(input), normalizedPhone });
    }

    if (identityOr.length > 0) {
      const identities = await client.personIdentity.findMany({
        where: { OR: identityOr },
        include: { person: true },
      });

      for (const identity of identities) {
        if (identity.provider === provider && providerUserId && identity.providerUserId === providerUserId) {
          addMatchedPerson(matches, identity.person, 'provider_user_id');
        } else if (identity.provider === provider && externalId && identity.externalId === externalId) {
          addMatchedPerson(matches, identity.person, 'external_id');
        } else if (normalizedEmail && identity.normalizedEmail === normalizedEmail) {
          addMatchedPerson(matches, identity.person, 'email');
        } else if (normalizedPhone && identity.normalizedPhone === normalizedPhone) {
          addMatchedPerson(matches, identity.person, 'phone');
        }
      }
    }

    const personOr: Prisma.PersonWhereInput[] = [];
    if (normalizedEmail) {
      personOr.push({ normalizedEmail });
    }
    if (normalizedPhone) {
      personOr.push({ normalizedPhone });
    }

    if (personOr.length > 0) {
      const people = await client.person.findMany({
        where: {
          projectId: input.projectId,
          ...normalizedWorkspaceWhere(input),
          deletedAt: null,
          OR: personOr,
        },
      });

      for (const person of people) {
        if (normalizedEmail && person.normalizedEmail === normalizedEmail) {
          addMatchedPerson(matches, person, 'email');
        }
        if (normalizedPhone && person.normalizedPhone === normalizedPhone) {
          addMatchedPerson(matches, person, 'phone');
        }
      }
    }

    return Array.from(matches.values());
  }

  private async logPossibleDuplicate(
    client: PrismaClientLike,
    input: PersonIdentityInput,
    matches: MatchedPerson[],
  ) {
    if (matches.length < 2) {
      return;
    }

    await client.audiencePossibleDuplicate.create({
      data: {
        projectId: input.projectId,
        ...normalizedWorkspaceWhere(input),
        personIds: matches.map((match) => match.person.id) as Prisma.InputJsonValue,
        reason: matches.map((match) => Array.from(match.reasons).join('+')).join(','),
        rawPayload: toJson(input.rawPayload || {
          provider: normalizeProvider(input.provider),
          providerUserId: input.providerUserId || null,
          externalId: input.externalId || null,
          email: normalizeEmail(input.email),
          phone: normalizePhone(input.phone),
        }),
      },
    });
  }

  private async upsertIdentity(client: PrismaClientLike, personId: string, input: PersonIdentityInput, occurredAt: Date) {
    const provider = normalizeProvider(input.provider);
    const providerAccountId = normalizeOptionalText(input.providerAccountId, 255);
    const providerUserId = normalizeOptionalText(input.providerUserId, 255);
    const externalId = normalizeOptionalText(input.externalId, 500);
    const username = normalizeOptionalText(input.username, 255);
    const email = normalizeOptionalText(input.email, 320);
    const phone = normalizeOptionalText(input.phone, 80);
    const displayName = normalizeOptionalText(input.displayName, 255) || username;
    const normalizedEmail = normalizeEmail(input.email);
    const normalizedPhone = normalizePhone(input.phone);
    const identityConfidence = input.identityConfidence || (providerUserId || externalId || normalizedEmail || normalizedPhone ? 'strong' : 'weak');

    if (!providerUserId && !externalId && !username && !email && !phone && !displayName) {
      return null;
    }

    const or: Prisma.PersonIdentityWhereInput[] = [];
    if (providerUserId) {
      or.push({
        projectId: input.projectId,
        ...normalizedWorkspaceWhere(input),
        provider,
        providerUserId,
        ...(providerAccountId ? { providerAccountId } : {}),
      });
    }
    if (externalId) {
      or.push({ projectId: input.projectId, ...normalizedWorkspaceWhere(input), provider, externalId });
    }
    if (normalizedEmail && !input.matchProviderIdentityOnly) {
      or.push({ projectId: input.projectId, ...normalizedWorkspaceWhere(input), provider, normalizedEmail });
    }
    if (normalizedPhone && !input.matchProviderIdentityOnly) {
      or.push({ projectId: input.projectId, ...normalizedWorkspaceWhere(input), provider, normalizedPhone });
    }

    const existingIdentity = or.length > 0
      ? await client.personIdentity.findFirst({ where: { OR: or } })
      : null;

    if (existingIdentity && existingIdentity.personId !== personId) {
      await client.audiencePossibleDuplicate.create({
        data: {
          projectId: input.projectId,
          ...normalizedWorkspaceWhere(input),
          personIds: [existingIdentity.personId, personId] as Prisma.InputJsonValue,
          reason: 'identity_already_linked_to_another_person',
          rawPayload: toJson(input.rawPayload),
        },
      });
      return existingIdentity;
    }

    const data = {
      personId,
      projectId: input.projectId,
      ...normalizedWorkspaceWhere(input),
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
      identityConfidence,
      rawPayload: toJson(input.rawPayload),
      firstSeenAt: occurredAt,
      lastSeenAt: occurredAt,
    };

    if (!existingIdentity) {
      try {
        return await client.personIdentity.create({ data });
      } catch (error) {
        // A failed insert ends a transaction, so its owner has to start again.
        if (client !== prisma || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002' || or.length === 0) {
          throw error;
        }

        const conflictingIdentity = await client.personIdentity.findFirst({ where: { OR: or } });
        if (!conflictingIdentity) {
          throw error;
        }

        if (conflictingIdentity.personId !== personId) {
          await client.audiencePossibleDuplicate.create({
            data: {
              projectId: input.projectId,
              ...normalizedWorkspaceWhere(input),
              personIds: [conflictingIdentity.personId, personId] as Prisma.InputJsonValue,
              reason: 'identity_created_concurrently_for_another_person',
              rawPayload: toJson(input.rawPayload),
            },
          });
        }

        return conflictingIdentity;
      }
    }

    return client.personIdentity.update({
      where: { id: existingIdentity.id },
      data: {
        providerAccountId: providerAccountId || existingIdentity.providerAccountId,
        providerUserId: providerUserId || existingIdentity.providerUserId,
        externalId: externalId || existingIdentity.externalId,
        username: username || existingIdentity.username,
        email: email || existingIdentity.email,
        normalizedEmail: normalizedEmail || existingIdentity.normalizedEmail,
        phone: phone || existingIdentity.phone,
        normalizedPhone: normalizedPhone || existingIdentity.normalizedPhone,
        displayName: displayName || existingIdentity.displayName,
        identityConfidence: maxConfidence(existingIdentity.identityConfidence, identityConfidence),
        ...(input.rawPayload ? { rawPayload: toJson(input.rawPayload) } : {}),
        lastSeenAt: occurredAt,
      },
    });
  }

  async resolvePerson(input: PersonIdentityInput, client: PrismaClientLike = prisma) {
    const occurredAt = input.occurredAt || new Date();
    const matches = await this.findMatches(client, input);
    let sortedMatches = matches.sort((left, right) => left.person.createdAt.getTime() - right.person.createdAt.getTime());
    let person = sortedMatches[0]?.person || null;
    let createdPersonId: string | null = null;

    if (sortedMatches.length > 1) {
      await this.logPossibleDuplicate(client, input, sortedMatches);
    }

    if (!person) {
      try {
        person = await client.person.create({
          data: this.buildPersonCreateInput(input, occurredAt),
        });
        createdPersonId = person.id;
      } catch (error) {
        if (client !== prisma || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
          throw error;
        }

        sortedMatches = (await this.findMatches(client, input))
          .sort((left, right) => left.person.createdAt.getTime() - right.person.createdAt.getTime());
        if (sortedMatches.length > 1) {
          await this.logPossibleDuplicate(client, input, sortedMatches);
        }
        person = sortedMatches[0]?.person || null;
        if (!person) {
          throw error;
        }
      }
    }

    const personUpdate: Prisma.PersonUpdateInput = {
      lastSeenAt: person.lastSeenAt > occurredAt ? person.lastSeenAt : occurredAt,
      firstSeenAt: person.firstSeenAt < occurredAt ? person.firstSeenAt : occurredAt,
    };
    const normalizedEmail = normalizeEmail(input.email);
    const normalizedPhone = normalizePhone(input.phone);
    const displayNameParts = splitDisplayName(input.displayName || input.username || null);
    const emailMatchesAnotherPerson = Boolean(normalizedEmail && sortedMatches.some((match) => match.person.id !== person!.id && match.reasons.has('email')));
    const phoneMatchesAnotherPerson = Boolean(normalizedPhone && sortedMatches.some((match) => match.person.id !== person!.id && match.reasons.has('phone')));

    if (!person.displayName && displayNameParts.displayName) personUpdate.displayName = displayNameParts.displayName;
    if (!person.firstName && (input.firstName || displayNameParts.firstName)) personUpdate.firstName = normalizeOptionalText(input.firstName, 120) || displayNameParts.firstName;
    if (!person.lastName && (input.lastName || displayNameParts.lastName)) personUpdate.lastName = normalizeOptionalText(input.lastName, 120) || displayNameParts.lastName;
    if (!person.email && input.email && normalizedEmail && !emailMatchesAnotherPerson) {
      personUpdate.email = normalizeOptionalText(input.email, 320);
      personUpdate.normalizedEmail = normalizedEmail;
    }
    if (!person.phone && input.phone && normalizedPhone && !phoneMatchesAnotherPerson) {
      personUpdate.phone = normalizeOptionalText(input.phone, 80);
      personUpdate.normalizedPhone = normalizedPhone;
    }
    if (!person.avatarUrl && input.avatarUrl) personUpdate.avatarUrl = normalizeOptionalText(input.avatarUrl, 2000);

    person = await client.person.update({
      where: { id: person.id },
      data: personUpdate,
    });

    const identity = await this.upsertIdentity(client, person.id, input, occurredAt);
    if (identity?.personId && identity.personId !== person.id) {
      const identityPerson = await client.person.findFirst({
        where: {
          id: identity.personId,
          projectId: input.projectId,
          ...normalizedWorkspaceWhere(input),
          deletedAt: null,
        },
      });

      if (identityPerson) {
        if (createdPersonId === person.id) {
          await client.person.delete({ where: { id: person.id } });
        }
        person = identityPerson;
      }
    }

    return {
      person,
      identity,
      duplicatePersonIds: sortedMatches.length > 1 ? sortedMatches.map((match) => match.person.id) : [],
    };
  }

  async linkPurchaseToPerson(projectId: string, purchaseId: string, input: Omit<PersonIdentityInput, 'projectId'>, client: PrismaClientLike = prisma) {
    const result = await this.resolvePerson({ ...input, projectId }, client);
    const updateResult = await client.adPulsePurchase.updateMany({
      where: { id: purchaseId, workspaceId: input.workspaceId },
      data: { personId: result.person.id },
    });
    if (updateResult.count === 0) {
      throw new Error('Purchase was not found in the selected workspace');
    }
    await this.recalculatePersonRevenue(projectId, input.workspaceId, result.person.id, client);
    return result;
  }

  async linkPaymentRecordToPerson(projectId: string, paymentRecordId: string, input: Omit<PersonIdentityInput, 'projectId'>, client: PrismaClientLike = prisma) {
    const result = await this.resolvePerson({ ...input, projectId }, client);
    const updateResult = await client.paymentRecord.updateMany({
      where: { id: paymentRecordId, userId: projectId, workspaceId: input.workspaceId },
      data: { personId: result.person.id },
    });
    if (updateResult.count === 0) {
      throw new Error('Payment record was not found in the selected workspace');
    }
    return result;
  }

  async recalculatePersonRevenue(projectId: string, workspaceId: string, personId: string, client: PrismaClientLike = prisma) {
    const [purchases, refundEvents, paymentRefunds] = await Promise.all([
      client.adPulsePurchase.findMany({
        where: { workspaceId, personId },
        select: { amount: true, currency: true, occurredAt: true },
      }),
      client.personEvent.findMany({
        where: {
          projectId,
          workspaceId,
          personId,
          eventType: 'refunded',
        },
        select: { amount: true, currency: true },
      }),
      client.paymentRefund.findMany({
        where: { userId: projectId, workspaceId, personId, state: 'SETTLED' },
        select: { amount: true, currency: true },
      }),
    ]);
    const gross = purchases.reduce((sum, purchase) => sum.plus(readMoney(purchase.amount) ?? 0), new MoneyDecimal(0));
    const refunds = [...refundEvents, ...paymentRefunds]
      .reduce((sum, refund) => sum.plus(readMoney(refund.amount) ?? 0), new MoneyDecimal(0));
    const currencies = new Set([
      ...purchases.map((purchase) => purchase.currency),
      ...refundEvents.map((event) => event.currency).filter((currency): currency is string => Boolean(currency)),
      ...paymentRefunds.map((refund) => refund.currency),
    ]);
    const lastPurchaseAt = purchases
      .map((purchase) => purchase.occurredAt)
      .sort((left, right) => right.getTime() - left.getTime())[0] || null;

    // Several currencies have no exact sum. Null marks that, and readLifetimeValues converts them when they are read.
    const updateData = {
      ltvAmount: currencies.size === 1 ? gross.minus(refunds).toNumber() : 0,
      ltvCurrency: currencies.size === 1 ? Array.from(currencies)[0] : null,
      purchaseCount: purchases.length,
      lastPurchaseAt,
    };

    const updateResult = await client.person.updateMany({
      where: { id: personId, projectId, workspaceId },
      data: updateData,
    });

    if (updateResult.count !== 1) {
      throw new Error('Person was not found in the selected workspace');
    }

    const updatedPerson = await client.person.findFirst({
      where: { id: personId, projectId, workspaceId },
    });

    if (!updatedPerson) {
      throw new Error('Person was not found in the selected workspace');
    }

    return updatedPerson;
  }
}

export const identityResolutionService = new IdentityResolutionService();
