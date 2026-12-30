import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { toUtcDay, zonedDateString } from './telegramTrackingUtils';
import { requireStoredWorkspaceId, getUserTimeZone } from './telegramTrackingScope';
import { resolveChannelTrackerBotContext } from './telegramChannelTracker';
import { hasActiveWorkspaceSubscription, workspaceSubscriptionMaintenanceOptions } from '../workspace/subscriptionAccess';
import { rebuildDailyAggregates } from './telegramDailyAggregates';

export async function recordDailyMemberCountSnapshots(signal?: AbortSignal) {
  signal?.throwIfAborted();

  const channels = await prisma.telegramChatConnection.findMany({
    where: {
      isActive: true,
      chatType: { in: ['CHANNEL', 'SUPERGROUP'] },
    },
    include: {
      telegramIntegration: true,
    },
    orderBy: { updatedAt: 'asc' },
  });

  signal?.throwIfAborted();

  const rebuiltDates = new Map<string, Set<string>>();

  for (const channel of channels) {
    signal?.throwIfAborted();

    try {
      if (!await hasActiveWorkspaceSubscription(
        { id: requireStoredWorkspaceId(channel.workspaceId), ownerUserId: channel.userId }, workspaceSubscriptionMaintenanceOptions,
      )) continue;
      const botContext = await resolveChannelTrackerBotContext();
      signal?.throwIfAborted();
      const timeZone = await getUserTimeZone(channel.userId, channel.workspaceId);
      signal?.throwIfAborted();
      const occurredAt = new Date();
      const eventDateString = zonedDateString(occurredAt, timeZone);
      const eventDate = toUtcDay(eventDateString);
      const dedupeKey = `snapshot:${channel.id}:${eventDateString}`;
      const memberCount = await botContext.client.getChatMemberCount(channel.telegramChatId);
      signal?.throwIfAborted();

      await prisma.telegramInboundEvent.upsert({
        where: {
          workspaceId_dedupeKey: {
            workspaceId: requireStoredWorkspaceId(channel.workspaceId),
            dedupeKey,
          },
        },
        update: {
          memberCount,
          occurredAt,
          rawPayload: { memberCount, source: 'scheduler' } as Prisma.InputJsonValue,
        },
        create: {
          userId: channel.userId,
          workspaceId: requireStoredWorkspaceId(channel.workspaceId),
          telegramIntegrationId: channel.telegramIntegrationId,
          telegramChatConnectionId: channel.id,
          eventType: 'MEMBER_COUNT_SNAPSHOT',
          telegramChatId: channel.telegramChatId,
          memberCount,
          occurredAt,
          eventDate,
          rawPayload: { memberCount, source: 'scheduler' } as Prisma.InputJsonValue,
          dedupeKey,
        },
      });
      signal?.throwIfAborted();

      const scopeKey = `${channel.userId}:${requireStoredWorkspaceId(channel.workspaceId)}`;
      const userDates = rebuiltDates.get(scopeKey) || new Set<string>();
      userDates.add(eventDateString);
      rebuiltDates.set(scopeKey, userDates);
    } catch (error) {
      if (signal?.aborted && error === signal.reason) {
        throw error;
      }

      logger.warn('telegram_member_count_snapshot_failed', {
        userId: channel.userId,
        telegramChatId: channel.telegramChatId,
        message: error instanceof Error ? error.message : 'Unknown snapshot error',
      });
    }
  }

  for (const [scopeKey, dates] of rebuiltDates.entries()) {
    const [userId, workspaceId] = scopeKey.split(':') as [string, string];
    for (const date of dates) {
      signal?.throwIfAborted();
      await rebuildDailyAggregates(userId, workspaceId, date);
    }
  }

  logger.info('telegram_member_count_snapshots_completed', {
    workspaceCount: rebuiltDates.size,
  });

  return rebuiltDates;
}
