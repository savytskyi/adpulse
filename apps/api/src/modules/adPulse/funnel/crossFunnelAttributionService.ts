import { hasSyntheticSource, isSyntheticReportingEnabled } from '../syntheticData/syntheticData';
import { reportingTimestampFilter } from '../reportContract/reportCalendar';
import type { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { buildFxRateLookupKey, FxRateService, type FxRateLookup } from '../money/fxRateService';
import { normalizeEmail, normalizePhone, normalizeProvider } from '../events/identityResolutionService';
import type { AudienceSourceMetadata } from '../socialAudienceTypes';
import { paymentProviderSlugToDb, type PaymentProviderSlug } from '../payments/paymentTypes';
import type { MissingFxRateWarningInput } from '../reportContract/reportDataWarnings';
import type { CrossFunnelConfidenceLabel, CrossFunnelSummary, PaymentIdentityMatch, PaymentIdentityMatchReason } from './crossFunnelTypes';
import { convertPaymentAmount, MoneyDecimal } from '../money/paymentMoney';
import { getTenantUserId, getTenantWorkspaceId, type AdPulseTenantScope } from '../workspace/workspaceTenant';

type DateRange = {
  start: string;
  end: string;
};

type MoneyRow = {
  amount: number | Prisma.Decimal;
  currency: string;
  occurredAt: Date;
};

type MembershipRow = {
  personId: string;
  joinedAt: Date | null;
  leftAt: Date | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  clickId?: string | null;
  sessionId?: string | null;
  rawPayload: unknown;
  audienceSource?: {
    provider: string;
    externalSourceId: string | null;
  } | null;
};

type PaymentRow = MoneyRow & {
  id: string;
  personId: string | null;
  provider: string;
  externalPaymentId: string;
  externalCustomerId: string | null;
  customerEmail: string | null;
  metadata: unknown;
  rawPayload: unknown;
};

type RefundRow = MoneyRow & {
  id: string;
  paymentRecordId: string | null;
  personId: string | null;
  provider: string;
  externalPaymentId: string | null;
  metadata: unknown;
  rawPayload: unknown;
};

type PurchaseRow = MoneyRow & {
  attributionMethod: string | null;
  attributionConfidence: number | null;
  metadata: unknown;
  rawPayload: unknown;
};

const millisecondsPerDay = 24 * 60 * 60 * 1000;

type IdentityLookup = {
  emailToPersonIds: Map<string, Set<string>>;
  phoneToPersonIds: Map<string, Set<string>>;
  providerIdentityToPersonIds: Map<string, Set<string>>;
};

type PaymentIdentityHints = {
  email: string | null;
  phone: string | null;
  customerId: string | null;
  platformUserId: string | null;
  orderMetadataValues: string[];
  clickId: string | null;
  sessionId: string | null;
};



function normalizeCurrencyCode(value: string) {
  return value.trim().toUpperCase();
}

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round((Number.isFinite(value) ? value : 0) * multiplier) / multiplier;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function cleanText(value: unknown, maxLength = 500) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const normalized = String(value).trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function readNestedText(record: Record<string, unknown> | null, path: string) {
  if (!record) {
    return null;
  }

  const parts = path.split('.');
  let current: unknown = record;
  for (const part of parts) {
    const currentRecord = readRecord(current);
    if (!currentRecord) {
      return null;
    }
    current = currentRecord[part];
  }

  return cleanText(current);
}

function readTextFromRecords(records: unknown[], keys: string[]) {
  for (const record of records) {
    const normalizedRecord = readRecord(record);
    if (!normalizedRecord) {
      continue;
    }

    for (const key of keys) {
      const value = key.includes('.') ? readNestedText(normalizedRecord, key) : cleanText(normalizedRecord[key]);
      if (value) {
        return value;
      }
    }
  }

  return null;
}

function uniqueText(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.map((value) => cleanText(value)).filter((value): value is string => Boolean(value))));
}

function providerIdentityKey(provider: string, value: string) {
  return `${normalizeProvider(provider)}:${value}`;
}

function addLookupValue(target: Map<string, Set<string>>, key: string | null, personId: string) {
  if (!key) {
    return;
  }

  const current = target.get(key) || new Set<string>();
  current.add(personId);
  target.set(key, current);
}

