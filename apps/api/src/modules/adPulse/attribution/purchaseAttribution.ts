import type { Prisma } from '../../../generated/prisma/client';
import { MoneyDecimal, readMoney } from '../money/paymentMoney';

type TouchCandidate = {
  id: string;
  occurredAt: Date | string;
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
  matchType?: string | null;
  matchConfidence?: number | null;
};

type CommunityEventCandidate = {
  id?: string | null;
  occurredAt: Date | string;
  attributionTouchId?: string | null;
};

export const purchaseAttributionModels = ['community_aware', 'first_touch', 'last_touch', 'linear'] as const;

export type PurchaseAttributionModel = (typeof purchaseAttributionModels)[number];

export type PurchaseAttributionResult = {
  touchId: string | null;
  method: string | null;
  confidence: number | null;
};

export type PurchaseAttributionCredit = {
  model: PurchaseAttributionModel;
  touchId: string;
  communityEventId?: string | null;
  credit: number;
  revenueCredit: Prisma.Decimal;
  confidence: number;
};

export type PurchaseAttributionModelResult = PurchaseAttributionResult & {
  credits: PurchaseAttributionCredit[];
};

export type PurchaseAttributionModelSet = {
  primary: PurchaseAttributionResult;
  models: Record<PurchaseAttributionModel, PurchaseAttributionModelResult>;
  credits: PurchaseAttributionCredit[];
};

const DEFAULT_LOOKBACK_DAYS = 30;

function toDate(value: Date | string) {
  return value instanceof Date ? value : new Date(value);
}

function isWithinLookback(value: Date, purchaseOccurredAt: Date, lookbackDays: number) {
  const differenceMs = purchaseOccurredAt.getTime() - value.getTime();
  return differenceMs >= 0 && differenceMs <= lookbackDays * 24 * 60 * 60 * 1000;
}

function touchConfidence(touch: TouchCandidate) {
  if (typeof touch.matchConfidence === 'number' && Number.isFinite(touch.matchConfidence)) {
    return Math.max(0, Math.min(0.98, touch.matchConfidence));
  }

  let confidence = 0.45;

  if (touch.gclid || touch.fbclid || touch.ttclid || touch.msclkid) {
    confidence = 0.9;
  } else if (touch.adId || touch.adSetId || touch.externalCampaignId) {
    confidence = 0.78;
  } else if (touch.source || touch.medium || touch.campaign) {
    confidence = 0.62;
  }

  return confidence;
}

function touchMethod(touch: TouchCandidate, method: string) {
  return touch.matchType === 'weak' ? `weak_${method}` : method;
}

function compareTouches(left: TouchCandidate, right: TouchCandidate) {
  const leftDate = toDate(left.occurredAt).getTime();
  const rightDate = toDate(right.occurredAt).getTime();
  if (leftDate !== rightDate) {
    return rightDate - leftDate;
  }

  return touchConfidence(right) - touchConfidence(left);
}

function compareTouchesAscending(left: TouchCandidate, right: TouchCandidate) {
  const leftDate = toDate(left.occurredAt).getTime();
  const rightDate = toDate(right.occurredAt).getTime();
  if (leftDate !== rightDate) {
    return leftDate - rightDate;
  }

  return touchConfidence(right) - touchConfidence(left);
}

function buildSingleTouchResult(
  model: PurchaseAttributionModel,
  touch: TouchCandidate | null,
  method: string | null,
  amount: Prisma.Decimal,
  confidenceBoost = 0,
  communityEventId?: string | null,
): PurchaseAttributionModelResult {
  if (!touch) {
    return {
      touchId: null,
      method: null,
      confidence: null,
      credits: [],
    };
  }

  const confidence = Math.round(Math.min(0.98, touchConfidence(touch) + confidenceBoost) * 100) / 100;
  const credit: PurchaseAttributionCredit = {
    model,
    touchId: touch.id,
    credit: 1,
    revenueCredit: amount,
    confidence,
  };

  if (communityEventId) {
    credit.communityEventId = communityEventId;
  }

  return {
    touchId: touch.id,
    method,
    confidence,
    credits: [credit],
  };
}

