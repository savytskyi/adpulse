import type { Prisma, PrismaClient } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { calculatePurchaseAttributionModels } from './purchaseAttribution';
import {
  buildWeakPurchaseAttributionTouchConditions,
  scoreWeakPurchaseAttributionTouch,
} from './purchaseAttributionMatching';

type BackfillOptions = {
  purchaseId?: string;
  workspaceId?: string;
  limit?: number;
  force?: boolean;
  signal?: AbortSignal;
};

type BackfillSummary = {
  processedPurchases: number;
  backfilledPurchases: number;
  skippedPurchases: number;
  deletedCredits: number;
  createdCredits: number;
  remainingPurchases: number;
};

const LOOKBACK_DAYS = 30;

function subtractDays(value: Date, days: number) {
  return new Date(value.getTime() - days * 24 * 60 * 60 * 1000);
}

function isPurchaseCheckoutTouch(
  touch: { sourceType?: string | null; externalSourceId?: string | null },
  purchase: { externalId: string },
) {
  return touch.sourceType === 'checkout_context' && touch.externalSourceId === purchase.externalId;
}

export class PurchaseAttributionBackfillService {
  constructor(private readonly db: PrismaClient = prisma) {}

  async countRemaining(options: Pick<BackfillOptions, 'purchaseId' | 'workspaceId'> = {}) {
    return this.db.adPulsePurchase.count({
      where: { id: options.purchaseId, workspaceId: options.workspaceId, attributionCreditsBackfilledAt: null },
    });
  }

  async backfillPurchaseAttributionCredits(options: BackfillOptions = {}): Promise<BackfillSummary> {
    if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit < 1)) {
      throw new Error('Backfill limit must be a positive integer');
    }
    const summary: BackfillSummary = {
      processedPurchases: 0,
      backfilledPurchases: 0,
      skippedPurchases: 0,
      deletedCredits: 0,
      createdCredits: 0,
      remainingPurchases: 0,
    };
    const where = {
      id: options.purchaseId,
      workspaceId: options.workspaceId,
      ...(options.force ? {} : { attributionCreditsBackfilledAt: null }),
    };
    let cursor: string | undefined;
    while (options.limit === undefined || summary.processedPurchases < options.limit) {
      options.signal?.throwIfAborted();
      const take = Math.min(250, options.limit === undefined ? 250 : options.limit - summary.processedPurchases);
      const batch = await this.db.adPulsePurchase.findMany({
        where,
        select: { id: true },
        orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take,
      });
      if (!batch.length) break;

      for (const { id } of batch) {
        options.signal?.throwIfAborted();
        const result = await this.db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "AdPulsePurchase" WHERE id = ${id} FOR NO KEY UPDATE`;
          const purchase = await tx.adPulsePurchase.findFirst({ where: { ...where, id } });
          if (!purchase?.workspaceId) return null;
          return this.rebuildCredits(tx, purchase);
        });
        summary.processedPurchases += 1;
        summary.deletedCredits += result?.deleted ?? 0;
        summary.createdCredits += result?.created ?? 0;
        if (result?.created) summary.backfilledPurchases += 1;
        else summary.skippedPurchases += 1;
      }
      if (batch.length < take) break;
      cursor = batch.at(-1)?.id;
    }

    summary.remainingPurchases = await this.countRemaining(options);
    return summary;
  }

  private async rebuildCredits(tx: Prisma.TransactionClient, purchase: Prisma.AdPulsePurchaseGetPayload<object>) {
    const lookbackStart = subtractDays(purchase.occurredAt, LOOKBACK_DAYS);
    const [exactTouches, exactCommunityEvents] = await Promise.all([
      tx.adPulseAttributionTouch.findMany({
        where: {
          workspaceId: purchase.workspaceId,
          profileId: purchase.profileId,
          occurredAt: {
            gte: lookbackStart,
            lte: purchase.occurredAt,
          },
        },
        orderBy: { occurredAt: 'desc' },
      }),
      tx.adPulseEvent.findMany({
        where: {
          workspaceId: purchase.workspaceId,
          profileId: purchase.profileId,
          domain: 'community',
          occurredAt: {
            gte: lookbackStart,
            lte: purchase.occurredAt,
          },
          attributionTouchId: {
            not: null,
          },
        },
        orderBy: { occurredAt: 'desc' },
      }),
    ]);
    const purchaseCheckoutTouch = exactTouches.find((touch) => isPurchaseCheckoutTouch(touch, purchase)) || null;
    let touches = purchaseCheckoutTouch
      ? exactTouches.filter((touch) => touch.id !== purchaseCheckoutTouch.id)
      : exactTouches;
    let communityEvents = exactCommunityEvents;

    if (touches.length === 0 && purchase.tenantId) {
      const weakConditions = buildWeakPurchaseAttributionTouchConditions(purchase);

      if (weakConditions.length > 0) {
        const weakTouches = await tx.adPulseAttributionTouch.findMany({
          where: {
            workspaceId: purchase.workspaceId,
            tenantId: purchase.tenantId,
            profileId: { not: purchase.profileId },
            occurredAt: {
              gte: lookbackStart,
              lte: purchase.occurredAt,
            },
            OR: weakConditions,
          },
          orderBy: { occurredAt: 'desc' },
          take: 20,
        });

        if (weakTouches.length > 0) {
          touches = weakTouches.map((touch) => ({
            ...touch,
            matchType: 'weak',
            matchConfidence: scoreWeakPurchaseAttributionTouch(touch, purchase),
          }));
          communityEvents = await tx.adPulseEvent.findMany({
            where: {
              workspaceId: purchase.workspaceId,
              tenantId: purchase.tenantId,
              domain: 'community',
              occurredAt: {
                gte: lookbackStart,
                lte: purchase.occurredAt,
              },
              attributionTouchId: {
                in: weakTouches.map((touch) => touch.id),
              },
            },
            orderBy: { occurredAt: 'desc' },
          });
        }
      }
    }

    if (touches.length === 0 && purchaseCheckoutTouch) {
      touches = [purchaseCheckoutTouch];
      communityEvents = [];
    }

    const attributionModels = calculatePurchaseAttributionModels({
      purchaseOccurredAt: purchase.occurredAt,
      touches,
      communityEvents,
      amount: purchase.amount,
    });
    const attributionCreditsBackfilledAt = new Date();
    await tx.adPulsePurchase.update({
      where: { id: purchase.id },
      data: {
        attributedTouchId: attributionModels.primary.touchId,
        attributionMethod: attributionModels.primary.method,
        attributionConfidence: attributionModels.primary.confidence,
        attributedAt: attributionModels.primary.touchId ? attributionCreditsBackfilledAt : null,
        attributionCreditsBackfilledAt,
      },
    });
    const deleted = await tx.adPulsePurchaseAttributionCredit.deleteMany({
      where: { workspaceId: purchase.workspaceId, purchaseId: purchase.id },
    });

    if (attributionModels.credits.length === 0) {
      return { deleted: deleted.count, created: 0 };
    }

    const created = await tx.adPulsePurchaseAttributionCredit.createMany({
      skipDuplicates: true,
      data: attributionModels.credits.map((credit) => ({
        workspaceId: purchase.workspaceId,
        purchaseId: purchase.id,
        touchId: credit.touchId,
        communityEventId: credit.communityEventId || null,
        model: credit.model,
        credit: credit.credit,
        revenueCredit: credit.revenueCredit,
        confidence: credit.confidence,
      })),
    });

    return { deleted: deleted.count, created: created.count };
  }
}
