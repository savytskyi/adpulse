import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { NotFoundError } from '../../../middleware/errorHandler';
import { moneyToNumber } from '../money/paymentMoney';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  conversationAttributionService,
  dedupePaymentMilestones,
  type ConversationPaymentMatch,
  type ConversationRecord,
  type PaymentMilestone,
} from './conversationAttributionService';

const conversationActivityEventTypes = [
  'conversation_started',
  'first_inbound_message',
  'first_outbound_message',
  'message_replied',
];

const metaMessagingReviewErrorPatterns = [
  /permission.*not approved/i,
  /requires app review/i,
] as const;

export type ConversationListFilters = {
  provider?: string | null;
  providerAccountId?: string | null;
  source?: string | null;
  startDate?: Date | null;
  endDate?: Date | null;
  convertedOnly?: boolean;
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

function isMetaMessagingReviewBlocker(message: string | null | undefined) {
  const normalized = readString(message);
  return Boolean(normalized && metaMessagingReviewErrorPatterns.some((pattern) => pattern.test(normalized)));
}

function messagingProviderFromAudienceProvider(provider: string | null | undefined) {
  if (provider === 'INSTAGRAM') {
    return 'instagram_messaging';
  }
  if (provider === 'FACEBOOK_PAGE') {
    return 'facebook_messenger';
  }

  return null;
}

function conversationEventScope(scope: AdPulseTenantScope): Prisma.AdPulseEventWhereInput {
  return {
    workspaceId: scope.workspaceId,
    domain: 'conversation',
    OR: [
      { userId: scope.userId },
      { tenantId: scope.userId },
    ],
  };
}

function normalizeFilterText(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized && normalized !== 'all' ? normalized : null;
}

function conversationMatchesSource(conversation: ConversationRecord, source: string | null) {
  if (!source) {
    return true;
  }

  return conversation.sourceToken === source
    || conversation.trackedLinkId === source
    || readMetadataString(conversation.metadata, 'source') === source
    || readMetadataString(conversation.metadata, 'utmSource') === source
    || readMetadataString(conversation.metadata, 'campaign') === source
    || readMetadataString(conversation.metadata, 'utmCampaign') === source;
}

function uniqueStrings(values: Array<string | null | undefined>) {
  return values.filter((value, index, array): value is string => Boolean(value && array.indexOf(value) === index));
}

function median(values: number[]) {
  if (values.length === 0) {
    return null;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? round((sorted[middle - 1] + sorted[middle]) / 2, 1) : round(sorted[middle], 1);
}

function buildConversationWhere(scope: AdPulseTenantScope, filters: ConversationListFilters = {}): Prisma.ConversationWhereInput {
  return {
    userId: scope.userId,
    workspaceId: scope.workspaceId,
    ...(normalizeFilterText(filters.provider) ? { provider: normalizeFilterText(filters.provider)! } : {}),
    ...(normalizeFilterText(filters.providerAccountId) ? { providerAccountId: normalizeFilterText(filters.providerAccountId)! } : {}),
    ...(filters.startDate || filters.endDate ? {
      startedAt: {
        ...(filters.startDate ? { gte: filters.startDate } : {}),
        ...(filters.endDate ? { lte: filters.endDate } : {}),
      },
    } : {}),
  };
}

function summarizeProviderConversions(conversations: ConversationRecord[], matches: Map<string, ConversationPaymentMatch>) {
  const providers = new Map<string, { provider: string; conversations: number; converted: number; days: number[] }>();

  conversations.forEach((conversation) => {
    const current = providers.get(conversation.provider) || {
      provider: conversation.provider,
      conversations: 0,
      converted: 0,
      days: [],
    };
    const match = matches.get(conversation.id);
    current.conversations += 1;
    if (match?.converted) {
      current.converted += 1;
    }
    if (typeof match?.daysToPayment === 'number') {
      current.days.push(match.daysToPayment);
    }
    providers.set(conversation.provider, current);
  });

  const rows = Array.from(providers.values()).map((provider) => ({
    provider: provider.provider,
    conversations: provider.conversations,
    converted: provider.converted,
    conversionRate: provider.conversations > 0 ? round((provider.converted / provider.conversations) * 100, 1) : 0,
    averageTimeToPurchaseDays: provider.days.length > 0 ? round(provider.days.reduce((sum, value) => sum + value, 0) / provider.days.length, 1) : null,
  }));

  return {
    byConversionRate: [...rows].sort((left, right) => right.conversionRate - left.conversionRate || right.conversations - left.conversations || left.provider.localeCompare(right.provider)).slice(0, 5),
    byTimeToPurchase: rows.filter((row) => row.averageTimeToPurchaseDays !== null)
      .sort((left, right) => (left.averageTimeToPurchaseDays! - right.averageTimeToPurchaseDays!) || right.converted - left.converted || left.provider.localeCompare(right.provider))
      .slice(0, 5),
  };
}

function providerAccountKey(provider: string | null | undefined, providerAccountId: string | null | undefined) {
  return provider && providerAccountId ? `${provider}:${providerAccountId}` : null;
}

function buildEventResponse(event: Prisma.AdPulseEventGetPayload<{
  include: {
    person: {
      select: {
        id: true;
        displayName: true;
        email: true;
        phone: true;
        identities: {
          select: { username: true; displayName: true; email: true; phone: true };
          orderBy: { lastSeenAt: 'desc' };
          take: 5;
        };
      };
    };
  };
}>, conversation: ConversationRecord | null, match: ConversationPaymentMatch | null, accountLabels: Map<string, string>) {
  const identities = event.person?.identities || [];
  const provider = event.sourcePlatform || conversation?.provider || 'unknown';
  const providerAccountId = conversation?.providerAccountId
    || readMetadataString(event.metadata, 'providerAccountId')
    || null;
  const accountKey = providerAccountKey(provider, providerAccountId);
  const sourceToken = conversation?.sourceToken
    || conversation?.trackedLinkId
    || readMetadataString(event.metadata, 'sourceToken')
    || readMetadataString(event.metadata, 'trackedLinkId');
  const sourceCampaign = readMetadataString(event.metadata, 'campaign')
    || readMetadataString(event.metadata, 'utmCampaign')
    || readMetadataString(conversation?.metadata, 'campaign')
    || readMetadataString(conversation?.metadata, 'utmCampaign')
    || readMetadataString(event.metadata, 'source')
    || readMetadataString(event.metadata, 'utmSource')
    || readMetadataString(conversation?.metadata, 'source')
    || readMetadataString(conversation?.metadata, 'utmSource');
  const eventAttributionConfidence = readMetadataString(event.metadata, 'attributionConfidence')
    || conversation?.attributionConfidence
    || 'unknown';
  const identityDisplayName = identities.find((identity) => identity.displayName)?.displayName || null;
  const personEmail = event.person?.email || identities.find((identity) => identity.email)?.email || null;
  const personPhone = event.person?.phone || identities.find((identity) => identity.phone)?.phone || null;
  const personUsername = identities.find((identity) => identity.username)?.username || null;

  return {
    id: event.id,
    conversationId: conversation?.id || readMetadataString(event.metadata, 'conversationId'),
    personId: event.personId,
    personLabel: event.person?.displayName || identityDisplayName || personUsername || personEmail || personPhone || null,
    personEmail,
    personPhone,
    personUsername,
    provider,
    providerAccountId,
    providerAccountLabel: accountKey ? accountLabels.get(accountKey) || null : null,
    eventType: event.type,
    occurredAt: event.occurredAt.toISOString(),
    sourceToken,
    sourceType: conversation?.sourceType || readMetadataString(event.metadata, 'sourceType'),
    sourceCampaign,
    converted: match?.converted ?? null,
    attributionConfidence: match?.converted ? match.confidence : eventAttributionConfidence,
    timeToPurchaseDays: match?.daysToPayment ?? null,
    paymentAt: match?.paymentAt?.toISOString() || null,
  };
}

export class ConversationQueryService {
  async matchConversationPayments(scope: AdPulseTenantScope, conversations: ConversationRecord[]) {
    return conversationAttributionService.matchConversationPayments(scope, conversations);
  }

  private async loadConversationIdsWithActivity(scope: AdPulseTenantScope) {
    const events = await prisma.adPulseEvent.findMany({
      where: {
        ...conversationEventScope(scope),
        type: { in: conversationActivityEventTypes },
      },
      select: { metadata: true },
    });

    return new Set(events
      .map((event) => readMetadataString(event.metadata, 'conversationId'))
      .filter((value): value is string => Boolean(value)));
  }

  private async loadProviderAccounts(scope: AdPulseTenantScope, providerFilter?: string | null) {
    const provider = normalizeFilterText(providerFilter);
    const accounts = await prisma.messagingConnection.findMany({
      where: {
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        providerAccountId: { not: null },
        status: { not: 'disconnected' },
        ...(provider ? { provider } : {}),
      },
      select: {
        provider: true,
        providerAccountId: true,
        displayName: true,
      },
      orderBy: [
        { provider: 'asc' },
        { displayName: 'asc' },
        { providerAccountId: 'asc' },
      ],
    });

    return accounts
      .filter((account): account is typeof account & { providerAccountId: string } => Boolean(account.providerAccountId));
  }

  private buildProviderAccountOptions(
    connectedAccounts: Array<{ provider: string; providerAccountId: string; displayName: string | null }>,
    conversations: ConversationRecord[],
  ) {
    const accountCounts = new Map<string, number>();
    conversations.forEach((conversation) => {
      const key = providerAccountKey(conversation.provider, conversation.providerAccountId);
      if (key) {
        accountCounts.set(key, (accountCounts.get(key) || 0) + 1);
      }
    });

    const options = new Map<string, { provider: string; providerAccountId: string; displayName: string | null; count: number }>();
    connectedAccounts.forEach((account) => {
      const key = providerAccountKey(account.provider, account.providerAccountId)!;
      options.set(key, {
        provider: account.provider,
        providerAccountId: account.providerAccountId,
        displayName: account.displayName || null,
        count: accountCounts.get(key) || 0,
      });
    });
    conversations.forEach((conversation) => {
      const key = providerAccountKey(conversation.provider, conversation.providerAccountId);
      if (key && conversation.providerAccountId && !options.has(key)) {
        options.set(key, {
          provider: conversation.provider,
          providerAccountId: conversation.providerAccountId,
          displayName: null,
          count: accountCounts.get(key) || 0,
        });
      }
    });

    return Array.from(options.values())
      .sort((left, right) => left.provider.localeCompare(right.provider)
        || (left.displayName || left.providerAccountId).localeCompare(right.displayName || right.providerAccountId));
  }

  async getSummary(scope: AdPulseTenantScope, filters: ConversationListFilters = {}) {
    const sourceFilter = normalizeFilterText(filters.source);
    const accountOptionFilters = { ...filters, providerAccountId: null };
    const [conversations, accountOptionConversations, connectedAccounts] = await Promise.all([
      prisma.conversation.findMany({
        where: buildConversationWhere(scope, filters),
        orderBy: { startedAt: 'desc' },
      }) as Promise<ConversationRecord[]>,
      prisma.conversation.findMany({
        where: buildConversationWhere(scope, accountOptionFilters),
        orderBy: { startedAt: 'desc' },
      }) as Promise<ConversationRecord[]>,
      this.loadProviderAccounts(scope, filters.provider),
    ]);
    const conversationIdsWithActivity = await this.loadConversationIdsWithActivity(scope);
    let countedConversations = conversations
      .filter((conversation) => conversationIdsWithActivity.has(conversation.id))
      .filter((conversation) => conversationMatchesSource(conversation, sourceFilter));
    let accountOptionCountedConversations = accountOptionConversations
      .filter((conversation) => conversationIdsWithActivity.has(conversation.id))
      .filter((conversation) => conversationMatchesSource(conversation, sourceFilter));
    const matches = await this.matchConversationPayments(scope, countedConversations);

    if (filters.convertedOnly) {
      countedConversations = countedConversations.filter((conversation) => matches.get(conversation.id)?.converted);
      const accountOptionMatches = await this.matchConversationPayments(scope, accountOptionCountedConversations);
      accountOptionCountedConversations = accountOptionCountedConversations.filter((conversation) => accountOptionMatches.get(conversation.id)?.converted);
    }

    const convertedConversations = countedConversations.filter((conversation) => matches.get(conversation.id)?.converted).length;
    const daysToPayment = countedConversations
      .map((conversation) => matches.get(conversation.id)?.daysToPayment)
      .filter((value): value is number => typeof value === 'number');
    const providers = new Map<string, number>();
    const sources = new Map<string, { sourceToken: string; sourceType: string | null; count: number; converted: number; conversionRate: number }>();

    countedConversations.forEach((conversation) => {
      providers.set(conversation.provider, (providers.get(conversation.provider) || 0) + 1);
      const campaign = readMetadataString(conversation.metadata, 'campaign') || readMetadataString(conversation.metadata, 'utmCampaign');
      const source = readMetadataString(conversation.metadata, 'source') || readMetadataString(conversation.metadata, 'utmSource');
      const sourceKey = conversation.sourceToken || conversation.trackedLinkId || campaign || source;
      if (sourceKey) {
        const current = sources.get(sourceKey) || {
          sourceToken: sourceKey,
          sourceType: conversation.sourceToken || conversation.trackedLinkId ? conversation.sourceType || null : campaign ? 'campaign' : 'source',
          count: 0,
          converted: 0,
          conversionRate: 0,
        };
        current.count += 1;
        if (matches.get(conversation.id)?.converted) {
          current.converted += 1;
        }
        current.conversionRate = current.count > 0 ? round((current.converted / current.count) * 100, 1) : 0;
        sources.set(sourceKey, current);
      }
    });

    const providerAnalytics = summarizeProviderConversions(countedConversations, matches);
    const topChannel = providerAnalytics.byConversionRate[0]?.provider
      || Array.from(providers.entries()).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0]?.[0]
      || null;

    return {
      totalConversationsStarted: countedConversations.length,
      convertedConversations,
      conversionRateFromConversation: countedConversations.length > 0 ? round((convertedConversations / countedConversations.length) * 100, 1) : null,
      averageTimeToPurchaseDays: daysToPayment.length > 0 ? round(daysToPayment.reduce((sum, value) => sum + value, 0) / daysToPayment.length, 1) : null,
      medianTimeToPurchaseDays: median(daysToPayment),
      averageTimeFromConversationToPayment: daysToPayment.length > 0 ? round(daysToPayment.reduce((sum, value) => sum + value, 0) / daysToPayment.length, 1) : null,
      medianTimeFromConversationToPayment: median(daysToPayment),
      topChannel,
      bestChannel: providerAnalytics.byConversionRate[0]?.provider || topChannel,
      conversationsWithKnownSourceToken: countedConversations.filter((conversation) => Boolean(conversation.sourceToken || conversation.trackedLinkId)).length,
      conversationsByProvider: Array.from(providers.entries()).map(([provider, count]) => ({ provider, count })),
      providerAccounts: this.buildProviderAccountOptions(connectedAccounts, accountOptionCountedConversations),
      topSources: Array.from(sources.values()).sort((left, right) => right.count - left.count || left.sourceToken.localeCompare(right.sourceToken)).slice(0, 10),
      topProvidersByConversionRate: providerAnalytics.byConversionRate,
      topProvidersByTimeToPurchase: providerAnalytics.byTimeToPurchase,
      recentConversationEvents: await this.listEvents(scope, 10, filters),
    };
  }

  async listEvents(scope: AdPulseTenantScope, limit = 50, filters: ConversationListFilters = {}) {
    const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit || 50)));
    const sourceFilter = normalizeFilterText(filters.source);
    const providerAccountFilter = normalizeFilterText(filters.providerAccountId);
    const needsPostFilter = Boolean(sourceFilter || filters.convertedOnly || providerAccountFilter);
    const eventWhere: Prisma.AdPulseEventWhereInput = {
      ...conversationEventScope(scope),
      ...(normalizeFilterText(filters.provider) ? { sourcePlatform: normalizeFilterText(filters.provider)! } : {}),
      ...(filters.startDate || filters.endDate ? {
        occurredAt: {
          ...(filters.startDate ? { gte: filters.startDate } : {}),
          ...(filters.endDate ? { lte: filters.endDate } : {}),
        },
      } : {}),
    };
    const events = await prisma.adPulseEvent.findMany({
      where: eventWhere,
      orderBy: { occurredAt: 'desc' },
      ...(needsPostFilter ? {} : { take: boundedLimit }),
      include: {
        person: {
          select: {
            id: true,
            displayName: true,
            email: true,
            phone: true,
            identities: {
              select: { username: true, displayName: true, email: true, phone: true },
              orderBy: { lastSeenAt: 'desc' },
              take: 5,
            },
          },
        },
      },
    });
    const conversationIds = uniqueStrings(events.map((event) => readMetadataString(event.metadata, 'conversationId')));
    const personIds = uniqueStrings(events.map((event) => event.personId));
    const conversationScopes: Prisma.ConversationWhereInput[] = [
      ...(conversationIds.length > 0 ? [{ id: { in: conversationIds } }] : []),
      ...(personIds.length > 0 ? [{ personId: { in: personIds } }] : []),
    ];
    const conversations = conversationScopes.length > 0
      ? await prisma.conversation.findMany({ where: { userId: scope.userId, workspaceId: scope.workspaceId, OR: conversationScopes } }) as ConversationRecord[]
      : [];
    const conversationById = new Map(conversations.map((conversation) => [conversation.id, conversation]));
    const conversationsByPersonId = new Map<string, ConversationRecord[]>();
    conversations.forEach((conversation) => {
      if (!conversation.personId) {
        return;
      }

      const current = conversationsByPersonId.get(conversation.personId) || [];
      current.push(conversation);
      current.sort((left, right) => right.startedAt.getTime() - left.startedAt.getTime());
      conversationsByPersonId.set(conversation.personId, current);
    });
    const [matches, connectedAccounts] = await Promise.all([
      this.matchConversationPayments(scope, conversations),
      this.loadProviderAccounts(scope, filters.provider),
    ]);
    const accountLabels = new Map(connectedAccounts.map((account) => [providerAccountKey(account.provider, account.providerAccountId)!, account.displayName || account.providerAccountId]));

    return events
      .map((event) => {
        const conversationId = readMetadataString(event.metadata, 'conversationId');
        const eventProviderAccountId = readMetadataString(event.metadata, 'providerAccountId');
        const conversation = conversationId
          ? conversationById.get(conversationId) || null
          : event.personId
            ? conversationsByPersonId.get(event.personId)?.find((candidate) => (!event.sourcePlatform || candidate.provider === event.sourcePlatform) && (!eventProviderAccountId || candidate.providerAccountId === eventProviderAccountId)) || conversationsByPersonId.get(event.personId)?.[0] || null
            : null;
        const match = conversation ? matches.get(conversation.id) || null : null;
        return buildEventResponse(event, conversation, match, accountLabels);
      })
      .filter((event) => !providerAccountFilter || event.providerAccountId === providerAccountFilter)
      .filter((event) => !sourceFilter || event.sourceToken === sourceFilter || event.sourceCampaign === sourceFilter)
      .filter((event) => !filters.convertedOnly || event.converted === true)
      .slice(0, boundedLimit);
  }

  async getTimeline(scope: AdPulseTenantScope, personId: string) {
    const person = await prisma.person.findFirst({ where: { id: personId, projectId: scope.userId, workspaceId: scope.workspaceId, deletedAt: null }, select: { id: true } });
    if (!person) {
      throw new NotFoundError('Person not found');
    }

    const conversations = await prisma.conversation.findMany({
      where: { userId: scope.userId, workspaceId: scope.workspaceId, personId },
      orderBy: { startedAt: 'desc' },
    }) as ConversationRecord[];
    const conversationMatches = await this.matchConversationPayments(scope, conversations);
    const matchedPaymentRecordIds = Array.from(conversationMatches.values())
      .filter((match) => match.converted && match.paymentSource === 'payment_record' && match.paymentId)
      .map((match) => match.paymentId!)
      .filter((value, index, values) => values.indexOf(value) === index);
    const matchedPurchaseIds = Array.from(conversationMatches.values())
      .filter((match) => match.converted && match.paymentSource === 'adpulse_purchase' && match.paymentId)
      .map((match) => match.paymentId!)
      .filter((value, index, values) => values.indexOf(value) === index);

    const [events, paymentRecords, purchases] = await Promise.all([
      prisma.adPulseEvent.findMany({
        where: {
          ...conversationEventScope(scope),
          personId,
        },
        orderBy: { occurredAt: 'desc' },
        take: 100,
      }),
      prisma.paymentRecord.findMany({
        where: {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          OR: [
            { personId },
            ...(matchedPaymentRecordIds.length > 0 ? [{ id: { in: matchedPaymentRecordIds } }] : []),
          ],
        },
        orderBy: { occurredAt: 'desc' },
        take: 100,
      }),
      prisma.adPulsePurchase.findMany({
        where: {
          tenantId: scope.userId,
          workspaceId: scope.workspaceId,
          OR: [
            { personId },
            ...(matchedPurchaseIds.length > 0 ? [{ id: { in: matchedPurchaseIds } }] : []),
          ],
        },
        orderBy: { occurredAt: 'desc' },
        take: 100,
      }),
    ]);

    const paymentTimelineMilestones = dedupePaymentMilestones(scope.userId, [
      ...paymentRecords.map((payment): PaymentMilestone => ({
        id: payment.id,
        source: 'payment_record',
        paymentIntegrationId: payment.paymentIntegrationId,
        provider: payment.provider,
        externalPaymentId: payment.externalPaymentId,
        paymentKind: payment.paymentKind,
        personId: payment.personId,
        attributedTouchId: null,
        occurredAt: payment.occurredAt,
        amount: moneyToNumber(payment.amount),
        currency: payment.currency,
        metadata: payment.metadata,
        rawPayload: payment.rawPayload,
        emailHash: null,
        phoneHash: null,
      })),
      ...purchases.map((purchase): PaymentMilestone => ({
        id: purchase.id,
        source: 'adpulse_purchase',
        paymentIntegrationId: null,
        provider: purchase.provider,
        externalPaymentId: purchase.externalId,
        paymentKind: purchase.purchaseKind,
        personId: purchase.personId,
        attributedTouchId: purchase.attributedTouchId || null,
        occurredAt: purchase.occurredAt,
        amount: moneyToNumber(purchase.amount),
        currency: purchase.currency,
        metadata: purchase.metadata,
        rawPayload: purchase.rawPayload,
        emailHash: null,
        phoneHash: null,
      })),
    ]);

    return {
      personId,
      timeline: [
        ...events.map((event) => ({
          id: event.id,
          type: 'conversation_event' as const,
          eventType: event.type,
          provider: event.sourcePlatform || 'unknown',
          occurredAt: event.occurredAt.toISOString(),
          conversationId: readMetadataString(event.metadata, 'conversationId'),
          attributionConfidence: readMetadataString(event.metadata, 'attributionConfidence') || 'unknown',
        })),
        ...paymentTimelineMilestones.map((payment) => ({
          id: payment.id,
          type: 'payment' as const,
          eventType: 'payment_completed',
          provider: payment.provider,
          occurredAt: payment.occurredAt.toISOString(),
          amount: payment.amount,
          currency: payment.currency,
          paymentSource: payment.source,
          attributionConfidence: Array.from(conversationMatches.values()).find((match) => match.paymentId === payment.id)?.confidence || 'unknown',
        })),
      ].sort((left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime()),
    };
  }

  async getMessagingIntegrationsOverview(scope: AdPulseTenantScope) {
    const [telegramIntegration, latestTelegramEvent, messagingConnections, latestMessagingEvents, audienceMessagingSetupRows] = await Promise.all([
      prisma.telegramIntegration.findFirst({ where: { userId: scope.userId, workspaceId: scope.workspaceId }, select: { botUsername: true, connectedAt: true, metadata: true, updatedAt: true } }),
      prisma.adPulseEvent.findFirst({
        where: { ...conversationEventScope(scope), sourcePlatform: 'telegram' },
        orderBy: { occurredAt: 'desc' },
        select: { occurredAt: true },
      }),
      prisma.messagingConnection.findMany({ where: { userId: scope.userId, workspaceId: scope.workspaceId, status: { not: 'disconnected' } } }),
      prisma.adPulseEvent.findMany({
        where: {
          ...conversationEventScope(scope),
          sourcePlatform: { in: ['whatsapp_business', 'instagram_messaging', 'facebook_messenger'] },
        },
        orderBy: { occurredAt: 'desc' },
        distinct: ['sourcePlatform'],
        select: { sourcePlatform: true, occurredAt: true },
      }),
      prisma.socialAudienceConnection.findMany({
        where: {
          userId: scope.userId,
          workspaceId: scope.workspaceId,
          provider: { in: ['INSTAGRAM', 'FACEBOOK_PAGE'] },
        },
        select: { provider: true, metadata: true },
      }),
    ]);
    const telegramMetadata = metadataRecord(telegramIntegration?.metadata);
    const telegramConnected = Boolean(telegramIntegration?.botUsername && telegramMetadata.encryptedForwardingSecret);
    const latestEventByProvider = new Map(latestMessagingEvents.map((event) => [event.sourcePlatform || 'unknown', event.occurredAt]));
    const connectionsByProvider = new Map<string, typeof messagingConnections>();
    messagingConnections.forEach((connection) => {
      const connections = connectionsByProvider.get(connection.provider) || [];
      connections.push(connection);
      connectionsByProvider.set(connection.provider, connections);
    });
    const whatsappConnections = connectionsByProvider.get('whatsapp_business') || [];
    const instagramConnections = connectionsByProvider.get('instagram_messaging') || [];
    const messengerConnections = connectionsByProvider.get('facebook_messenger') || [];
    const audienceMessagingSetupErrorByProvider = new Map<string, string>();
    audienceMessagingSetupRows.forEach((row) => {
      const provider = messagingProviderFromAudienceProvider(row.provider);
      const error = readMetadataString(row.metadata, 'messagingSetupError');
      if (provider && error && !audienceMessagingSetupErrorByProvider.has(provider)) {
        audienceMessagingSetupErrorByProvider.set(provider, error);
      }
    });
    const mapStatus = (status: string | null | undefined, fallback: string) => (status || fallback).trim().toUpperCase();
    const isReviewBlockedConnection = (connection: typeof messagingConnections[number]) => isMetaMessagingReviewBlocker(connection.lastError);
    const isErrorConnection = (connection: typeof messagingConnections[number]) => (
      Boolean(connection.lastError) || mapStatus(connection.status, 'connected') === 'ERROR'
    ) && !isReviewBlockedConnection(connection);
    const mapProviderStatus = (connections: typeof messagingConnections, fallback: string, setupError?: string | null) => {
      if (setupError) {
        return 'ERROR';
      }
      if (connections.some(isErrorConnection) || connections.some(isReviewBlockedConnection)) {
        return 'ERROR';
      }
      if (connections.some((connection) => mapStatus(connection.status, fallback) === 'CONNECTED')) {
        return 'CONNECTED';
      }

      const normalizedStatus = mapStatus(connections[0]?.status, fallback);
      return normalizedStatus === 'NEEDS_REVIEW' ? 'DISCONNECTED' : normalizedStatus;
    };
    const latestConnectionEventAt = (connections: typeof messagingConnections) => connections.reduce<Date | null>((latest, connection) => {
      if (!connection.lastEventAt) {
        return latest;
      }

      return !latest || connection.lastEventAt > latest ? connection.lastEventAt : latest;
    }, null);
    const webhookStatus = (connections: typeof messagingConnections, setupError?: string | null) => {
      if (setupError) {
        return 'error';
      }
      if (connections.some(isErrorConnection) || connections.some(isReviewBlockedConnection)) {
        return 'error';
      }

      return connections.length > 0 ? 'configured' : 'not_configured';
    };
    const lastConnectionError = (connections: typeof messagingConnections, setupError?: string | null) => connections.find((connection) => connection.lastError)?.lastError || setupError || null;
    const instagramSetupError = audienceMessagingSetupErrorByProvider.get('instagram_messaging') || null;
    const messengerSetupError = audienceMessagingSetupErrorByProvider.get('facebook_messenger') || null;

    return {
      providers: [
        {
          provider: 'telegram_messaging',
          label: 'Telegram Messaging',
          status: telegramConnected ? 'CONNECTED' : 'DISCONNECTED',
          permissionStatus: telegramConnected ? 'Configured through Telegram bot forwarding' : 'Needs customer bot forwarding setup',
          tracks: 'Private customer bot starts and first inbound/outbound messages. Channel joins stay in audience tracking.',
          lastEventReceivedAt: latestTelegramEvent?.occurredAt.toISOString() || null,
          setupPath: '/app/integrations?integrationType=messaging&integration=telegram#integration-messaging-telegram',
          isActionable: true,
          webhookStatus: telegramConnected ? 'configured' : 'not_configured',
          requiredPermissions: [],
        },
        {
          provider: 'whatsapp_business_messaging',
          label: 'WhatsApp Business Messaging',
          status: mapProviderStatus(whatsappConnections, 'disconnected'),
          permissionStatus: whatsappConnections.length > 0
            ? 'WhatsApp Business webhook connection configured. AdPulse uses WhatsApp permissions to discover business numbers, subscribe WABAs to webhooks, and receive conversation events; it does not send WhatsApp messages.'
            : 'Requires Meta Business Login for WhatsApp, webhook verification, App Review permissions, and explicit webhook subscription for connected WABAs.',
          tracks: 'WhatsApp Business conversation starts, first inbound/outbound milestones, replies, and tracked entry tokens while redacting or hashing message identifiers.',
          lastEventReceivedAt: latestConnectionEventAt(whatsappConnections)?.toISOString() || latestEventByProvider.get('whatsapp_business')?.toISOString() || null,
          setupPath: null,
          isActionable: false,
          webhookStatus: webhookStatus(whatsappConnections),
          webhookUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
          requiredPermissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
          lastError: lastConnectionError(whatsappConnections),
        },
        {
          provider: 'instagram_messaging',
          label: 'Instagram Messaging',
          status: mapProviderStatus(instagramConnections, 'disconnected', instagramSetupError),
          permissionStatus: 'Requires Instagram messaging permissions and webhook subscription. AdPulse records user IDs and timestamps after customers message your business; it does not send DMs. App roles can test before App Review; production use requires approved Meta permissions.',
          tracks: 'Instagram DM conversation starts and first replies for conversation-to-purchase timing after a messaging connection is approved.',
          lastEventReceivedAt: latestConnectionEventAt(instagramConnections)?.toISOString() || latestEventByProvider.get('instagram_messaging')?.toISOString() || null,
          setupPath: null,
          isActionable: false,
          webhookStatus: webhookStatus(instagramConnections, instagramSetupError),
          requiredPermissions: ['instagram_manage_messages', 'pages_manage_metadata', 'pages_read_engagement'],
          lastError: lastConnectionError(instagramConnections, instagramSetupError),
        },
        {
          provider: 'facebook_messenger',
          label: 'Facebook Messenger',
          status: mapProviderStatus(messengerConnections, 'disconnected', messengerSetupError),
          permissionStatus: 'Requires Messenger permissions and Page webhook subscription. AdPulse records sender IDs and timestamps after customers message your Page; it does not send messages. App roles can test before App Review; production use requires approved Meta permissions.',
          tracks: 'Facebook Page Messenger conversation starts and replies for conversation-to-purchase timing after a messaging connection is approved.',
          lastEventReceivedAt: latestConnectionEventAt(messengerConnections)?.toISOString() || latestEventByProvider.get('facebook_messenger')?.toISOString() || null,
          setupPath: null,
          isActionable: false,
          webhookStatus: webhookStatus(messengerConnections, messengerSetupError),
          requiredPermissions: ['pages_messaging', 'pages_manage_metadata', 'pages_read_engagement'],
          lastError: lastConnectionError(messengerConnections, messengerSetupError),
        },
      ],
    };
  }
}

export const conversationQueryService = new ConversationQueryService();
