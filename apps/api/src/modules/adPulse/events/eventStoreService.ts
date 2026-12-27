import { scopeTenantValue } from '../../../lib/tenantScopedValue';
import { attributionParams, attributionReferrer, campaignQueryKeys, reportingLandingPath } from '../../../lib/attributionPrivacy';
import { Prisma, type AdPulseAttributionTouch } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { calculatePurchaseAttributionModels } from '../attribution/purchaseAttribution';
import {
  buildWeakPurchaseAttributionTouchConditions,
  scoreWeakPurchaseAttributionTouch,
} from '../attribution/purchaseAttributionMatching';

type EventStoreTransaction = Prisma.TransactionClient;

const BULK_EVENT_WRITE_TRANSACTION_TIMEOUT_MS = 30 * 1000;

export type AdPulseEventWriteInput = {
  tenantId?: string | null;
  workspaceId?: string | null;
  personId?: string | null;
  userId?: string | null;
  email?: string | null;
  analyticsAnonymousId?: string | null;
  analyticsSessionId?: string | null;
  telegramUserId?: string | null;
  type: string;
  domain: string;
  sourceApp: string;
  sourcePlatform?: string | null;
  externalSourceId?: string | null;
  occurredAt: Date;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
  attributionTouchId?: string | null;
  purchaseId?: string | null;
};

type AttributionTouchInput = {
  tenantId?: string | null;
  workspaceId?: string | null;
  personId?: string | null;
  userId?: string | null;
  email?: string | null;
  analyticsAnonymousId?: string | null;
  analyticsSessionId?: string | null;
  telegramUserId?: string | null;
  externalIdentities?: Array<{
    type: string;
    value: string;
  }> | null;
  sourceApp: string;
  sourceType: string;
  sourcePlatform?: string | null;
  externalSourceId?: string | null;
  occurredAt?: Date;
  dedupeKey?: string | null;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  content?: string | null;
  term?: string | null;
  referrer?: string | null;
  landingPath?: string | null;
  landingUrl?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  adId?: string | null;
  adSetId?: string | null;
  externalCampaignId?: string | null;
  rawParams?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
};

type CommunityEventInput = {
  tenantId?: string | null;
  workspaceId?: string | null;
  personId?: string | null;
  userId?: string | null;
  email?: string | null;
  analyticsAnonymousId?: string | null;
  analyticsSessionId?: string | null;
  telegramUserId?: string | null;
  externalIdentities?: Array<{
    type: string;
    value: string;
  }> | null;
  occurredAt: Date;
  eventType: string;
  sourceApp: string;
  sourcePlatform: string;
  externalSourceId?: string | null;
  dedupeKey: string;
  metadata?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
  attributionTouch?: Omit<AttributionTouchInput, 'occurredAt' | 'sourceApp' | 'sourceType' | 'telegramUserId' | 'userId' | 'email' | 'analyticsAnonymousId' | 'analyticsSessionId'> & {
    sourceType: string;
    sourcePlatform?: string | null;
    externalSourceId?: string | null;
  };
};

type PurchaseInput = {
  tenantId?: string | null;
  workspaceId?: string | null;
  personId?: string | null;
  userId?: string | null;
  email?: string | null;
  analyticsAnonymousId?: string | null;
  analyticsSessionId?: string | null;
  externalIdentities?: Array<{
    type: string;
    value: string;
  }> | null;
  identitySource?: string;
  storedExternalId?: string;
  existingPurchaseId?: string;
  purchaseDedupeKind?: string;
  provider: string;
  purchaseKind: string;
  externalId: string;
  amount: number | Prisma.Decimal;
  currency: string;
  occurredAt: Date;
  sourceApp: string;
  sourcePlatform?: string | null;
  planId?: string | null;
  productId?: string | null;
  metadata?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
  attributionTouch?: Omit<AttributionTouchInput, 'occurredAt' | 'sourceApp' | 'sourceType' | 'userId' | 'email' | 'analyticsAnonymousId' | 'analyticsSessionId'> & {
    sourceType: string;
  };
};

type ResolvedProfile = {
  id: string;
  workspaceId: string;
  userId: string | null;
};

type AttributionTouchCandidate = {
  id: string;
  profileId?: string | null;
  occurredAt: Date;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  adId?: string | null;
  adSetId?: string | null;
  externalCampaignId?: string | null;
  rawParams?: Prisma.JsonValue | null;
  matchType?: string | null;
  matchConfidence?: number | null;
};

type CommunityEventCandidate = {
  id?: string | null;
  profileId?: string | null;
  occurredAt: Date;
  attributionTouchId?: string | null;
};

const ANALYTICS_ANONYMOUS_IDENTITY_TYPE = 'analytics_anonymous_id';
const ANALYTICS_SESSION_IDENTITY_TYPE = 'analytics_session_id';
const EMAIL_IDENTITY_TYPE = 'email';
const TELEGRAM_USER_IDENTITY_TYPE = 'telegram_user_id';

function normalizeEmail(value: string | null | undefined) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  return normalized || null;
}

function normalizeOptionalText(value: string | null | undefined, maxLength = 500) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function normalizeTenantId(value: string | null | undefined) {
  return normalizeOptionalText(value, 120);
}

function resolveWorkspaceId(input: { workspaceId?: string | null }) {
  const workspaceId = normalizeOptionalText(input.workspaceId, 191);

  if (!workspaceId) {
    throw new Error('Active workspace selection is required');
  }

  return workspaceId;
}

function normalizeCurrency(value: string) {
  return value.trim().toUpperCase();
}

function sortObject(value: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!value) {
    return null;
  }

  const entries = Object.entries(value)
    .filter(([, entryValue]) => entryValue !== null && entryValue !== undefined && entryValue !== '')
    .sort(([left], [right]) => left.localeCompare(right));

  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

function toJsonValue(value: Record<string, unknown> | null | undefined) {
  const normalized = sortObject(value);
  return normalized ? normalized as Prisma.InputJsonValue : Prisma.JsonNull;
}

const storedAttributionQueryKeys = new Set([
  ...campaignQueryKeys, 'latest_utm_source', 'latest_utm_medium', 'latest_utm_campaign',
  'latest_utm_content', 'latest_utm_term', 'latest_gclid', 'latest_fbclid', 'latest_ttclid', 'latest_msclkid',
  'latest_ad_id', 'latest_adset_id', 'latest_campaign_id',
]);