function buildLinearResult(touches: TouchCandidate[], amount: Prisma.Decimal): PurchaseAttributionModelResult {
  if (touches.length === 0) {
    return {
      touchId: null,
      method: null,
      confidence: null,
      credits: [],
    };
  }

  const credit = 1 / touches.length;
  const baseCredit = amount.div(touches.length).toDecimalPlaces(9, MoneyDecimal.ROUND_DOWN);
  const credits = touches
    .slice()
    .sort(compareTouchesAscending)
    .map((touch, index) => ({
      model: 'linear' as const,
      touchId: touch.id,
      credit,
      revenueCredit: index === touches.length - 1 ? amount.minus(baseCredit.times(index)) : baseCredit,
      confidence: touchConfidence(touch),
    }));
  const averageConfidence = credits.reduce((sum, item) => sum + item.confidence, 0) / credits.length;

  return {
    touchId: null,
    method: 'linear',
    confidence: Math.round(averageConfidence * 100) / 100,
    credits,
  };
}

function selectCommunityAwareTouch(input: {
  eligibleTouches: TouchCandidate[];
  communityEvents?: CommunityEventCandidate[];
  purchaseOccurredAt: Date;
  lookbackDays: number;
}) {
  const touchById = new Map(input.eligibleTouches.map((touch) => [touch.id, touch]));
  const eligibleCommunityEvents = (input.communityEvents || [])
    .filter((event) => isWithinLookback(toDate(event.occurredAt), input.purchaseOccurredAt, input.lookbackDays))
    .filter((event) => event.attributionTouchId && touchById.has(event.attributionTouchId))
    .sort((left, right) => toDate(right.occurredAt).getTime() - toDate(left.occurredAt).getTime());

  const latestCommunityEvent = eligibleCommunityEvents[0];
  if (latestCommunityEvent?.attributionTouchId) {
    const matchedTouch = touchById.get(latestCommunityEvent.attributionTouchId);
    if (matchedTouch) {
      return {
        touch: matchedTouch,
        method: touchMethod(matchedTouch, 'community_touch'),
        confidenceBoost: 0.08,
        communityEventId: latestCommunityEvent.id || null,
      };
    }
  }

  const directTouch = input.eligibleTouches[0] || null;
  return {
    touch: directTouch,
    method: directTouch ? touchMethod(directTouch, 'direct_touch') : null,
    confidenceBoost: 0,
    communityEventId: null,
  };
}

export function calculatePurchaseAttributionModels(input: {
  purchaseOccurredAt: Date | string;
  touches: TouchCandidate[];
  communityEvents?: CommunityEventCandidate[];
  lookbackDays?: number;
  amount?: number | Prisma.Decimal;
}): PurchaseAttributionModelSet {
  const purchaseOccurredAt = toDate(input.purchaseOccurredAt);
  const lookbackDays = input.lookbackDays || DEFAULT_LOOKBACK_DAYS;
  const amount = (readMoney(input.amount) ?? new MoneyDecimal(0)).toDecimalPlaces(9);
  const eligibleTouches = input.touches
    .filter((touch) => isWithinLookback(toDate(touch.occurredAt), purchaseOccurredAt, lookbackDays))
    .sort(compareTouches);
  const chronologicalTouches = eligibleTouches.slice().sort(compareTouchesAscending);
  const communityAware = selectCommunityAwareTouch({
    eligibleTouches,
    communityEvents: input.communityEvents,
    purchaseOccurredAt,
    lookbackDays,
  });
  const models: Record<PurchaseAttributionModel, PurchaseAttributionModelResult> = {
    community_aware: buildSingleTouchResult(
      'community_aware',
      communityAware.touch,
      communityAware.method,
      amount,
      communityAware.confidenceBoost,
      communityAware.communityEventId,
    ),
    first_touch: buildSingleTouchResult('first_touch', chronologicalTouches[0] || null, chronologicalTouches[0] ? 'first_touch' : null, amount),
    last_touch: buildSingleTouchResult('last_touch', eligibleTouches[0] || null, eligibleTouches[0] ? 'last_touch' : null, amount),
    linear: buildLinearResult(chronologicalTouches, amount),
  };

  return {
    primary: {
      touchId: models.community_aware.touchId,
      method: models.community_aware.method,
      confidence: models.community_aware.confidence,
    },
    models,
    credits: purchaseAttributionModels.flatMap((model) => models[model].credits),
  };
}

export function selectPurchaseAttribution(input: {
  purchaseOccurredAt: Date | string;
  touches: TouchCandidate[];
  communityEvents?: CommunityEventCandidate[];
  lookbackDays?: number;
}): PurchaseAttributionResult {
  return calculatePurchaseAttributionModels(input).primary;
}
