import prisma from '../../../lib/database';
import { BadRequestError } from '../../../middleware/errorHandler';
import { ReportDataReader } from '../reportData/reportDataReader';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import {
  telegramChatTypeDbToSlug,
  type TelegramReportFilterChatResponse,
  type TelegramReportResponse,
} from './telegramTrackingTypes';
import { toUtcDay } from './telegramTrackingUtils';
import {
  listDateRangeDays,
  normalizeSpendProviderFromPlatform,
  type AudienceGrowthVsSpendSeries,
  type AudienceSourceMetadata,
  type DailyAudienceRow,
} from '../socialAudienceTypes';
import {
  type TelegramUserLifecycleEvent,
  telegramAudienceChatTypes,
  uniqueCount,
  sizeForKey,
  buildTelegramFirstSeenMaps,
} from './telegramTrackingLifecycle';

type TelegramReportInput = {
  dateFrom: string;
  dateTo: string;
  chatConnectionIds?: string[];
  sources?: string[];
  adPlatforms?: string[];
  aggregateChats?: boolean;
};

const supportedSpendPlatforms = new Set(['meta', 'google', 'tiktok', 'linkedin', 'reddit']);

function isSupportedSpendPlatform(value: string): value is 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit' {
  return supportedSpendPlatforms.has(value);
}

function ensureDateRange(dateFrom: string, dateTo: string) {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (!datePattern.test(dateFrom) || !datePattern.test(dateTo) || dateTo < dateFrom) {
    throw new BadRequestError('dateFrom and dateTo must be valid YYYY-MM-DD values');
  }
}

export class TelegramTrackingReports {
  constructor(private readonly spendReader: Pick<ReportDataReader, 'getDailySpendRows'> = new ReportDataReader()) {}

  async getAudienceSourceMetadata(
    scope: AdPulseTenantScope,
    options?: {
      chatConnectionIds?: string[];
    },
  ): Promise<AudienceSourceMetadata[]> {
    const { userId, workspaceId } = scope;
    const chats = await prisma.telegramChatConnection.findMany({
      where: {
        userId,
        workspaceId,
        isActive: true,
        chatType: { in: [...telegramAudienceChatTypes] },
        ...(options?.chatConnectionIds && options.chatConnectionIds.length > 0 ? { id: { in: options.chatConnectionIds } } : {}),
      },
      orderBy: [
        { chatType: 'asc' },
        { telegramChatTitle: 'asc' },
      ],
    });

    return chats.map((chat) => ({
      selectionId: chat.id,
      provider: 'telegram',
      providerLabel: 'Telegram',
      sourceId: chat.telegramChatId,
      sourceName: chat.telegramChatTitle,
      isSelected: true,
      status: 'CONNECTED',
      lastSyncedAt: null,
      metadata: null,
    }));
  }