function mergePersonIds(target: Map<string, Set<PaymentIdentityMatchReason>>, personIds: Set<string> | undefined, reason: PaymentIdentityMatchReason) {
  personIds?.forEach((personId) => {
    const current = target.get(personId) || new Set<PaymentIdentityMatchReason>();
    current.add(reason);
    target.set(personId, current);
  });
}

function readPaymentIdentityHints(payment: Pick<PaymentRow, 'customerEmail' | 'externalCustomerId' | 'externalPaymentId' | 'metadata' | 'rawPayload'>): PaymentIdentityHints {
  const records = [payment.metadata, payment.rawPayload];
  const orderReference = readTextFromRecords(records, ['orderReference', 'order_reference', 'order.id', 'orderId', 'order_id', 'invoiceId', 'invoice_id']);
  const customerId = cleanText(payment.externalCustomerId)
    || readTextFromRecords(records, ['customerId', 'customer_id', 'externalCustomerId', 'external_customer_id', 'customer.id']);
  const platformUserId = readTextFromRecords(records, ['platformUserId', 'platform_user_id', 'providerUserId', 'provider_user_id', 'appAccountToken', 'app_account_token']);

  return {
    email: normalizeEmail(payment.customerEmail) || normalizeEmail(readTextFromRecords(records, ['email', 'customerEmail', 'customer_email', 'customer.email'])),
    phone: normalizePhone(readTextFromRecords(records, ['phone', 'customerPhone', 'customer_phone', 'phoneNumber', 'phone_number', 'customer.phone'])),
    customerId,
    platformUserId,
    orderMetadataValues: uniqueText([payment.externalPaymentId, orderReference]),
    clickId: readTextFromRecords(records, ['clickId', 'click_id', 'adpulse_click_id', 'gclid', 'fbclid', 'ttclid', 'msclkid']),
    sessionId: readTextFromRecords(records, ['sessionId', 'session_id', 'analyticsSessionId', 'analytics_session_id']),
  };
}

async function buildIdentityLookup(projectId: string, workspaceId: string, payments: PaymentRow[]): Promise<IdentityLookup> {
  const hints = payments.map(readPaymentIdentityHints);
  const emails = uniqueText(hints.map((hint) => hint.email));
  const phones = uniqueText(hints.map((hint) => hint.phone));
  const providerValues = uniqueText(hints.flatMap((hint) => [hint.customerId, hint.platformUserId, ...hint.orderMetadataValues]));
  const identityOr: Prisma.PersonIdentityWhereInput[] = [];
  const personOr: Prisma.PersonWhereInput[] = [];

  if (emails.length > 0) {
    identityOr.push({ projectId, workspaceId, normalizedEmail: { in: emails } });
    personOr.push({ normalizedEmail: { in: emails } });
  }
  if (phones.length > 0) {
    identityOr.push({ projectId, workspaceId, normalizedPhone: { in: phones } });
    personOr.push({ normalizedPhone: { in: phones } });
  }
  if (providerValues.length > 0) {
    identityOr.push({ projectId, workspaceId, providerUserId: { in: providerValues } });
    identityOr.push({ projectId, workspaceId, externalId: { in: providerValues } });
  }

  const [identities, people] = await Promise.all([
    identityOr.length > 0
      ? prisma.personIdentity.findMany({
          where: { OR: identityOr },
          select: {
            personId: true,
            provider: true,
            providerUserId: true,
            externalId: true,
            normalizedEmail: true,
            normalizedPhone: true,
          },
        })
      : Promise.resolve([]),
    personOr.length > 0
      ? prisma.person.findMany({
          where: {
            projectId,
            workspaceId,
            deletedAt: null,
            OR: personOr,
          },
          select: {
            id: true,
            normalizedEmail: true,
            normalizedPhone: true,
          },
        })
      : Promise.resolve([]),
  ]);
  const lookup: IdentityLookup = {
    emailToPersonIds: new Map(),
    phoneToPersonIds: new Map(),
    providerIdentityToPersonIds: new Map(),
  };

  identities.forEach((identity) => {
    addLookupValue(lookup.emailToPersonIds, identity.normalizedEmail, identity.personId);
    addLookupValue(lookup.phoneToPersonIds, identity.normalizedPhone, identity.personId);
    if (identity.providerUserId) {
      addLookupValue(lookup.providerIdentityToPersonIds, providerIdentityKey(identity.provider, identity.providerUserId), identity.personId);
    }
    if (identity.externalId) {
      addLookupValue(lookup.providerIdentityToPersonIds, providerIdentityKey(identity.provider, identity.externalId), identity.personId);
    }
  });
  people.forEach((person) => {
    addLookupValue(lookup.emailToPersonIds, person.normalizedEmail, person.id);
    addLookupValue(lookup.phoneToPersonIds, person.normalizedPhone, person.id);
  });

  return lookup;
}

