import type { Prisma } from '../../../generated/prisma/client';
import { MoneyDecimal } from '../money/paymentMoney';
import type { AdPlatformSlug } from '../types';
import type { AttributionModel } from './attributionModels';

export type AttributionInteraction = {
  id: string;
  type: 'click' | 'visit' | 'join' | 'purchase';
  timestamp: Date;
  source: string | null;
  /** The ad platform behind the interaction. A web landing from a Google ad has source "web" and platform "google". */
  adPlatform: AdPlatformSlug | null;
  /** Only set when the touch itself names its ad account. */
  adAccountId: string | null;
  campaignId: string | null;
  adId: string | null;
  touchpointId: string | null;
  /** The person demonstrably followed a tracked link or ad. See docs/attribution-models.md. */
  isClick: boolean;
};

export type AttributionCredit = Pick<AttributionInteraction, 'adPlatform' | 'adAccountId' | 'campaignId' | 'adId' | 'touchpointId'> & {
  position: number;
  source: string;
  touchTime: Date | null;
  share: string;
  revenueAmount: string;
};

type MoneyInput = Prisma.Decimal | number | string;

const SHARE_DECIMALS = 12;
export const PURCHASE_AMOUNT_DECIMALS = 9;

const typePrecedence: Record<AttributionInteraction['type'], number> = { purchase: 0, visit: 1, click: 2, join: 3 };

/**
 * Orders interactions and merges the pair that the event store writes for one community event: the touch
 * and the event share a touchpoint and a timestamp. Without this, linear would count the person twice.
 */
export function mergeInteractions(interactions: AttributionInteraction[]) {
  const byKey = new Map<string, AttributionInteraction>();
  [...interactions]
    .sort((left, right) => left.timestamp.getTime() - right.timestamp.getTime() || (left.id < right.id ? -1 : 1))
    .forEach((interaction) => {
      const key = interaction.touchpointId
        ? `${interaction.touchpointId}|${interaction.timestamp.getTime()}`
        : interaction.id;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, interaction);
        return;
      }
      const [primary, other] = typePrecedence[interaction.type] > typePrecedence[existing.type]
        ? [interaction, existing]
        : [existing, interaction];
      byKey.set(key, {
        ...primary,
        adPlatform: primary.adPlatform || other.adPlatform,
        adAccountId: primary.adAccountId || other.adAccountId,
        campaignId: primary.campaignId || other.campaignId,
        adId: primary.adId || other.adId,
        isClick: primary.isClick || other.isClick,
      });
    });
  return [...byKey.values()];
}

/** The interactions that share one conversion, oldest first. An empty list means the conversion stays unassigned. */
export function selectInteractions(model: AttributionModel, interactions: AttributionInteraction[]): AttributionInteraction[] {
  const last = (candidates: AttributionInteraction[]) => candidates.slice(-1);
  const clicks = interactions.filter((interaction) => interaction.isClick);

  switch (model) {
    case 'first_touch':
      return interactions.slice(0, 1);
    case 'last_touch':
      return last(interactions);
    case 'linear':
      return interactions;
    case 'community_aware': {
      const joins = interactions.filter((interaction) => interaction.type === 'join');
      return last(joins.length > 0 ? joins : clicks);
    }
    case 'last_click':
      return last(clicks);
  }
}

/**
 * Splits an amount by weight. Each part is the difference between two rounded running totals, so the parts
 * always add up to the amount exactly and none is off by more than one unit.
 */
export function splitAmount(amount: MoneyInput, weights: MoneyInput[], decimals: number): Prisma.Decimal[] {
  const total = new MoneyDecimal(amount);
  const totalWeight = weights.reduce<Prisma.Decimal>((sum, weight) => sum.plus(weight), new MoneyDecimal(0));
  let runningWeight: Prisma.Decimal = new MoneyDecimal(0);
  let allocated: Prisma.Decimal = new MoneyDecimal(0);

  return weights.map((weight, index) => {
    runningWeight = runningWeight.plus(weight);
    const upTo = index === weights.length - 1
      ? total
      : totalWeight.isZero()
        ? new MoneyDecimal(0)
        : total.times(runningWeight).div(totalWeight).toDecimalPlaces(decimals);
    const part = upTo.minus(allocated);
    allocated = upTo;
    return part;
  });
}

export function buildAttributionCredits(interactions: AttributionInteraction[], revenueAmount: MoneyInput): AttributionCredit[] {
  if (interactions.length === 0) {
    return [{
      position: 0, source: 'direct', adPlatform: null, adAccountId: null, campaignId: null, adId: null,
      touchpointId: null, touchTime: null, share: '1', revenueAmount: new MoneyDecimal(revenueAmount).toDecimalPlaces(PURCHASE_AMOUNT_DECIMALS).toFixed(),
    }];
  }

  const weights = interactions.map(() => 1);
  const shares = splitAmount(1, weights, SHARE_DECIMALS);
  const amounts = splitAmount(new MoneyDecimal(revenueAmount).toDecimalPlaces(PURCHASE_AMOUNT_DECIMALS), weights, PURCHASE_AMOUNT_DECIMALS);
  return interactions.map((interaction, position) => ({
    position,
    source: interaction.source || 'direct',
    adPlatform: interaction.adPlatform,
    adAccountId: interaction.adAccountId,
    campaignId: interaction.campaignId,
    adId: interaction.adId,
    touchpointId: interaction.touchpointId,
    touchTime: interaction.timestamp,
    share: (shares[position] as Prisma.Decimal).toFixed(),
    revenueAmount: (amounts[position] as Prisma.Decimal).toFixed(),
  }));
}

/** Preserves fractional credit through report aggregation. */
export function splitConvertedAmount(amount: Prisma.Decimal, shares: MoneyInput[]) {
  const totalShare = shares.reduce<Prisma.Decimal>((sum, share) => sum.plus(share), new MoneyDecimal(0));
  let allocated: Prisma.Decimal = new MoneyDecimal(0);
  return shares.map((share, index) => {
    const part = index === shares.length - 1
      ? amount.minus(allocated)
      : totalShare.isZero() ? new MoneyDecimal(0) : amount.times(share).div(totalShare);
    allocated = allocated.plus(part);
    return part;
  });
}