  async getDailyAudienceRows(
    scope: AdPulseTenantScope,
    input: {
      dateFrom: string;
      dateTo: string;
      chatConnectionIds?: string[];
    },
  ): Promise<DailyAudienceRow[]> {
    const { userId, workspaceId } = scope;
    const chats = await prisma.telegramChatConnection.findMany({
      where: {
        userId,
        workspaceId,
        isActive: true,
        chatType: { in: [...telegramAudienceChatTypes] },
        ...(input.chatConnectionIds && input.chatConnectionIds.length > 0 ? { id: { in: input.chatConnectionIds } } : {}),
      },
      select: {
        id: true,
        telegramChatId: true,
        telegramChatTitle: true,
      },
      orderBy: { telegramChatTitle: 'asc' },
    });

    if (chats.length === 0) {
      return [];
    }

    const chatById = new Map(chats.map((chat) => [chat.id, chat] as const));
    const selectedIds = chats.map((chat) => chat.id);
    const eventDate = { gte: toUtcDay(input.dateFrom), lte: toUtcDay(input.dateTo) };
    const [aggregateRows, snapshots] = await Promise.all([
      prisma.telegramDailyAggregate.findMany({
        where: {
          userId, workspaceId, telegramChatConnectionId: { in: selectedIds }, date: eventDate,
          metricKey: { in: ['OBSERVED_JOINS', 'MEMBER_COUNT_TOTAL', 'MEMBER_COUNT_DELTA'] },
        },
        select: { date: true, metricKey: true, metricValue: true, telegramChatConnectionId: true },
      }),
      prisma.telegramInboundEvent.findMany({
        where: {
          userId, workspaceId, telegramChatConnectionId: { in: selectedIds }, eventDate,
          eventType: 'MEMBER_COUNT_SNAPSHOT', memberCount: { not: null },
        },
        select: { eventDate: true, memberCount: true, telegramChatConnectionId: true },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const rowsByKey = new Map<string, DailyAudienceRow>();
    const rowFor = (chatId: string | null, label: Date) => {
      const chat = chatId ? chatById.get(chatId) : undefined;
      if (!chat) return null;
      const date = label.toISOString().slice(0, 10);
      const key = `${date}:${chat.id}`;
      const row = rowsByKey.get(key) ?? {
        date, provider: 'telegram' as const, sourceId: chat.telegramChatId, sourceName: chat.telegramChatTitle,
        audienceCountEndOfDay: null, netNewAudience: null, newAudience: null,
      };
      rowsByKey.set(key, row);
      return row;
    };
    for (const aggregate of aggregateRows) {
      const row = rowFor(aggregate.telegramChatConnectionId, aggregate.date);
      if (!row) continue;
      // The legacy aggregator wrote zero when either daily snapshot was missing.
      if (aggregate.metricKey === 'MEMBER_COUNT_TOTAL' && aggregate.metricValue > 0) row.audienceCountEndOfDay = aggregate.metricValue;
      if (aggregate.metricKey === 'MEMBER_COUNT_DELTA' && aggregate.metricValue !== 0) row.netNewAudience = aggregate.metricValue;
      // A joined member is observable. A bot start does not establish membership.
      if (aggregate.metricKey === 'OBSERVED_JOINS' && aggregate.metricValue > 0) row.newAudience = aggregate.metricValue;
    }
    for (const snapshot of snapshots) {
      const row = rowFor(snapshot.telegramChatConnectionId, snapshot.eventDate);
      if (row) row.audienceCountEndOfDay = snapshot.memberCount;
    }

    return Array.from(rowsByKey.values()).sort((left, right) => {
      return left.date.localeCompare(right.date)
        || left.sourceName.localeCompare(right.sourceName)
        || left.sourceId.localeCompare(right.sourceId);
    });
  }

  async getReport(scope: AdPulseTenantScope, input: TelegramReportInput): Promise<TelegramReportResponse> {
    ensureDateRange(input.dateFrom, input.dateTo);
    const userId = scope.userId;
    const workspaceId = scope.workspaceId;

    const activeChats = await prisma.telegramChatConnection.findMany({
      where: {
        userId,
        workspaceId,
        isActive: true,
      },
      orderBy: [
        { chatType: 'asc' },
        { telegramChatTitle: 'asc' },
      ],
    });
    const selectedChatIds = new Set((input.chatConnectionIds || []).filter((id) => activeChats.some((chat) => chat.id === id)));
    const includeAllChats = selectedChatIds.size === 0;
    const selectedSources = new Set((input.sources || []).map((value) => value.trim()).filter(Boolean));
    const selectedAdPlatforms = new Set((input.adPlatforms || []).map((value) => value.trim().toLowerCase()).filter(Boolean));
    const selectedSupportedSpendPlatforms = Array.from(selectedAdPlatforms).filter(isSupportedSpendPlatform);
    const dates = listDateRangeDays({ start: input.dateFrom, end: input.dateTo });
    const spendScope = scope;

    const selectedReportChatIds = includeAllChats ? activeChats.map((chat) => chat.id) : Array.from(selectedChatIds);

    const [lifecycleEvents, snapshots, trackedLinks, spendResult] = await Promise.all([
      selectedReportChatIds.length > 0
        ? prisma.telegramInboundEvent.findMany({
            where: {
              userId,
              workspaceId,
              telegramChatConnectionId: { in: selectedReportChatIds },
              eventType: { in: ['CHANNEL_JOIN', 'BOT_START'] },
            },
            include: {
              trackedLink: true,
              chatConnection: true,
            },
            orderBy: [
              { occurredAt: 'asc' },
              { createdAt: 'asc' },
            ],
          })
        : Promise.resolve([]),
      prisma.telegramInboundEvent.findMany({
        where: {
          userId,
          workspaceId,
          eventType: 'MEMBER_COUNT_SNAPSHOT',
          eventDate: { lte: toUtcDay(input.dateTo) },
        },
        include: { chatConnection: true },
        orderBy: [
          { eventDate: 'asc' },
          { occurredAt: 'asc' },
        ],
      }),
      prisma.telegramTrackedLink.findMany({
        where: { userId, workspaceId },
        select: { source: true, adPlatform: true },
      }),
      this.spendReader.getDailySpendRows(spendScope, {
        startDate: input.dateFrom,
        endDate: input.dateTo,
        spendProviders: selectedSupportedSpendPlatforms
          .map((platform) => normalizeSpendProviderFromPlatform(platform as 'meta' | 'google' | 'tiktok' | 'linkedin' | 'reddit')),
      }),
    ]);

    const spendByDate = new Map<string, number>(dates.map((date) => [date, 0]));
    const spendRows = selectedAdPlatforms.size > 0 && selectedSupportedSpendPlatforms.length === 0
      ? []
      : spendResult.rows;
    spendRows.forEach((row) => {
      spendByDate.set(row.date, (spendByDate.get(row.date) || 0) + row.amount);
    });

    const newUsersByDate = new Map<string, number>(dates.map((date) => [date, 0]));
    const newChannelSubscribersByDate = new Map<string, number>(dates.map((date) => [date, 0]));
    const newBotUsersByDate = new Map<string, number>(dates.map((date) => [date, 0]));
    const memberDeltaByDate = new Map<string, number>(dates.map((date) => [date, 0]));
    const newUsersByChatDate = new Map<string, Map<string, Set<string>>>();
    const { firstTelegramEventByUser, firstChannelJoinByChatUser, firstBotStartByChatUser } = buildTelegramFirstSeenMaps(
      lifecycleEvents as TelegramUserLifecycleEvent[],
    );

    const eventMatchesFilters = (event: TelegramUserLifecycleEvent) => {
      if (selectedSources.size > 0) {
        const source = event.trackedLink?.source?.trim() || null;
        if (!source || !selectedSources.has(source)) {
          return false;
        }
      }

      if (selectedAdPlatforms.size > 0) {
        const adPlatform = event.trackedLink?.adPlatform?.trim().toLowerCase() || null;
        if (!adPlatform || !selectedAdPlatforms.has(adPlatform)) {
          return false;
        }
      }

      return true;
    };

    firstTelegramEventByUser.forEach((event) => {
      if (!eventMatchesFilters(event)) {
        return;
      }

      const date = event.eventDate.toISOString().slice(0, 10);
      if (date < input.dateFrom || date > input.dateTo) {
        return;
      }

      newUsersByDate.set(date, (newUsersByDate.get(date) || 0) + 1);
    });

    firstChannelJoinByChatUser.forEach((event, chatUserKey) => {
      if (!event.telegramChatConnectionId || !eventMatchesFilters(event)) {
        return;
      }

      const date = event.eventDate.toISOString().slice(0, 10);
      if (date < input.dateFrom || date > input.dateTo) {
        return;
      }

      const chatId = event.telegramChatConnectionId;
      const userKey = chatUserKey.slice(chatId.length + 1);
      newChannelSubscribersByDate.set(date, (newChannelSubscribersByDate.get(date) || 0) + 1);
      const perChatNewUsers = newUsersByChatDate.get(date) || new Map<string, Set<string>>();
      uniqueCount(perChatNewUsers, chatId, userKey);
      newUsersByChatDate.set(date, perChatNewUsers);
    });

    firstBotStartByChatUser.forEach((event, chatUserKey) => {
      if (!event.telegramChatConnectionId || !eventMatchesFilters(event)) {
        return;
      }

      const date = event.eventDate.toISOString().slice(0, 10);
      if (date < input.dateFrom || date > input.dateTo) {
        return;
      }

      const chatId = event.telegramChatConnectionId;
      const userKey = chatUserKey.slice(chatId.length + 1);
      newBotUsersByDate.set(date, (newBotUsersByDate.get(date) || 0) + 1);
      const perChatNewUsers = newUsersByChatDate.get(date) || new Map<string, Set<string>>();
      uniqueCount(perChatNewUsers, chatId, userKey);
      newUsersByChatDate.set(date, perChatNewUsers);
    });

    const selectedSnapshotChatIds = includeAllChats ? new Set(activeChats.map((chat) => chat.id)) : selectedChatIds;
    const latestSnapshotByChatDate = new Map<string, Map<string, number>>();
    const previousSnapshotByChatDate = new Map<string, Map<string, number>>();

    for (const chat of activeChats) {
      if (!selectedSnapshotChatIds.has(chat.id)) {
        continue;
      }

      const chatSnapshots = snapshots.filter((snapshot) => snapshot.telegramChatConnectionId === chat.id && snapshot.memberCount !== null);
      let previousMemberCount: number | null = null;

      for (const date of dates) {
        const snapshotOnDate = chatSnapshots.filter((snapshot) => snapshot.eventDate.toISOString().slice(0, 10) === date).pop() || null;
        if (snapshotOnDate && snapshotOnDate.memberCount !== null) {
          const latestForDate = latestSnapshotByChatDate.get(date) || new Map<string, number>();
          latestForDate.set(chat.id, snapshotOnDate.memberCount);
          latestSnapshotByChatDate.set(date, latestForDate);

          const previousForDate = previousSnapshotByChatDate.get(date) || new Map<string, number>();
          if (previousMemberCount !== null) {
            previousForDate.set(chat.id, previousMemberCount);
          }
          previousSnapshotByChatDate.set(date, previousForDate);
          previousMemberCount = snapshotOnDate.memberCount;
        }
      }
    }

    dates.forEach((date) => {
      const latestByChat = latestSnapshotByChatDate.get(date) || new Map<string, number>();
      const previousByChat = previousSnapshotByChatDate.get(date) || new Map<string, number>();
      let delta = 0;

      latestByChat.forEach((memberCount, chatId) => {
        const previous = previousByChat.get(chatId);
        if (previous !== undefined) {
          delta += memberCount - previous;
        }
      });

      memberDeltaByDate.set(date, delta);
    });

    const aggregateChats = input.aggregateChats ?? true;
    const audienceSeries: AudienceGrowthVsSpendSeries[] = aggregateChats
      ? [{
          key: 'telegram_new_users',
          label: 'New Telegram users',
          type: 'audience_growth',
          data: dates.map((date) => ({ date, value: newUsersByDate.get(date) || 0 })),
        }]
      : activeChats
        .filter((chat) => includeAllChats || selectedChatIds.has(chat.id))
        .map((chat) => ({
          key: `telegram_chat:${chat.id}`,
          label: chat.telegramChatTitle,
          type: 'audience_growth',
          sourceId: chat.id,
          sourceName: chat.telegramChatTitle,
          data: dates.map((date) => ({ date, value: sizeForKey(newUsersByChatDate.get(date) || new Map(), chat.id) })),
        } satisfies AudienceGrowthVsSpendSeries));

    const points = dates.map((date) => ({
      date,
      spend: spendByDate.get(date) || 0,
      newUsers: newUsersByDate.get(date) || 0,
      newChannelSubscribers: newChannelSubscribersByDate.get(date) || 0,
      newBotUsers: newBotUsersByDate.get(date) || 0,
      memberCountDelta: memberDeltaByDate.get(date) || 0,
    }));

    const chatFilters: TelegramReportFilterChatResponse[] = activeChats.map((chat) => ({
      id: chat.id,
      label: chat.telegramChatTitle,
      chatType: telegramChatTypeDbToSlug[chat.chatType],
    }));

    const uniqueSources = Array.from(new Set(trackedLinks.map((link) => link.source?.trim()).filter((value): value is string => Boolean(value)))).sort((left, right) => left.localeCompare(right));
    const uniqueAdPlatforms = Array.from(new Set(trackedLinks.map((link) => link.adPlatform?.trim().toLowerCase()).filter((value): value is string => Boolean(value)))).sort((left, right) => left.localeCompare(right));

    return {
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      currency: spendResult.currency,
      summary: {
        newUsers: points.reduce((sum, point) => sum + point.newUsers, 0),
        newChannelSubscribers: points.reduce((sum, point) => sum + point.newChannelSubscribers, 0),
        newBotUsers: points.reduce((sum, point) => sum + point.newBotUsers, 0),
        memberCountDelta: points.reduce((sum, point) => sum + point.memberCountDelta, 0),
      },
      points,
      series: [
        {
          key: 'telegram_spend',
          label: 'Ad spend',
          type: 'spend',
          data: dates.map((date) => ({ date, value: spendByDate.get(date) || 0 })),
        },
        ...audienceSeries,
      ],
      filters: {
        chats: chatFilters,
        sources: uniqueSources,
        adPlatforms: uniqueAdPlatforms,
      },
    };
  }
}
