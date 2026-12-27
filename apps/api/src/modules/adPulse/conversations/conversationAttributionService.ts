import { createHash } from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { normalizeEmail, normalizePhone } from '../events/identityResolutionService';
import { moneyToNumber } from '../money/paymentMoney';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import type { ConversationAttributionConfidence } from './conversationEventService';

const CONVERSATION_PAYMENT_LOOKBACK_DAYS = 90;

export type ConversationRecord = {
  id: string;
  userId: string;
  personId: string | null;
  provider: string;
  providerAccountId?: string | null;
  sourceToken: string | null;
  trackedLinkId: string | null;
  attributionTouchId?: string | null;
  attributionConfidence?: ConversationAttributionConfidence | string | null;
  startedAt: Date;
  sourceType: string | null;
  metadata?: Prisma.JsonValue | null;
};

export type PaymentMilestone = {
  id: string;
  source: 'payment_record' | 'adpulse_purchase';
  provider: string;
  paymentIntegrationId: string | null;
  externalPaymentId: string | null;
  paymentKind: string | null;
  personId: string | null;
  attributedTouchId: string | null;
  occurredAt: Date;
  amount: number;
  currency: string;
  metadata: Prisma.JsonValue | null;
  rawPayload: Prisma.JsonValue | null;
  emailHash: string | null;
  phoneHash: string | null;
};

export type ConversationPaymentMatch = {
  converted: boolean;
  confidence: ConversationAttributionConfidence;
  paymentId: string | null;
  paymentSource: PaymentMilestone['source'] | null;
  paymentAt: Date | null;
  daysToPayment: number | null;
};