function buildTouchFingerprint(input: AttributionTouchInput & { occurredAt: Date }) {
  const payload = {
    sourceApp: input.sourceApp,
    sourceType: input.sourceType,
    sourcePlatform: input.sourcePlatform || null,
    externalSourceId: input.externalSourceId || null,
    occurredAt: input.occurredAt.toISOString(),
    source: input.source || null,
    medium: input.medium || null,
    campaign: input.campaign || null,
    content: input.content || null,
    term: input.term || null,
    referrer: input.referrer || null,
    landingPath: input.landingPath || null,
    landingUrl: input.landingUrl || null,
    gclid: input.gclid || null,
    fbclid: input.fbclid || null,
    ttclid: input.ttclid || null,
    msclkid: input.msclkid || null,
    adId: input.adId || null,
    adSetId: input.adSetId || null,
    externalCampaignId: input.externalCampaignId || null,
    rawParams: sortObject(input.rawParams || undefined),
  };

  return JSON.stringify(payload);
}

function subtractDays(value: Date, days: number) {
  return new Date(value.getTime() - days * 24 * 60 * 60 * 1000);
}

async function createEventRecord(tx: EventStoreTransaction, input: {
  profileId?: string | null;
  workspaceId: string;
  personId?: string | null;
  userId?: string | null;
  tenantId?: string | null;
  type: string;
  domain: string;
  sourceApp: string;
  sourcePlatform?: string | null;
  externalSourceId?: string | null;
  occurredAt: Date;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
  attributionTouchId?: string | null;
  purchaseId?: string | null;
}) {
  const data = {
    profileId: input.profileId || null,
    workspaceId: input.workspaceId,
    personId: input.personId || null,
    userId: input.userId || null,
    tenantId: input.tenantId || null,
    type: input.type,
    domain: input.domain,
    sourceApp: input.sourceApp,
    sourcePlatform: input.sourcePlatform || null,
    externalSourceId: input.externalSourceId || null,
    occurredAt: input.occurredAt,
    dedupeKey: input.dedupeKey || null,
    metadata: toJsonValue(input.metadata),
    rawPayload: toJsonValue(input.rawPayload),
    attributionTouchId: input.attributionTouchId || null,
    purchaseId: input.purchaseId || null,
  };

  if (!input.dedupeKey) {
    return tx.adPulseEvent.create({ data });
  }

  return tx.adPulseEvent.upsert({
    where: {
      workspaceId_dedupeKey: {
        workspaceId: input.workspaceId,
        dedupeKey: input.dedupeKey,
      },
    },
    create: data,
    update: input.personId ? { personId: input.personId } : {},
  });
}

async function upsertEventRecord(tx: EventStoreTransaction, input: {
  profileId?: string | null;
  workspaceId: string;
  personId?: string | null;
  userId?: string | null;
  tenantId?: string | null;
  type: string;
  domain: string;
  sourceApp: string;
  sourcePlatform?: string | null;
  externalSourceId?: string | null;
  occurredAt: Date;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown> | null;
  rawPayload?: Record<string, unknown> | null;
  attributionTouchId?: string | null;
  purchaseId?: string | null;
}) {
  if (!input.dedupeKey) {
    return tx.adPulseEvent.create({
      data: {
        profileId: input.profileId || null,
        workspaceId: input.workspaceId,
        personId: input.personId || null,
        userId: input.userId || null,
        tenantId: input.tenantId || null,
        type: input.type,
        domain: input.domain,
        sourceApp: input.sourceApp,
        sourcePlatform: input.sourcePlatform || null,
        externalSourceId: input.externalSourceId || null,
        occurredAt: input.occurredAt,
        dedupeKey: null,
        metadata: toJsonValue(input.metadata),
        rawPayload: toJsonValue(input.rawPayload),
        attributionTouchId: input.attributionTouchId || null,
        purchaseId: input.purchaseId || null,
      },
    });
  }

  return tx.adPulseEvent.upsert({
    where: {
      workspaceId_dedupeKey: {
        workspaceId: input.workspaceId,
        dedupeKey: input.dedupeKey,
      },
    },
    create: {
      profileId: input.profileId || null,
      workspaceId: input.workspaceId,
      personId: input.personId || null,
      userId: input.userId || null,
      tenantId: input.tenantId || null,
      type: input.type,
      domain: input.domain,
      sourceApp: input.sourceApp,
      sourcePlatform: input.sourcePlatform || null,
      externalSourceId: input.externalSourceId || null,
      occurredAt: input.occurredAt,
      dedupeKey: input.dedupeKey,
      metadata: toJsonValue(input.metadata),
      rawPayload: toJsonValue(input.rawPayload),
      attributionTouchId: input.attributionTouchId || null,
      purchaseId: input.purchaseId || null,
    },
    update: {
      ...(input.profileId ? { profileId: input.profileId } : {}),
      ...(input.personId ? { personId: input.personId } : {}),
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.tenantId !== undefined ? { tenantId: input.tenantId || null } : {}),
      ...(input.sourcePlatform !== undefined ? { sourcePlatform: input.sourcePlatform || null } : {}),
      ...(input.externalSourceId !== undefined ? { externalSourceId: input.externalSourceId || null } : {}),
      ...(input.attributionTouchId !== undefined ? { attributionTouchId: input.attributionTouchId || null } : {}),
      ...(input.purchaseId !== undefined ? { purchaseId: input.purchaseId || null } : {}),
      type: input.type,
      domain: input.domain,
      sourceApp: input.sourceApp,
      occurredAt: input.occurredAt,
      metadata: toJsonValue(input.metadata),
      rawPayload: toJsonValue(input.rawPayload),
    },
  });
}

export class AdPulseEventStoreService {
  private async linkPurchaseToPersonTx(tx: EventStoreTransaction, workspaceId: string, purchaseId: string, personId: string | null | undefined) {
    const normalizedPersonId = normalizeOptionalText(personId, 191);
    if (!normalizedPersonId) {
      return;
    }

    const purchase = await tx.adPulsePurchase.findFirst({
      where: { id: purchaseId, workspaceId },
      select: { attributedTouchId: true },
    });

    if (!purchase) {
      return;
    }

    await Promise.all([
      tx.adPulsePurchase.updateMany({
        where: { id: purchaseId, workspaceId },
        data: { personId: normalizedPersonId },
      }),
      tx.adPulseEvent.updateMany({
        where: { purchaseId, workspaceId },
        data: { personId: normalizedPersonId },
      }),
      purchase?.attributedTouchId
        ? tx.adPulseAttributionTouch.updateMany({
            where: { id: purchase.attributedTouchId, workspaceId, personId: null },
            data: { personId: normalizedPersonId },
          })
        : Promise.resolve(null),
    ]);
  }