export function isMockLikeCrossFunnelData(value: unknown) {
  return hasSyntheticSource(value);
}

function isMockLikeRow(row: { metadata?: unknown; rawPayload?: unknown; sourceApp?: string | null }) {
  return row.sourceApp === 'seed_mock_data'
    || isMockLikeCrossFunnelData(row.metadata)
    || isMockLikeCrossFunnelData(row.rawPayload);
}

export function labelAttributionConfidence(input: { confidence?: number | null; method?: string | null }): CrossFunnelConfidenceLabel {
  if (input.method?.startsWith('weak_')) {
    return 'directional';
  }

  if (typeof input.confidence !== 'number' || !Number.isFinite(input.confidence) || input.confidence <= 0) {
    return 'unknown';
  }

  return input.confidence >= 0.75 ? 'probable' : 'directional';
}

export function resolveCrossFunnelConfidence(input: {
  directPaymentCount: number;
  probableAttributedPaymentCount: number;
  probablePaymentIdentityMatchCount?: number;
  audienceMemberCount: number;
  blendedPaymentCount: number;
}): CrossFunnelConfidenceLabel {
  if (input.directPaymentCount > 0) {
    return 'direct';
  }

  if ((input.probablePaymentIdentityMatchCount || 0) > 0) {
    return 'probable';
  }

  if (input.audienceMemberCount > 0 && input.blendedPaymentCount > 0) {
    return 'directional';
  }

  return 'unknown';
}

function buildAudienceSourceWhere(selectedAudienceSources: AudienceSourceMetadata[] | undefined) {
  if (!selectedAudienceSources || selectedAudienceSources.length === 0) {
    return undefined;
  }

  return {
    OR: selectedAudienceSources.map((source) => ({
      provider: source.provider,
      externalSourceId: source.sourceId,
    })),
  };
}

async function convertMoneyRows<T extends MoneyRow>(items: T[], targetCurrency: string, fxRateService: Pick<FxRateService, 'getRates'>) {
  const normalizedTargetCurrency = normalizeCurrencyCode(targetCurrency);
  const lookups: FxRateLookup[] = items.map((item) => ({
    date: item.occurredAt.toISOString().slice(0, 10),
    baseCurrency: normalizeCurrencyCode(item.currency),
    quoteCurrency: normalizedTargetCurrency,
  }));
  // Both callers are live views. They warn about the rows that are left out.
  const rates = await fxRateService.getRates(lookups, { allowMissing: true, allowOutage: true });

  const missing: MissingFxRateWarningInput[] = [];
  const converted = items.flatMap((item) => {
    const lookup = {
      date: item.occurredAt.toISOString().slice(0, 10),
      baseCurrency: normalizeCurrencyCode(item.currency),
      quoteCurrency: normalizedTargetCurrency,
    };
    const rate = lookup.baseCurrency === lookup.quoteCurrency ? 1 : rates.get(buildFxRateLookupKey(lookup));
    if (!rate || !Number.isFinite(rate)) {
      missing.push({ date: lookup.date, sourceCurrency: lookup.baseCurrency, targetCurrency: normalizedTargetCurrency });
      return [];
    }
    return [{ ...item, convertedAmount: convertPaymentAmount(item.amount, rate) }];
  });
  return { converted, missing };
}

function findMatchingMembershipByPersonId(personId: string | null | undefined, occurredAt: Date, membershipsByPersonId: Map<string, MembershipRow[]>) {
  if (!personId) {
    return null;
  }

  const memberships = membershipsByPersonId.get(personId) || [];
  return memberships
    .filter((membership) => !membership.joinedAt || membership.joinedAt.getTime() <= occurredAt.getTime())
    .sort((left, right) => (left.joinedAt?.getTime() || 0) - (right.joinedAt?.getTime() || 0))[0]
    || null;
}

