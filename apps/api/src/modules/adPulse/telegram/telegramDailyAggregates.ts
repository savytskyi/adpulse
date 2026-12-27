import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { telegramChatTypeDbToSlug } from './telegramTrackingTypes';
import { buildDimensionKey, toUtcDay } from './telegramTrackingUtils';
import {
  type TelegramUserLifecycleEvent,
  uniqueCount,
  sizeForKey,
  buildTelegramFirstSeenMaps,
} from './telegramTrackingLifecycle';

export async function rebuildDailyAggregates(userId: string, workspaceId: string, date: string) {
  const integration = await prisma.telegramIntegration.findUnique({
    where: { workspaceId },
    select: { id: true },
  });

  if (!integration) {
    return;
  }

  const targetDate = toUtcDay(date);
  const targetDateString = targetDate.toISOString().slice(0, 10);
  const events = await prisma.telegramInboundEvent.findMany({
    where: {
      userId,
      workspaceId,
      eventDate: { lte: targetDate },
      eventType: { in: ['CHANNEL_JOIN', 'BOT_START'] },
    },
    include: {
      chatConnection: true,
    },
    orderBy: [
      { occurredAt: 'asc' },
      { createdAt: 'asc' },
    ],
  });
  const snapshots = await prisma.telegramInboundEvent.findMany({
    where: {
      userId,
      workspaceId,
      eventType: 'MEMBER_COUNT_SNAPSHOT',
      eventDate: { lte: targetDate },
    },
    include: { chatConnection: true },
    orderBy: [
      { eventDate: 'asc' },
      { occurredAt: 'asc' },
    ],
  });

  const { firstTelegramEventByUser, firstChannelJoinByChatUser, firstBotStartByChatUser } = buildTelegramFirstSeenMaps(
    events as TelegramUserLifecycleEvent[],
  );
  const observedJoinsByChat = new Map<string, Set<string>>();
  const botStartsByChat = new Map<string, Set<string>>();
  let overallAcquiredUsers = 0;

  firstTelegramEventByUser.forEach((event) => {
    if (event.eventDate.toISOString().slice(0, 10) === targetDateString) {
      overallAcquiredUsers += 1;
    }
  });

  firstChannelJoinByChatUser.forEach((event, chatUserKey) => {
    if (!event.telegramChatConnectionId || event.eventDate.toISOString().slice(0, 10) !== targetDateString) {
      return;
    }

    const userKey = chatUserKey.slice(event.telegramChatConnectionId.length + 1);
    uniqueCount(observedJoinsByChat, event.telegramChatConnectionId, userKey);
  });

  firstBotStartByChatUser.forEach((event, chatUserKey) => {
    if (!event.telegramChatConnectionId || event.eventDate.toISOString().slice(0, 10) !== targetDateString) {
      return;
    }

    const userKey = chatUserKey.slice(event.telegramChatConnectionId.length + 1);
    uniqueCount(botStartsByChat, event.telegramChatConnectionId, userKey);
  });

  const latestSnapshotsByChat = new Map<string, number>();
  const previousSnapshotsByChat = new Map<string, number>();

  const snapshotsByChat = new Map<string, Array<{ eventDate: string; memberCount: number }>>();
  snapshots.forEach((snapshot) => {
    if (!snapshot.telegramChatConnectionId || snapshot.memberCount === null) {
      return;
    }

    const rows = snapshotsByChat.get(snapshot.telegramChatConnectionId) || [];
    rows.push({
      eventDate: snapshot.eventDate.toISOString().slice(0, 10),
      memberCount: snapshot.memberCount,
    });
    snapshotsByChat.set(snapshot.telegramChatConnectionId, rows);
  });

  snapshotsByChat.forEach((rows, chatId) => {
    let previous: number | null = null;
    for (const row of rows) {
      if (row.eventDate === targetDateString) {
        latestSnapshotsByChat.set(chatId, row.memberCount);
        if (previous !== null) {
          previousSnapshotsByChat.set(chatId, previous);
        }
      }
      if (row.eventDate <= targetDateString) {
        previous = row.memberCount;
      }
    }
  });

  const chatIds = new Set<string>([
    ...observedJoinsByChat.keys(),
    ...botStartsByChat.keys(),
    ...latestSnapshotsByChat.keys(),
  ]);

  const chatConnections = await prisma.telegramChatConnection.findMany({
    where: {
      id: { in: Array.from(chatIds) },
      workspaceId,
    },
  });
  const chatMap = new Map(chatConnections.map((chat) => [chat.id, chat]));
  const rows: Prisma.TelegramDailyAggregateCreateManyInput[] = [];

  let overallObservedJoins = 0;
  let overallBotStarts = 0;
  let overallMemberCountTotal = 0;
  let overallMemberCountDelta = 0;

  chatIds.forEach((chatId) => {
    const chat = chatMap.get(chatId);
    if (!chat) {
      return;
    }

    const observedJoins = sizeForKey(observedJoinsByChat, chatId);
    const botStarts = sizeForKey(botStartsByChat, chatId);
    const memberCountTotal = latestSnapshotsByChat.get(chatId) || 0;
    const memberCountDelta = latestSnapshotsByChat.has(chatId) && previousSnapshotsByChat.has(chatId)
      ? memberCountTotal - (previousSnapshotsByChat.get(chatId) || 0)
      : 0;
    const acquiredUsers = observedJoins + botStarts;
    const dimensions = {
      telegramChatConnectionId: chat.id,
      telegramChatId: chat.telegramChatId,
      chatType: telegramChatTypeDbToSlug[chat.chatType],
    };
    const dimensionKey = buildDimensionKey(dimensions);

    rows.push(
      {
        userId,
        workspaceId,
        telegramIntegrationId: integration.id,
        telegramChatConnectionId: chat.id,
        date: targetDate,
        metricKey: 'OBSERVED_JOINS',
        metricValue: observedJoins,
        dimensionKey,
        dimensions,
      },
      {
        userId,
        workspaceId,
        telegramIntegrationId: integration.id,
        telegramChatConnectionId: chat.id,
        date: targetDate,
        metricKey: 'BOT_STARTS',
        metricValue: botStarts,
        dimensionKey,
        dimensions,
      },
      {
        userId,
        workspaceId,
        telegramIntegrationId: integration.id,
        telegramChatConnectionId: chat.id,
        date: targetDate,
        metricKey: 'ACQUIRED_USERS',
        metricValue: acquiredUsers,
        dimensionKey,
        dimensions,
      },
      {
        userId,
        workspaceId,
        telegramIntegrationId: integration.id,
        telegramChatConnectionId: chat.id,
        date: targetDate,
        metricKey: 'MEMBER_COUNT_TOTAL',
        metricValue: memberCountTotal,
        dimensionKey,
        dimensions,
      },
      {
        userId,
        workspaceId,
        telegramIntegrationId: integration.id,
        telegramChatConnectionId: chat.id,
        date: targetDate,
        metricKey: 'MEMBER_COUNT_DELTA',
        metricValue: memberCountDelta,
        dimensionKey,
        dimensions,
      },
    );

    overallObservedJoins += observedJoins;
    overallBotStarts += botStarts;
    overallMemberCountTotal += memberCountTotal;
    overallMemberCountDelta += memberCountDelta;
  });

  rows.push(
    {
      userId,
      workspaceId,
      telegramIntegrationId: integration.id,
      date: targetDate,
      metricKey: 'OBSERVED_JOINS',
      metricValue: overallObservedJoins,
      dimensionKey: 'all',
      dimensions: Prisma.JsonNull,
    },
    {
      userId,
      workspaceId,
      telegramIntegrationId: integration.id,
      date: targetDate,
      metricKey: 'BOT_STARTS',
      metricValue: overallBotStarts,
      dimensionKey: 'all',
      dimensions: Prisma.JsonNull,
    },
    {
      userId,
      workspaceId,
      telegramIntegrationId: integration.id,
      date: targetDate,
      metricKey: 'ACQUIRED_USERS',
      metricValue: overallAcquiredUsers,
      dimensionKey: 'all',
      dimensions: Prisma.JsonNull,
    },
    {
      userId,
      workspaceId,
      telegramIntegrationId: integration.id,
      date: targetDate,
      metricKey: 'MEMBER_COUNT_TOTAL',
      metricValue: overallMemberCountTotal,
      dimensionKey: 'all',
      dimensions: Prisma.JsonNull,
    },
    {
      userId,
      workspaceId,
      telegramIntegrationId: integration.id,
      date: targetDate,
      metricKey: 'MEMBER_COUNT_DELTA',
      metricValue: overallMemberCountDelta,
      dimensionKey: 'all',
      dimensions: Prisma.JsonNull,
    },
  );

  await prisma.telegramDailyAggregate.deleteMany({
    where: {
      userId,
      workspaceId,
      date: targetDate,
    },
  });

  if (rows.length > 0) {
    await prisma.telegramDailyAggregate.createMany({
      data: rows,
    });
  }
}