  private async resolveIdentityContext(tx: EventStoreTransaction, input: {
    tenantId?: string | null;
    userId?: string | null;
    email?: string | null;
    analyticsAnonymousId?: string | null;
    analyticsSessionId?: string | null;
    telegramUserId?: string | null;
  }) {
    let email = normalizeEmail(input.email);
    if (!email && input.userId) {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        select: { email: true },
      });
      email = normalizeEmail(user?.email);
    }

    return {
      tenantId: normalizeTenantId(input.tenantId),
      userId: normalizeOptionalText(input.userId, 191),
      email,
      analyticsAnonymousId: normalizeOptionalText(input.analyticsAnonymousId, 191),
      analyticsSessionId: normalizeOptionalText(input.analyticsSessionId, 191),
      telegramUserId: normalizeOptionalText(input.telegramUserId, 191),
    };
  }

  private async resolveIdentityProfile(tx: EventStoreTransaction, input: {
    tenantId?: string | null;
    workspaceId?: string | null;
    userId?: string | null;
    email?: string | null;
    analyticsAnonymousId?: string | null;
    analyticsSessionId?: string | null;
    telegramUserId?: string | null;
    identitySource?: string;
    externalIdentities?: Array<{
      type: string;
      value: string;
    }> | null;
  }): Promise<ResolvedProfile | null> {
    const workspaceId = resolveWorkspaceId(input);
    const identityContext = await this.resolveIdentityContext(tx, input);
    const tenantId = identityContext.tenantId;
    const identityInputMap = new Map<string, { type: string; value: string }>();
    [
      identityContext.email ? { type: EMAIL_IDENTITY_TYPE, value: identityContext.email } : null,
      identityContext.analyticsAnonymousId ? { type: ANALYTICS_ANONYMOUS_IDENTITY_TYPE, value: identityContext.analyticsAnonymousId } : null,
      identityContext.analyticsSessionId ? { type: ANALYTICS_SESSION_IDENTITY_TYPE, value: identityContext.analyticsSessionId } : null,
      identityContext.telegramUserId ? { type: TELEGRAM_USER_IDENTITY_TYPE, value: identityContext.telegramUserId } : null,
      ...((input.externalIdentities || []).map((identity) => {
        const type = normalizeOptionalText(identity.type, 120);
        const value = normalizeOptionalText(identity.value, 191);
        return type && value ? { type, value } : null;
      })),
    ]
      .filter((value): value is { type: string; value: string } => Boolean(value))
      .map((identity) => ({
        ...identity,
        value: scopeTenantValue(tenantId, identity.value, 191),
      }))
      .forEach((identity) => {
        identityInputMap.set(`${identity.type}:${identity.value}`, identity);
      });
    const identityInputs = Array.from(identityInputMap.values());

    if (!identityContext.userId && identityInputs.length === 0) {
      return null;
    }

    const existingUserProfile = identityContext.userId
      ? await tx.adPulseIdentityProfile.findUnique({
          where: {
            workspaceId_userId: {
              workspaceId,
              userId: identityContext.userId,
            },
          },
        })
      : null;
    const existingIdentities = identityInputs.length > 0
      ? await tx.adPulseExternalIdentity.findMany({
          where: {
            workspaceId,
            OR: identityInputs.map((identity) => ({
              type: identity.type,
              value: identity.value,
            })),
          },
          include: {
            profile: true,
          },
        })
      : [];
    const compatibleProfiles = new Map<string, { id: string; userId: string | null; createdAt: Date }>();

    if (existingUserProfile) {
      compatibleProfiles.set(existingUserProfile.id, existingUserProfile);
    }

    existingIdentities.forEach((identity) => {
      if (identityContext.userId && identity.profile.userId && identity.profile.userId !== identityContext.userId) {
        return;
      }

      compatibleProfiles.set(identity.profileId, {
        id: identity.profile.id,
        userId: identity.profile.userId,
        createdAt: identity.profile.createdAt,
      });
    });

    let targetProfile = existingUserProfile
      || Array.from(compatibleProfiles.values()).sort((left, right) => {
        const leftHasUser = Boolean(left.userId);
        const rightHasUser = Boolean(right.userId);
        if (leftHasUser !== rightHasUser) {
          return leftHasUser ? -1 : 1;
        }

        return left.createdAt.getTime() - right.createdAt.getTime();
      })[0]
      || null;

    if (!targetProfile) {
      targetProfile = await tx.adPulseIdentityProfile.create({
        data: {
          workspaceId,
          userId: identityContext.userId || null,
        },
      });
    } else if (identityContext.userId && !targetProfile.userId) {
      targetProfile = await tx.adPulseIdentityProfile.update({
        where: { id: targetProfile.id },
        data: { userId: identityContext.userId },
      });
    }

    const mergeableProfileIds = Array.from(compatibleProfiles.values())
      .filter((profile) => profile.id !== targetProfile!.id)
      .filter((profile) => !profile.userId || profile.userId === targetProfile!.userId)
      .map((profile) => profile.id);

    if (mergeableProfileIds.length > 0) {
      await this.mergeAttributionTouchesIntoProfile(tx, targetProfile.id, mergeableProfileIds);
      await tx.adPulseExternalIdentity.updateMany({
        where: { workspaceId, profileId: { in: mergeableProfileIds } },
        data: { profileId: targetProfile.id },
      });
      await tx.adPulseAttributionTouch.updateMany({
        where: { workspaceId, profileId: { in: mergeableProfileIds } },
        data: { profileId: targetProfile.id },
      });
      await tx.adPulseEvent.updateMany({
        where: { workspaceId, profileId: { in: mergeableProfileIds } },
        data: { profileId: targetProfile.id },
      });
      await tx.adPulsePurchase.updateMany({
        where: { workspaceId, profileId: { in: mergeableProfileIds } },
        data: { profileId: targetProfile.id },
      });
      await tx.adPulsePurchaseJourneyStep.updateMany({
        where: { workspaceId, profileId: { in: mergeableProfileIds } },
        data: { profileId: targetProfile.id },
      });
      await tx.adPulseIdentityProfile.deleteMany({
        where: { id: { in: mergeableProfileIds } },
      });
    }

    for (const identityInput of identityInputs) {
      const existingIdentity = existingIdentities.find((identity) => identity.type === identityInput.type && identity.value === identityInput.value);
      if (
        existingIdentity?.profile.userId
        && (
          (identityContext.userId && existingIdentity.profile.userId !== identityContext.userId)
          || (targetProfile.userId && existingIdentity.profile.userId !== targetProfile.userId)
        )
      ) {
        logger.warn('ad_pulse_identity_conflict_skipped', {
          identityType: identityInput.type,
          profileId: existingIdentity.profileId,
          requestedUserId: identityContext.userId,
          targetProfileId: targetProfile.id,
          targetProfileUserId: targetProfile.userId,
        });
        continue;
      }

      const source = input.identitySource ?? 'independent';
      if (existingIdentity) {
        await tx.adPulseExternalIdentity.update({
          where: { id: existingIdentity.id },
          data: {
            profileId: targetProfile.id,
            lastSeenAt: new Date(),
          },
        });
        await tx.adPulseExternalIdentity.updateMany({
          where: { id: existingIdentity.id, NOT: { sources: { has: source } } },
          data: { sources: { push: source } },
        });
        continue;
      }

      await tx.adPulseExternalIdentity.create({
        data: {
          profileId: targetProfile.id,
          workspaceId,
          type: identityInput.type,
          value: identityInput.value,
          sources: [source],
        },
      });
    }

    return {
      id: targetProfile.id,
      workspaceId,
      userId: targetProfile.userId || identityContext.userId || null,
    };
  }

  private async mergeAttributionTouchesIntoProfile(tx: EventStoreTransaction, targetProfileId: string, mergeableProfileIds: string[]) {
    if (mergeableProfileIds.length === 0) {
      return;
    }

    const profileIds = [targetProfileId, ...mergeableProfileIds];
    const duplicateTouches = await tx.$queryRaw<Array<{ duplicateId: string; keepId: string; workspaceId: string }>>`
      WITH ranked_touches AS (
        SELECT
          "id",
          "workspaceId",
          FIRST_VALUE("id") OVER (
            PARTITION BY "workspaceId", "fingerprint"
            ORDER BY
              CASE WHEN "profileId" = ${targetProfileId} THEN 0 ELSE 1 END,
              "createdAt" ASC,
              "id" ASC
          ) AS "keepId",
          ROW_NUMBER() OVER (
            PARTITION BY "workspaceId", "fingerprint"
            ORDER BY
              CASE WHEN "profileId" = ${targetProfileId} THEN 0 ELSE 1 END,
              "createdAt" ASC,
              "id" ASC
          ) AS "rank"
        FROM "AdPulseAttributionTouch"
        WHERE "profileId" IN (${Prisma.join(profileIds)})
      )
      SELECT "id" AS "duplicateId", "keepId", "workspaceId"
      FROM ranked_touches
      WHERE "rank" > 1
    `;

    for (const duplicate of duplicateTouches) {
      await tx.$executeRaw`
        UPDATE "SmartLinkPageVisit"
        SET "attributionTouchId" = ${duplicate.keepId}
        WHERE "attributionTouchId" = ${duplicate.duplicateId}
          AND "workspaceId" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        UPDATE "SmartLinkTrackingToken"
        SET "attributionTouchId" = ${duplicate.keepId}
        WHERE "attributionTouchId" = ${duplicate.duplicateId}
          AND "workspaceId" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        UPDATE "Conversation"
        SET "attributionTouchId" = ${duplicate.keepId}
        WHERE "attributionTouchId" = ${duplicate.duplicateId}
          AND "workspaceId" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        UPDATE "AdPulsePurchase"
        SET "attributedTouchId" = ${duplicate.keepId}
        WHERE "attributedTouchId" = ${duplicate.duplicateId}
          AND "workspaceId" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        DELETE FROM "AdPulsePurchaseAttributionCredit" AS duplicate_credit
        USING "AdPulsePurchaseAttributionCredit" AS keep_credit
        WHERE duplicate_credit."touchId" = ${duplicate.duplicateId}
          AND keep_credit."touchId" = ${duplicate.keepId}
          AND duplicate_credit."purchaseId" = keep_credit."purchaseId"
          AND duplicate_credit."workspaceId" = ${duplicate.workspaceId}
          AND keep_credit."workspaceId" = ${duplicate.workspaceId}
          AND duplicate_credit."model" = keep_credit."model"
      `;
      await tx.$executeRaw`
        UPDATE "AdPulsePurchaseAttributionCredit"
        SET "touchId" = ${duplicate.keepId}
        WHERE "touchId" = ${duplicate.duplicateId}
          AND "workspaceId" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        UPDATE "AdPulsePurchaseJourneyStep"
        SET "touchId" = ${duplicate.keepId}
        WHERE "touchId" = ${duplicate.duplicateId}
          AND "workspaceId" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        UPDATE "AdPulseEvent"
        SET "attributionTouchId" = ${duplicate.keepId}
        WHERE "attributionTouchId" = ${duplicate.duplicateId}
          AND "workspaceId" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        UPDATE "attributed_conversions"
        SET "touchpoint_id" = ${duplicate.keepId}
        WHERE "touchpoint_id" = ${duplicate.duplicateId}
          AND "workspace_id" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        UPDATE "attributed_conversion_credits" AS credit
        SET "touchpoint_id" = ${duplicate.keepId}
        FROM "attributed_conversions" AS conversion
        WHERE credit."attributed_conversion_id" = conversion."id"
          AND credit."touchpoint_id" = ${duplicate.duplicateId}
          AND conversion."workspace_id" = ${duplicate.workspaceId}
      `;
      await tx.$executeRaw`
        DELETE FROM "AdPulseAttributionTouch"
        WHERE "id" = ${duplicate.duplicateId}
      `;
    }
  }

  private async recordAttributionTouchTx(tx: EventStoreTransaction, touchInput: AttributionTouchInput, identitySource?: string) {
    const input: AttributionTouchInput = {
      ...touchInput,
      referrer: attributionReferrer(touchInput.referrer),
      landingPath: reportingLandingPath(touchInput.landingPath),
      landingUrl: reportingLandingPath(touchInput.landingUrl),
      rawParams: attributionParams(touchInput.rawParams, storedAttributionQueryKeys),
    };
    const workspaceId = resolveWorkspaceId(input);
    const profile = await this.resolveIdentityProfile(tx, { ...input, identitySource });
    if (!profile) {
      return null;
    }

    const occurredAt = input.occurredAt || new Date();
    const tenantId = normalizeTenantId(input.tenantId);
    const personId = normalizeOptionalText(input.personId, 191);
    const fingerprint = input.dedupeKey
      ? `touch:${scopeTenantValue(tenantId, input.dedupeKey, 255)}`
      : buildTouchFingerprint({ ...input, occurredAt });
    const existingTouch = await tx.adPulseAttributionTouch.findFirst({
      where: {
        workspaceId,
        profileId: profile.id,
        fingerprint,
      },
    });

    if (existingTouch) {
      if (!personId || existingTouch.personId) {
        return existingTouch;
      }

      const updatedTouch = await tx.adPulseAttributionTouch.update({ where: { id: existingTouch.id }, data: { personId } });
      await tx.adPulseEvent.updateMany({
        where: { workspaceId, attributionTouchId: existingTouch.id, personId: null },
        data: { personId },
      });
      return updatedTouch;
    }

    const touchData = {
      profileId: profile.id,
      workspaceId,
      personId,
      userId: profile.userId,
      tenantId,
      sourceApp: input.sourceApp,
      sourceType: input.sourceType,
      sourcePlatform: input.sourcePlatform || null,
      externalSourceId: input.externalSourceId || null,
      fingerprint,
      occurredAt,
      source: normalizeOptionalText(input.source),
      medium: normalizeOptionalText(input.medium),
      campaign: normalizeOptionalText(input.campaign),
      content: normalizeOptionalText(input.content),
      term: normalizeOptionalText(input.term),
      referrer: normalizeOptionalText(input.referrer, 1000),
      landingPath: normalizeOptionalText(input.landingPath, 1000),
      landingUrl: normalizeOptionalText(input.landingUrl, 2000),
      gclid: normalizeOptionalText(input.gclid),
      fbclid: normalizeOptionalText(input.fbclid),
      ttclid: normalizeOptionalText(input.ttclid),
      msclkid: normalizeOptionalText(input.msclkid),
      adId: normalizeOptionalText(input.adId),
      adSetId: normalizeOptionalText(input.adSetId),
      externalCampaignId: normalizeOptionalText(input.externalCampaignId),
      rawParams: toJsonValue(input.rawParams || undefined),
      metadata: toJsonValue(input.metadata || undefined),
    };
    const createResult = await tx.adPulseAttributionTouch.createMany({
      data: [touchData],
      skipDuplicates: true,
    });
    const touch = await tx.adPulseAttributionTouch.findFirst({
      where: {
        workspaceId,
        profileId: profile.id,
        fingerprint,
      },
    });

    if (!touch) {
      throw new Error('Attribution touch could not be loaded after write');
    }

    if (createResult.count === 0) {
      if (!personId || touch.personId) {
        return touch;
      }

      const updatedTouch = await tx.adPulseAttributionTouch.update({ where: { id: touch.id }, data: { personId } });
      await tx.adPulseEvent.updateMany({
        where: { workspaceId, attributionTouchId: touch.id, personId: null },
        data: { personId },
      });
      return updatedTouch;
    }

    await createEventRecord(tx, {
      profileId: profile.id,
      workspaceId,
      personId,
      userId: profile.userId,
      tenantId,
      type: 'attribution_touch',
      domain: 'acquisition',
      sourceApp: input.sourceApp,
      sourcePlatform: input.sourcePlatform || null,
      externalSourceId: input.externalSourceId || null,
      occurredAt,
      dedupeKey: input.dedupeKey ? `event:${scopeTenantValue(tenantId, input.dedupeKey, 255)}:touch` : null,
      metadata: input.metadata || null,
      attributionTouchId: touch.id,
    });

    return touch;
  }

  private async findWeakAttributionTouches(tx: EventStoreTransaction, input: PurchaseInput, profileId: string, lookbackStart: Date) {
    const workspaceId = resolveWorkspaceId(input);
    const tenantId = normalizeTenantId(input.tenantId);
    if (!tenantId) {
      return [];
    }

    const weakConditions = buildWeakPurchaseAttributionTouchConditions(input);
    if (weakConditions.length === 0) {
      return [];
    }

    const touches = await tx.adPulseAttributionTouch.findMany({
      where: {
        workspaceId,
        tenantId,
        profileId: { not: profileId },
        occurredAt: {
          gte: lookbackStart,
          lte: input.occurredAt,
        },
        OR: weakConditions,
      },
      orderBy: {
        occurredAt: 'desc',
      },
      take: 20,
    });

    return touches.map((touch) => ({
      ...touch,
      matchType: 'weak',
      matchConfidence: scoreWeakPurchaseAttributionTouch(touch, input),
    }));
  }

  private purchaseTouchCandidate(input: PurchaseInput, touch: AdPulseAttributionTouch | null): AttributionTouchCandidate | null {
    if (!touch || !input.attributionTouch) {
      return null;
    }

    return {
      id: touch.id,
      profileId: touch.profileId || null,
      occurredAt: touch.occurredAt || input.occurredAt,
      source: touch.source ?? normalizeOptionalText(input.attributionTouch.source),
      medium: touch.medium ?? normalizeOptionalText(input.attributionTouch.medium),
      campaign: touch.campaign ?? normalizeOptionalText(input.attributionTouch.campaign),
      gclid: touch.gclid ?? normalizeOptionalText(input.attributionTouch.gclid),
      fbclid: touch.fbclid ?? normalizeOptionalText(input.attributionTouch.fbclid),
      ttclid: touch.ttclid ?? normalizeOptionalText(input.attributionTouch.ttclid),
      msclkid: touch.msclkid ?? normalizeOptionalText(input.attributionTouch.msclkid),
      adId: touch.adId ?? normalizeOptionalText(input.attributionTouch.adId),
      adSetId: touch.adSetId ?? normalizeOptionalText(input.attributionTouch.adSetId),
      externalCampaignId: touch.externalCampaignId ?? normalizeOptionalText(input.attributionTouch.externalCampaignId),
      rawParams: touch.rawParams || (input.attributionTouch.rawParams as Prisma.JsonValue | undefined) || null,
    };
  }

  private async replacePurchaseJourneySteps(tx: EventStoreTransaction, input: {
    workspaceId: string;
    purchaseId: string;
    purchaseProfileId: string;
    purchaseOccurredAt: Date;
    purchaseEventId?: string | null;
    attribution: {
      touchId: string | null;
      method: string | null;
      confidence: number | null;
    };
    touches: AttributionTouchCandidate[];
    communityEvents: CommunityEventCandidate[];
  }) {
    const matchType = input.attribution.method?.startsWith('weak_') ? 'weak' : input.attribution.touchId ? 'exact' : null;
    const selectedTouch = input.attribution.touchId
      ? input.touches.find((touch) => touch.id === input.attribution.touchId) || null
      : null;
    const selectedCommunityEvent = selectedTouch
      ? input.communityEvents.find((event) => event.attributionTouchId === selectedTouch.id) || null
      : null;
    const steps = [
      selectedTouch ? {
        workspaceId: input.workspaceId,
        purchaseId: input.purchaseId,
        profileId: selectedTouch.profileId || input.purchaseProfileId,
        touchId: selectedTouch.id,
        eventId: null,
        stepType: 'attribution_touch',
        occurredAt: selectedTouch.occurredAt,
        attributionMethod: input.attribution.method,
        matchType,
        confidence: input.attribution.confidence,
        metadata: toJsonValue({
          source: selectedTouch.source || null,
          medium: selectedTouch.medium || null,
          campaign: selectedTouch.campaign || null,
        }),
      } : null,
      selectedCommunityEvent?.id ? {
        workspaceId: input.workspaceId,
        purchaseId: input.purchaseId,
        profileId: selectedCommunityEvent.profileId || input.purchaseProfileId,
        touchId: selectedCommunityEvent.attributionTouchId || null,
        eventId: selectedCommunityEvent.id,
        stepType: 'community_event',
        occurredAt: selectedCommunityEvent.occurredAt,
        attributionMethod: input.attribution.method,
        matchType,
        confidence: input.attribution.confidence,
        metadata: Prisma.JsonNull,
      } : null,
      {
        workspaceId: input.workspaceId,
        purchaseId: input.purchaseId,
        profileId: input.purchaseProfileId,
        touchId: input.attribution.touchId,
        eventId: input.purchaseEventId || null,
        stepType: 'purchase',
        occurredAt: input.purchaseOccurredAt,
        attributionMethod: input.attribution.method,
        matchType,
        confidence: input.attribution.confidence,
        metadata: Prisma.JsonNull,
      },
    ].filter((step): step is NonNullable<typeof step> => Boolean(step));

    await tx.adPulsePurchaseJourneyStep.deleteMany({
      where: { workspaceId: input.workspaceId, purchaseId: input.purchaseId },
    });

    if (steps.length === 0) {
      return;
    }

    await tx.adPulsePurchaseJourneyStep.createMany({
      data: steps.map((step, index) => ({
        ...step,
        sequence: index + 1,
      })),
    });
  }

  private async recordPurchaseTx(tx: EventStoreTransaction, input: PurchaseInput) {
    const workspaceId = resolveWorkspaceId(input);
    const tenantId = normalizeTenantId(input.tenantId);
    const personId = normalizeOptionalText(input.personId, 191);
    const externalId = input.storedExternalId ?? scopeTenantValue(tenantId, input.externalId, 500);
    const dedupeKind = input.purchaseDedupeKind ?? input.purchaseKind;
    let profile = await this.resolveIdentityProfile(tx, input);
    if (!profile) {
      const anonymousProfile = await tx.adPulseIdentityProfile.create({
        data: { workspaceId },
      });
      profile = {
        id: anonymousProfile.id,
        workspaceId,
        userId: anonymousProfile.userId,
      };
    }

    let purchaseTouch: AdPulseAttributionTouch | null = null;
    if (input.attributionTouch) {
      purchaseTouch = await this.recordAttributionTouchTx(tx, {
        tenantId,
        workspaceId,
        personId,
        userId: input.userId,
        email: input.email,
        analyticsAnonymousId: input.analyticsAnonymousId,
        analyticsSessionId: input.analyticsSessionId,
        externalIdentities: [
          ...(input.externalIdentities || []),
          ...(input.attributionTouch.externalIdentities || []),
        ],
        sourceApp: input.sourceApp,
        sourceType: input.attributionTouch.sourceType,
        sourcePlatform: input.sourcePlatform || input.attributionTouch.sourcePlatform || null,
        externalSourceId: externalId,
        occurredAt: input.occurredAt,
        dedupeKey: `purchase-touch:${input.provider}:${dedupeKind}:${externalId}`,
        source: input.attributionTouch.source,
        medium: input.attributionTouch.medium,
        campaign: input.attributionTouch.campaign,
        content: input.attributionTouch.content,
        term: input.attributionTouch.term,
        referrer: input.attributionTouch.referrer,
        landingPath: input.attributionTouch.landingPath,
        landingUrl: input.attributionTouch.landingUrl,
        gclid: input.attributionTouch.gclid,
        fbclid: input.attributionTouch.fbclid,
        ttclid: input.attributionTouch.ttclid,
        msclkid: input.attributionTouch.msclkid,
        adId: input.attributionTouch.adId,
        adSetId: input.attributionTouch.adSetId,
        externalCampaignId: input.attributionTouch.externalCampaignId,
        rawParams: input.attributionTouch.rawParams || null,
        metadata: input.attributionTouch.metadata || null,
      }, input.identitySource);
    }

    const lookbackStart = subtractDays(input.occurredAt, 30);
    const exactAttributionCandidates = await Promise.all([
      tx.adPulseAttributionTouch.findMany({
        where: {
          workspaceId,
          profileId: profile.id,
          occurredAt: {
            gte: lookbackStart,
            lte: input.occurredAt,
          },
        },
        orderBy: {
          occurredAt: 'desc',
        },
      }),
      tx.adPulseEvent.findMany({
        where: {
          workspaceId,
          profileId: profile.id,
          domain: 'community',
          occurredAt: {
            gte: lookbackStart,
            lte: input.occurredAt,
          },
          attributionTouchId: {
            not: null,
          },
        },
        orderBy: {
          occurredAt: 'desc',
        },
      }),
    ]);
    const allExactTouches = exactAttributionCandidates[0] as AttributionTouchCandidate[];
    const purchaseTouchCandidate = this.purchaseTouchCandidate(input, purchaseTouch);
    let touches = purchaseTouch?.id
      ? allExactTouches.filter((touch) => touch.id !== purchaseTouch.id)
      : allExactTouches;
    let communityEvents = exactAttributionCandidates[1] as CommunityEventCandidate[];

    if (touches.length === 0) {
      const weakTouches = await this.findWeakAttributionTouches(tx, input, profile.id, lookbackStart);
      if (weakTouches.length > 0) {
        touches = weakTouches as AttributionTouchCandidate[];
        communityEvents = await tx.adPulseEvent.findMany({
          where: {
            workspaceId,
            tenantId,
            domain: 'community',
            occurredAt: {
              gte: lookbackStart,
              lte: input.occurredAt,
            },
            attributionTouchId: {
              in: weakTouches.map((touch) => touch.id),
            },
          },
          orderBy: {
            occurredAt: 'desc',
          },
        }) as CommunityEventCandidate[];
      }
    }

    if (touches.length === 0 && purchaseTouchCandidate) {
      touches = [purchaseTouchCandidate];
      communityEvents = [];
    }

    const attributionModels = calculatePurchaseAttributionModels({
      purchaseOccurredAt: input.occurredAt,
      touches,
      communityEvents,
      amount: input.amount,
    });
    const attribution = attributionModels.primary;
    const attributionCreditsBackfilledAt = new Date();
    const purchase = await tx.adPulsePurchase.upsert({
      where: input.existingPurchaseId ? { id: input.existingPurchaseId, workspaceId, provider: input.provider } : {
        workspaceId_provider_purchaseKind_externalId: {
          workspaceId,
          provider: input.provider,
          purchaseKind: input.purchaseKind,
          externalId,
        },
      },
      update: {
        purchaseKind: input.purchaseKind,
        profileId: profile.id,
        workspaceId,
        ...(personId ? { personId } : {}),
        userId: profile.userId,
        tenantId,
        amount: input.amount,
        currency: normalizeCurrency(input.currency),
        occurredAt: input.occurredAt,
        email: normalizeEmail(input.email),
        planId: normalizeOptionalText(input.planId),
        productId: normalizeOptionalText(input.productId),
        metadata: toJsonValue(input.metadata || undefined),
        rawPayload: toJsonValue(input.rawPayload || undefined),
        attributedTouchId: attribution.touchId,
        attributionMethod: attribution.method,
        attributionConfidence: attribution.confidence,
        attributedAt: attribution.touchId ? new Date() : null,
        attributionCreditsBackfilledAt,
      },
      create: {
        profileId: profile.id,
        workspaceId,
        personId: personId || null,
        userId: profile.userId,
        tenantId,
        provider: input.provider,
        purchaseKind: input.purchaseKind,
        externalId,
        amount: input.amount,
        currency: normalizeCurrency(input.currency),
        occurredAt: input.occurredAt,
        email: normalizeEmail(input.email),
        planId: normalizeOptionalText(input.planId),
        productId: normalizeOptionalText(input.productId),
        metadata: toJsonValue(input.metadata || undefined),
        rawPayload: toJsonValue(input.rawPayload || undefined),
        attributedTouchId: attribution.touchId,
        attributionMethod: attribution.method,
        attributionConfidence: attribution.confidence,
        attributedAt: attribution.touchId ? new Date() : null,
        attributionCreditsBackfilledAt,
      },
    });

    await tx.adPulsePurchaseAttributionCredit.deleteMany({
      where: { workspaceId, purchaseId: purchase.id },
    });

    if (attributionModels.credits.length > 0) {
      await tx.adPulsePurchaseAttributionCredit.createMany({
        skipDuplicates: true,
        data: attributionModels.credits.map((credit) => ({
          workspaceId,
          purchaseId: purchase.id,
          touchId: credit.touchId,
          communityEventId: credit.communityEventId || null,
          model: credit.model,
          credit: credit.credit,
          revenueCredit: credit.revenueCredit,
          confidence: credit.confidence,
        })),
      });
    }

    const purchaseEvent = await createEventRecord(tx, {
      profileId: profile.id,
      workspaceId,
      personId,
      userId: profile.userId,
      tenantId,
      type: 'purchase_completed',
      domain: 'payment',
      sourceApp: input.sourceApp,
      sourcePlatform: input.sourcePlatform || null,
      externalSourceId: externalId,
      occurredAt: input.occurredAt,
      dedupeKey: `purchase:${input.provider}:${dedupeKind}:${externalId}`,
      metadata: {
        ...(input.metadata || {}),
        rawExternalId: input.externalId,
        tenantId,
        purchaseTouchId: purchaseTouch?.id || null,
        attributionMethod: attribution.method,
        attributionConfidence: attribution.confidence,
      },
      rawPayload: input.rawPayload || null,
      attributionTouchId: attribution.touchId,
      purchaseId: purchase.id,
    });

    await this.replacePurchaseJourneySteps(tx, {
      workspaceId,
      purchaseId: purchase.id,
      purchaseProfileId: profile.id,
      purchaseOccurredAt: input.occurredAt,
      purchaseEventId: purchaseEvent?.id || null,
      attribution,
      touches,
      communityEvents,
    });

    return purchase;
  }

  private rawParamsIdentityValue(rawParams: Record<string, unknown> | null | undefined, key: string) {
    return typeof rawParams?.[key] === 'string' ? normalizeOptionalText(rawParams[key] as string) : null;
  }

  private async recordEventTx(tx: EventStoreTransaction, input: AdPulseEventWriteInput) {
    const workspaceId = resolveWorkspaceId(input);
    const tenantId = normalizeTenantId(input.tenantId);
    const personId = normalizeOptionalText(input.personId, 191);
    const shouldResolveProfile = Boolean(
      input.userId
      || input.email
      || input.analyticsAnonymousId
      || input.analyticsSessionId
      || input.telegramUserId,
    );
    const profile = shouldResolveProfile ? await this.resolveIdentityProfile(tx, input) : null;

    return upsertEventRecord(tx, {
      profileId: profile?.id || null,
      workspaceId,
      personId,
      userId: profile?.userId || normalizeOptionalText(input.userId, 191),
      tenantId,
      type: input.type,
      domain: input.domain,
      sourceApp: input.sourceApp,
      sourcePlatform: input.sourcePlatform || null,
      externalSourceId: input.externalSourceId || null,
      occurredAt: input.occurredAt,
      dedupeKey: input.dedupeKey ? scopeTenantValue(tenantId, input.dedupeKey, 255) : null,
      metadata: input.metadata || null,
      rawPayload: input.rawPayload || null,
      attributionTouchId: input.attributionTouchId || null,
      purchaseId: input.purchaseId || null,
    });
  }

  async recordAttributionTouch(input: AttributionTouchInput) {
    return prisma.$transaction((tx) => this.recordAttributionTouchTx(tx, input));
  }

  async recordEvent(input: AdPulseEventWriteInput) {
    return prisma.$transaction((tx) => this.recordEventTx(tx, input));
  }

  async recordEvents(inputs: AdPulseEventWriteInput[]) {
    return prisma.$transaction(async (tx) => {
      const events: Array<Awaited<ReturnType<typeof upsertEventRecord>>> = [];

      for (const input of inputs) {
        events.push(await this.recordEventTx(tx, input));
      }

      return events;
    }, {
      timeout: BULK_EVENT_WRITE_TRANSACTION_TIMEOUT_MS,
    });
  }

  async recordUserAttributionTouch(input: {
    tenantId?: string | null;
    workspaceId?: string | null;
    userId: string;
    email?: string | null;
    attribution: {
      source: string | null;
      medium: string | null;
      campaign: string | null;
      content: string | null;
      term: string | null;
      referrer: string | null;
      landingPath: string | null;
      landingUrl: string | null;
      gclid: string | null;
      fbclid: string | null;
      ttclid: string | null;
      msclkid: string | null;
      adId: string | null;
      adSetId: string | null;
      externalCampaignId: string | null;
      rawParams?: unknown;
      firstSeenAt?: Date | null;
    };
    sourceType?: string;
  }) {
    return prisma.$transaction((tx) => this.recordAttributionTouchTx(tx, {
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      userId: input.userId,
      email: input.email,
      analyticsAnonymousId: this.rawParamsIdentityValue(
        input.attribution.rawParams && typeof input.attribution.rawParams === 'object' && !Array.isArray(input.attribution.rawParams)
          ? input.attribution.rawParams as Record<string, unknown>
          : null,
        'analytics_anonymous_id',
      ),
      analyticsSessionId: this.rawParamsIdentityValue(
        input.attribution.rawParams && typeof input.attribution.rawParams === 'object' && !Array.isArray(input.attribution.rawParams)
          ? input.attribution.rawParams as Record<string, unknown>
          : null,
        'analytics_session_id',
      ),
      sourceApp: 'express',
      sourceType: input.sourceType || 'user_attribution',
      sourcePlatform: 'web',
      occurredAt: input.attribution.firstSeenAt || new Date(),
      source: input.attribution.source,
      medium: input.attribution.medium,
      campaign: input.attribution.campaign,
      content: input.attribution.content,
      term: input.attribution.term,
      referrer: input.attribution.referrer,
      landingPath: input.attribution.landingPath,
      landingUrl: input.attribution.landingUrl,
      gclid: input.attribution.gclid,
      fbclid: input.attribution.fbclid,
      ttclid: input.attribution.ttclid,
      msclkid: input.attribution.msclkid,
      adId: input.attribution.adId,
      adSetId: input.attribution.adSetId,
      externalCampaignId: input.attribution.externalCampaignId,
      rawParams: input.attribution.rawParams && typeof input.attribution.rawParams === 'object' && !Array.isArray(input.attribution.rawParams)
        ? input.attribution.rawParams as Record<string, unknown>
        : null,
    }));
  }

  async recordCommunityEvent(input: CommunityEventInput, transaction?: EventStoreTransaction) {
    const write = async (tx: EventStoreTransaction) => {
      const workspaceId = resolveWorkspaceId(input);
      const tenantId = normalizeTenantId(input.tenantId);
      const personId = normalizeOptionalText(input.personId, 191);
      const profile = await this.resolveIdentityProfile(tx, input);
      if (!profile) {
        return null;
      }

      const attributionTouch = input.attributionTouch
        ? await this.recordAttributionTouchTx(tx, {
            tenantId: input.tenantId,
            workspaceId,
            personId,
            userId: input.userId,
            email: input.email,
            analyticsAnonymousId: input.analyticsAnonymousId,
            analyticsSessionId: input.analyticsSessionId,
            telegramUserId: input.telegramUserId,
            externalIdentities: input.externalIdentities,
            sourceApp: input.sourceApp,
            sourceType: input.attributionTouch.sourceType,
            sourcePlatform: input.attributionTouch.sourcePlatform || input.sourcePlatform,
            externalSourceId: input.attributionTouch.externalSourceId || input.externalSourceId,
            occurredAt: input.occurredAt,
            dedupeKey: `${input.dedupeKey}:touch`,
            source: input.attributionTouch.source,
            medium: input.attributionTouch.medium,
            campaign: input.attributionTouch.campaign,
            content: input.attributionTouch.content,
            term: input.attributionTouch.term,
            referrer: input.attributionTouch.referrer,
            landingPath: input.attributionTouch.landingPath,
            landingUrl: input.attributionTouch.landingUrl,
            gclid: input.attributionTouch.gclid,
            fbclid: input.attributionTouch.fbclid,
            ttclid: input.attributionTouch.ttclid,
            msclkid: input.attributionTouch.msclkid,
            adId: input.attributionTouch.adId,
            adSetId: input.attributionTouch.adSetId,
            externalCampaignId: input.attributionTouch.externalCampaignId,
            rawParams: input.attributionTouch.rawParams || null,
            metadata: input.attributionTouch.metadata || null,
          })
        : null;

      return createEventRecord(tx, {
        profileId: profile.id,
        workspaceId,
        personId,
        userId: profile.userId,
        tenantId,
        type: input.eventType,
        domain: 'community',
        sourceApp: input.sourceApp,
        sourcePlatform: input.sourcePlatform,
        externalSourceId: input.externalSourceId || null,
        occurredAt: input.occurredAt,
        dedupeKey: scopeTenantValue(tenantId, input.dedupeKey, 255),
        metadata: input.metadata || null,
        rawPayload: input.rawPayload || null,
        attributionTouchId: attributionTouch?.id || null,
      });
    };

    return transaction ? write(transaction) : prisma.$transaction(write);
  }

  async recordPurchase(input: PurchaseInput, tx?: EventStoreTransaction) {
    if (tx) {
      return this.recordPurchaseTx(tx, input);
    }

    return prisma.$transaction((transaction) => this.recordPurchaseTx(transaction, input));
  }

  async linkPurchaseToPerson(workspaceId: string, purchaseId: string, personId: string | null | undefined, tx?: EventStoreTransaction) {
    if (tx) {
      return this.linkPurchaseToPersonTx(tx, workspaceId, purchaseId, personId);
    }

    return prisma.$transaction((transaction) => this.linkPurchaseToPersonTx(transaction, workspaceId, purchaseId, personId));
  }
}

export const adPulseEventStoreService = new AdPulseEventStoreService();