function findAttributionMembership(payment: PaymentRow, memberships: MembershipRow[]) {
  const hints = readPaymentIdentityHints(payment);
  if (!hints.clickId && !hints.sessionId) {
    return null;
  }

  return memberships.find((membership) => {
    if (membership.joinedAt && membership.joinedAt.getTime() > payment.occurredAt.getTime()) {
      return false;
    }

    return Boolean(
      hints.clickId && membership.clickId === hints.clickId
      || hints.sessionId && membership.sessionId === hints.sessionId,
    );
  }) || null;
}

function findUniqueMatchingPersonId(input: {
  candidates: Map<string, Set<PaymentIdentityMatchReason>>;
  membershipsByPersonId: Map<string, MembershipRow[]>;
  occurredAt: Date;
  reason: PaymentIdentityMatchReason;
}) {
  const matchingPersonIds = Array.from(input.candidates.entries())
    .filter(([, reasons]) => reasons.has(input.reason))
    .map(([personId]) => personId)
    .filter((personId) => findMatchingMembershipByPersonId(personId, input.occurredAt, input.membershipsByPersonId));

  return matchingPersonIds.length === 1 ? matchingPersonIds[0] : null;
}

function resolvePaymentIdentityMatch(payment: PaymentRow, input: {
  identityLookup: IdentityLookup;
  memberships: MembershipRow[];
  membershipsByPersonId: Map<string, MembershipRow[]>;
}): PaymentIdentityMatch | null {
  if (findMatchingMembershipByPersonId(payment.personId, payment.occurredAt, input.membershipsByPersonId)) {
    return {
      paymentId: payment.id,
      provider: payment.provider,
      personId: payment.personId,
      confidence: 'direct',
      matchedOn: ['person_id'],
    };
  }

  const hints = readPaymentIdentityHints(payment);
  const candidates = new Map<string, Set<PaymentIdentityMatchReason>>();

  mergePersonIds(candidates, hints.email ? input.identityLookup.emailToPersonIds.get(hints.email) : undefined, 'email');
  mergePersonIds(candidates, hints.phone ? input.identityLookup.phoneToPersonIds.get(hints.phone) : undefined, 'phone');
  if (hints.customerId) {
    mergePersonIds(candidates, input.identityLookup.providerIdentityToPersonIds.get(providerIdentityKey(payment.provider, hints.customerId)), 'customer_id');
  }
  if (hints.platformUserId) {
    mergePersonIds(candidates, input.identityLookup.providerIdentityToPersonIds.get(providerIdentityKey(payment.provider, hints.platformUserId)), 'platform_user_id');
  }
  hints.orderMetadataValues.forEach((value) => {
    mergePersonIds(candidates, input.identityLookup.providerIdentityToPersonIds.get(providerIdentityKey(payment.provider, value)), 'order_metadata');
  });

  const directReasonOrder: PaymentIdentityMatchReason[] = ['email', 'phone', 'customer_id', 'platform_user_id', 'order_metadata'];
  for (const reason of directReasonOrder) {
    const matchedPersonId = findUniqueMatchingPersonId({
      candidates,
      membershipsByPersonId: input.membershipsByPersonId,
      occurredAt: payment.occurredAt,
      reason,
    });

    if (matchedPersonId) {
      return {
        paymentId: payment.id,
        provider: payment.provider,
        personId: matchedPersonId,
        confidence: 'direct',
        matchedOn: Array.from(candidates.get(matchedPersonId) || [reason]),
      };
    }
  }

  const attributionMembership = findAttributionMembership(payment, input.memberships);
  if (attributionMembership) {
    return {
      paymentId: payment.id,
      provider: payment.provider,
      personId: attributionMembership.personId,
      confidence: 'probable',
      matchedOn: ['utm_click_session'],
    };
  }

  return null;
}