function round(value: number, precision = 2) {
  const multiplier = 10 ** precision;
  return Math.round(value * multiplier) / multiplier;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function metadataRecord(value: Prisma.JsonValue | null | undefined) {
  return asRecord(value) || {};
}

function readMetadataString(value: Prisma.JsonValue | null | undefined, key: string) {
  return readString(metadataRecord(value)[key]);
}

function normalizePaymentProvider(value: string) {
  return value.trim().toLowerCase();
}

function buildTenantScope(tenantId: string) {
  return `t_${createHash('sha256').update(tenantId).digest('hex').slice(0, 16)}`;
}

function stripTenantScopedExternalId(userId: string, value: string) {
  const prefix = `${buildTenantScope(userId)}:`;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

function paymentMilestonePairKey(userId: string, payment: PaymentMilestone) {
  const externalPaymentId = readString(payment.externalPaymentId);
  if (!externalPaymentId) {
    return null;
  }

  const paymentKind = readString(payment.paymentKind)?.toLowerCase() || 'unknown';
  return `${normalizePaymentProvider(payment.provider)}:${paymentKind}:${stripTenantScopedExternalId(userId, externalPaymentId)}`;
}

function isMeaningfulJson(value: Prisma.JsonValue | null | undefined) {
  if (value === null || value === undefined) {
    return false;
  }

  const record = asRecord(value);
  if (record) {
    return Object.keys(record).length > 0;
  }

  return !(Array.isArray(value) && value.length === 0);
}

function mergePaymentJsonValues(...values: Array<Prisma.JsonValue | null | undefined>): Prisma.JsonValue | null {
  const meaningfulValues = values.filter(isMeaningfulJson) as Prisma.JsonValue[];
  if (meaningfulValues.length === 0) {
    return null;
  }

  return meaningfulValues.length === 1 ? meaningfulValues[0] : meaningfulValues;
}

function mergePaymentMilestones(existing: PaymentMilestone, candidate: PaymentMilestone): PaymentMilestone {
  const preferred = existing.source === 'payment_record'
    ? existing
    : candidate.source === 'payment_record'
      ? candidate
      : existing;

  return {
    ...preferred,
    personId: preferred.personId || existing.personId || candidate.personId || null,
    attributedTouchId: preferred.attributedTouchId || existing.attributedTouchId || candidate.attributedTouchId || null,
    metadata: mergePaymentJsonValues(preferred.metadata, existing.metadata, candidate.metadata),
    rawPayload: mergePaymentJsonValues(preferred.rawPayload, existing.rawPayload, candidate.rawPayload),
    emailHash: preferred.emailHash || existing.emailHash || candidate.emailHash || null,
    phoneHash: preferred.phoneHash || existing.phoneHash || candidate.phoneHash || null,
  };
}

export function dedupePaymentMilestones(userId: string, payments: PaymentMilestone[]) {
  const grouped = new Map<string, PaymentMilestone[]>();
  const unkeyedPayments: PaymentMilestone[] = [];

  payments.forEach((payment) => {
    const key = paymentMilestonePairKey(userId, payment);
    if (!key) {
      unkeyedPayments.push(payment);
      return;
    }

    const current = grouped.get(key) || [];
    current.push(payment);
    grouped.set(key, current);
  });

  const dedupedGroups = Array.from(grouped.values()).flatMap((group) => {
    const paymentRecords = group.filter((payment) => payment.source === 'payment_record');
    if (paymentRecords.length > 1) {
      return group;
    }

    return [group.reduce(mergePaymentMilestones)];
  });

  return [...dedupedGroups, ...unkeyedPayments]
    .sort((left, right) => left.occurredAt.getTime() - right.occurredAt.getTime());
}

function parseCandidateParams(value: string) {
  const candidates = [value];
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value);
  if (!hasScheme && !/\s/.test(value)) {
    candidates.push(value.startsWith('/') ? `https://adpulse.local${value}` : `https://adpulse.local/${value}`);
  }

  for (const candidate of candidates) {
    try {
      return new URL(candidate).searchParams;
    } catch {
      // Try the next normalization candidate.
    }
  }

  const queryIndex = value.indexOf('?');
  return queryIndex >= 0 ? new URLSearchParams(value.slice(queryIndex + 1)) : null;
}

function paramsContainToken(params: URLSearchParams | null, token: string) {
  return Boolean(params && Array.from(params.values()).some((value) => value.trim() === token));
}

function containsToken(value: unknown, token: string, depth = 0): boolean {
  if (!token || value === null || value === undefined || depth > 8) {
    return false;
  }

  if (typeof value === 'string' || typeof value === 'number') {
    const normalized = String(value).trim();
    return normalized === token || paramsContainToken(parseCandidateParams(normalized), token);
  }

  if (Array.isArray(value)) {
    return value.some((item) => containsToken(item, token, depth + 1));
  }

  const record = asRecord(value);
  return record ? Object.values(record).some((entry) => containsToken(entry, token, depth + 1)) : false;
}

function readPath(value: unknown, path: string) {
  return path.split('.').reduce<unknown>((current, segment) => asRecord(current)?.[segment], value);
}

function readTextFromRecords(records: Array<Prisma.JsonValue | null | undefined>, keys: string[]) {
  for (const record of records) {
    for (const key of keys) {
      const value = key.includes('.') ? readPath(record, key) : asRecord(record)?.[key];
      const text = readString(value);
      if (text) {
        return text;
      }
    }
  }

  return null;
}

function hashIdentity(value: string | null) {
  return value ? createHash('sha256').update(value).digest('hex') : null;
}

function paymentEmailHash(payment: { customerEmail?: string | null; email?: string | null; metadata?: Prisma.JsonValue | null; rawPayload?: Prisma.JsonValue | null }) {
  const email = normalizeEmail(payment.customerEmail || payment.email || null)
    || normalizeEmail(readTextFromRecords([payment.metadata, payment.rawPayload], ['email', 'customerEmail', 'customer_email', 'customer.email']));
  return hashIdentity(email);
}

function paymentPhoneHash(payment: { metadata?: Prisma.JsonValue | null; rawPayload?: Prisma.JsonValue | null }) {
  const phone = normalizePhone(readTextFromRecords([payment.metadata, payment.rawPayload], ['phone', 'customerPhone', 'customer_phone', 'phoneNumber', 'phone_number', 'customer.phone']));
  return hashIdentity(phone);
}

function daysBetween(start: Date, end: Date) {
  return Math.max(0, (end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
}

function withinLookback(conversation: ConversationRecord, payment: PaymentMilestone) {
  const days = daysBetween(conversation.startedAt, payment.occurredAt);
  return payment.occurredAt >= conversation.startedAt && days <= CONVERSATION_PAYMENT_LOOKBACK_DAYS;
}

function hasContradictoryPersonMatch(conversation: ConversationRecord, payment: PaymentMilestone) {
  return Boolean(conversation.personId && payment.personId && conversation.personId !== payment.personId);
}

function createNoMatch(): ConversationPaymentMatch {
  return {
    converted: false,
    confidence: 'unknown',
    paymentId: null,
    paymentSource: null,
    paymentAt: null,
    daysToPayment: null,
  };
}

function createMatch(conversation: ConversationRecord, payment: PaymentMilestone, confidence: ConversationAttributionConfidence): ConversationPaymentMatch {
  return {
    converted: true,
    confidence,
    paymentId: payment.id,
    paymentSource: payment.source,
    paymentAt: payment.occurredAt,
    daysToPayment: round(daysBetween(conversation.startedAt, payment.occurredAt), 1),
  };
}

function confidenceRank(value: ConversationAttributionConfidence) {
  if (value === 'exact') return 4;
  if (value === 'strong_inferred') return 3;
  if (value === 'weak_inferred') return 2;
  return 1;
}

type ConversationPaymentCandidate = {
  conversation: ConversationRecord;
  payment: PaymentMilestone;
  confidence: ConversationAttributionConfidence;
  priority: number;
};

function paymentAssignmentKey(payment: PaymentMilestone) {
  return `${payment.source}:${payment.id}`;
}

function compareConversationPaymentCandidates(left: ConversationPaymentCandidate, right: ConversationPaymentCandidate) {
  const rankDelta = confidenceRank(right.confidence) - confidenceRank(left.confidence);
  if (rankDelta !== 0) return rankDelta;

  const priorityDelta = right.priority - left.priority;
  if (priorityDelta !== 0) return priorityDelta;

  if (paymentAssignmentKey(left.payment) === paymentAssignmentKey(right.payment)) {
    const recencyDelta = right.conversation.startedAt.getTime() - left.conversation.startedAt.getTime();
    if (recencyDelta !== 0) return recencyDelta;
  }

  const paymentTimeDelta = left.payment.occurredAt.getTime() - right.payment.occurredAt.getTime();
  if (paymentTimeDelta !== 0) return paymentTimeDelta;

  const recencyDelta = right.conversation.startedAt.getTime() - left.conversation.startedAt.getTime();
  return recencyDelta !== 0 ? recencyDelta : left.conversation.id.localeCompare(right.conversation.id);
}

function hasIdentityHashMatch(conversation: ConversationRecord, payment: PaymentMilestone) {
  const conversationEmailHash = readMetadataString(conversation.metadata, 'emailHash');
  const conversationPhoneHash = readMetadataString(conversation.metadata, 'phoneHash');

  return Boolean(
    conversationEmailHash && payment.emailHash && conversationEmailHash === payment.emailHash
    || conversationPhoneHash && payment.phoneHash && conversationPhoneHash === payment.phoneHash,
  );
}

export class ConversationAttributionService {
  async loadPaymentMilestones(scope: AdPulseTenantScope, conversations: ConversationRecord[]) {
    if (conversations.length === 0) {
      return [];
    }

    const earliestConversation = conversations
      .map((conversation) => conversation.startedAt)
      .sort((left, right) => left.getTime() - right.getTime())[0];
    const latestLookbackEnd = new Date(Math.max(...conversations.map((conversation) => conversation.startedAt.getTime())) + CONVERSATION_PAYMENT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const [paymentRecords, purchases] = await Promise.all([
      prisma.paymentRecord.findMany({
        where: {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          occurredAt: {
            gte: earliestConversation,
            lte: latestLookbackEnd,
          },
        },
        select: {
          id: true,
          paymentIntegrationId: true,
          provider: true,
          externalPaymentId: true,
          paymentKind: true,
          personId: true,
          occurredAt: true,
          amount: true,
          currency: true,
          customerEmail: true,
          metadata: true,
          rawPayload: true,
        },
      }),
      prisma.adPulsePurchase.findMany({
        where: {
          tenantId: scope.userId,
          workspaceId: scope.workspaceId,
          occurredAt: {
            gte: earliestConversation,
            lte: latestLookbackEnd,
          },
        },
        select: {
          id: true,
          provider: true,
          externalId: true,
          purchaseKind: true,
          personId: true,
          attributedTouchId: true,
          occurredAt: true,
          amount: true,
          currency: true,
          email: true,
          metadata: true,
          rawPayload: true,
        },
      }),
    ]);

    return dedupePaymentMilestones(scope.userId, [
      ...paymentRecords.map((payment): PaymentMilestone => ({
        ...payment,
        amount: moneyToNumber(payment.amount),
        source: 'payment_record',
        paymentIntegrationId: payment.paymentIntegrationId,
        externalPaymentId: payment.externalPaymentId,
        paymentKind: payment.paymentKind,
        attributedTouchId: null,
        emailHash: paymentEmailHash(payment),
        phoneHash: paymentPhoneHash(payment),
      })),
      ...purchases.map((purchase): PaymentMilestone => ({
        ...purchase,
        amount: moneyToNumber(purchase.amount),
        source: 'adpulse_purchase',
        paymentIntegrationId: null,
        externalPaymentId: purchase.externalId,
        paymentKind: purchase.purchaseKind,
        attributedTouchId: purchase.attributedTouchId || null,
        emailHash: paymentEmailHash(purchase),
        phoneHash: paymentPhoneHash(purchase),
      })),
    ]);
  }

  async matchConversationPayments(scope: AdPulseTenantScope, conversations: ConversationRecord[]) {
    const payments = await this.loadPaymentMilestones(scope, conversations);
    const matches = new Map<string, ConversationPaymentMatch>();
    const matchedConversationIds = new Set<string>();
    const matchedPaymentKeys = new Set<string>();

    const candidates = payments
      .flatMap((payment) => conversations
        .filter((conversation) => withinLookback(conversation, payment))
        .map((conversation): ConversationPaymentCandidate | null => {
          if (conversation.personId && payment.personId === conversation.personId) {
            return {
              conversation,
              payment,
              confidence: 'exact' as const,
              priority: conversation.attributionTouchId && payment.attributedTouchId === conversation.attributionTouchId ? 4 : 3,
            };
          }

          if (hasIdentityHashMatch(conversation, payment)) {
            return {
              conversation,
              payment,
              confidence: 'strong_inferred' as const,
              priority: 2,
            };
          }

          if (hasContradictoryPersonMatch(conversation, payment)) {
            return null;
          }

          if (conversation.attributionTouchId && payment.attributedTouchId === conversation.attributionTouchId) {
            return {
              conversation,
              payment,
              confidence: 'strong_inferred' as const,
              priority: 1,
            };
          }

          const attributionTokens = [conversation.sourceToken, conversation.trackedLinkId]
            .filter((token): token is string => Boolean(token));
          if (attributionTokens.some((token) => containsToken(payment.metadata, token) || containsToken(payment.rawPayload, token))) {
            return {
              conversation,
              payment,
              confidence: 'weak_inferred' as const,
              priority: 0,
            };
          }

          return null;
        })
        .filter((candidate): candidate is ConversationPaymentCandidate => Boolean(candidate)))
      .sort(compareConversationPaymentCandidates);

    candidates.forEach((candidate) => {
      const paymentKey = paymentAssignmentKey(candidate.payment);
      if (matchedConversationIds.has(candidate.conversation.id) || matchedPaymentKeys.has(paymentKey)) {
        return;
      }

      matchedConversationIds.add(candidate.conversation.id);
      matchedPaymentKeys.add(paymentKey);
      matches.set(candidate.conversation.id, createMatch(candidate.conversation, candidate.payment, candidate.confidence));
    });

    conversations.forEach((conversation) => {
      if (!matches.has(conversation.id)) {
        matches.set(conversation.id, createNoMatch());
      }
    });

    return matches;
  }
}

export const conversationAttributionService = new ConversationAttributionService();