function average(values: number[]) {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export class CrossFunnelAttributionService {
  constructor(private readonly fxRateService: Pick<FxRateService, 'getRates'> = new FxRateService()) {}

  async getSummary(scope: AdPulseTenantScope, input: {
    range: DateRange;
    targetCurrency: string;
    timezone?: string;
    selectedAudienceSources?: AudienceSourceMetadata[];
    paymentProviders?: PaymentProviderSlug[];
  }): Promise<CrossFunnelSummary> {
    const userId = getTenantUserId(scope);
    const workspaceId = getTenantWorkspaceId(scope);
    const interval = reportingTimestampFilter(input.range, input.timezone || 'UTC');
    const providerFilter = input.paymentProviders && input.paymentProviders.length > 0
      ? input.paymentProviders
      : undefined;
    const purchaseProviderFilter = providerFilter?.map((provider) => paymentProviderSlugToDb[provider]);
    const audienceSourceWhere = buildAudienceSourceWhere(input.selectedAudienceSources);
    const [membershipRows, paymentRows, refundRows, purchaseRows] = await Promise.all([
      prisma.audienceMembership.findMany({
        where: {
          projectId: userId,
          workspaceId,
          OR: [
            { joinedAt: null },
            { joinedAt: { lt: interval.lt } },
          ],
          ...(audienceSourceWhere ? { audienceSource: audienceSourceWhere } : {}),
        },
        select: {
          personId: true,
          joinedAt: true,
          leftAt: true,
          utmSource: true,
          utmMedium: true,
          utmCampaign: true,
          clickId: true,
          sessionId: true,
          rawPayload: true,
          audienceSource: {
            select: {
              provider: true,
              externalSourceId: true,
            },
          },
        },
      }) as Promise<MembershipRow[]>,
      prisma.paymentRecord.findMany({
        where: {
          userId,
          workspaceId,
          provider: providerFilter ? { in: providerFilter } : undefined,
          occurredAt: interval,
        },
        select: {
          id: true,
          personId: true,
          provider: true,
          externalPaymentId: true,
          externalCustomerId: true,
          customerEmail: true,
          amount: true,
          currency: true,
          occurredAt: true,
          metadata: true,
          rawPayload: true,
        },
      }) as Promise<PaymentRow[]>,
      prisma.paymentRefund.findMany({
        where: {
          state: 'SETTLED',
          userId,
          workspaceId,
          provider: providerFilter ? { in: providerFilter } : undefined,
          occurredAt: interval,
        },
        select: {
          id: true,
          paymentRecordId: true,
          personId: true,
          provider: true,
          externalPaymentId: true,
          amount: true,
          currency: true,
          occurredAt: true,
          metadata: true,
          rawPayload: true,
        },
      }) as Promise<RefundRow[]>,
      prisma.adPulsePurchase.findMany({
        where: {
          OR: [
            { tenantId: userId },
            { userId },
          ],
          workspaceId,
          provider: purchaseProviderFilter ? { in: purchaseProviderFilter } : undefined,
          occurredAt: interval,
        },
        select: {
          amount: true,
          currency: true,
          occurredAt: true,
          attributionMethod: true,
          attributionConfidence: true,
          metadata: true,
          rawPayload: true,
        },
      }) as Promise<PurchaseRow[]>,
    ]);

    const includeSynthetic = isSyntheticReportingEnabled();
    const isReportable = (row: Parameters<typeof isMockLikeRow>[0]) => includeSynthetic || !isMockLikeRow(row);
    const memberships = membershipRows.filter(isReportable);
    const payments = paymentRows.filter(isReportable);
    const refunds = refundRows.filter(isReportable);
    const purchases = purchaseRows.filter(isReportable);
    const excludedMockRowCount = membershipRows.length + paymentRows.length + refundRows.length + purchaseRows.length
      - memberships.length - payments.length - refunds.length - purchases.length;
    const membershipsByPersonId = new Map<string, MembershipRow[]>();
    memberships.forEach((membership) => {
      const rows = membershipsByPersonId.get(membership.personId) || [];
      rows.push(membership);
      membershipsByPersonId.set(membership.personId, rows);
    });

    const audienceMemberCount = membershipsByPersonId.size;
    const [identityLookup, paymentMoney, refundMoney, purchaseMoney] = await Promise.all([
      buildIdentityLookup(userId, workspaceId, payments),
      convertMoneyRows(payments, input.targetCurrency, this.fxRateService),
      convertMoneyRows(refunds, input.targetCurrency, this.fxRateService),
      convertMoneyRows(purchases, input.targetCurrency, this.fxRateService),
    ]);
    const { converted: convertedPayments } = paymentMoney;
    const { converted: convertedRefunds } = refundMoney;
    const { converted: convertedPurchases } = purchaseMoney;
    const excludedMissingFxRowCount = paymentMoney.missing.length + refundMoney.missing.length + purchaseMoney.missing.length;
    const paymentIdentityMatches = new Map<string, PaymentIdentityMatch>();
    payments.forEach((payment) => {
      const match = resolvePaymentIdentityMatch(payment, {
        identityLookup,
        memberships,
        membershipsByPersonId,
      });
      if (match) {
        paymentIdentityMatches.set(payment.id, match);
      }
    });
    const directPaymentIds = new Set<string>();
    const payingAudienceMemberIds = new Set<string>();
    const daysFromJoinToPayment: number[] = [];
    let directGrossRevenue = new MoneyDecimal(0);
    let directRefunds = new MoneyDecimal(0);
    let directPaymentCount = 0;
    let blendedGrossRevenue = new MoneyDecimal(0);
    let blendedRefunds = new MoneyDecimal(0);
    let blendedPaymentCount = 0;
    let probableAttributedPaymentCount = 0;
    let probableAttributedRevenue = new MoneyDecimal(0);

    convertedPayments.forEach((payment) => {
      blendedGrossRevenue = blendedGrossRevenue.plus(payment.convertedAmount);
      blendedPaymentCount += 1;

      const match = paymentIdentityMatches.get(payment.id);
      if (match?.confidence !== 'direct') {
        return;
      }
      const membership = findMatchingMembershipByPersonId(match.personId, payment.occurredAt, membershipsByPersonId);

      directPaymentIds.add(payment.id);
      directPaymentCount += 1;
      directGrossRevenue = directGrossRevenue.plus(payment.convertedAmount);
      payingAudienceMemberIds.add(match.personId!);
      if (membership?.joinedAt) {
        daysFromJoinToPayment.push(Math.max(0, (payment.occurredAt.getTime() - membership.joinedAt.getTime()) / millisecondsPerDay));
      }
    });

    convertedRefunds.forEach((refund) => {
      blendedRefunds = blendedRefunds.plus(refund.convertedAmount);
      if (refund.paymentRecordId && directPaymentIds.has(refund.paymentRecordId) || findMatchingMembershipByPersonId(refund.personId, refund.occurredAt, membershipsByPersonId)) {
        directRefunds = directRefunds.plus(refund.convertedAmount);
      }
    });

    convertedPurchases.forEach((purchase) => {
      if (labelAttributionConfidence({ confidence: purchase.attributionConfidence, method: purchase.attributionMethod }) !== 'probable') {
        return;
      }

      probableAttributedPaymentCount += 1;
      probableAttributedRevenue = probableAttributedRevenue.plus(purchase.convertedAmount);
    });

    const directNetRevenue = directGrossRevenue.minus(directRefunds);
    const blendedNetRevenue = blendedGrossRevenue.minus(blendedRefunds);
    const averageDaysFromJoinToPayment = average(daysFromJoinToPayment);
    const paymentIdentityMatchCount = Array.from(paymentIdentityMatches.values()).filter((match) => match.confidence === 'direct' || match.confidence === 'probable').length;
    const probablePaymentIdentityMatchCount = Array.from(paymentIdentityMatches.values()).filter((match) => match.confidence === 'probable').length;
    const attributionConfidence = resolveCrossFunnelConfidence({
      directPaymentCount,
      probableAttributedPaymentCount,
      probablePaymentIdentityMatchCount,
      audienceMemberCount,
      blendedPaymentCount,
    });

    return {
      confidence: attributionConfidence,
      attributionConfidence,
      audienceMemberCount,
      payingAudienceMemberCount: payingAudienceMemberIds.size,
      audiencePaymentRate: audienceMemberCount > 0 ? round(payingAudienceMemberIds.size / audienceMemberCount, 4) : null,
      paymentIdentityMatchCount,
      directPaymentCount,
      directGrossRevenue: directGrossRevenue.toNumber(),
      directRefunds: directRefunds.toNumber(),
      directNetRevenue: directNetRevenue.toNumber(),
      directRevenuePerAudienceMember: audienceMemberCount > 0 ? directNetRevenue.div(audienceMemberCount).toDecimalPlaces(4).toNumber() : null,
      averageDaysFromJoinToPayment: averageDaysFromJoinToPayment === null ? null : round(averageDaysFromJoinToPayment, 1),
      probableAttributedPaymentCount,
      probableAttributedRevenue: probableAttributedRevenue.toNumber(),
      blendedPaymentCount,
      blendedNetRevenue: blendedNetRevenue.toNumber(),
      excludedMockRowCount,
      ...(excludedMissingFxRowCount > 0 ? { excludedMissingFxRowCount } : {}),
      ...(purchaseMoney.missing.length > 0 ? { salesWithoutRate: purchaseMoney.missing } : {}),
    };
  }
}
