

export type TelegramUserLifecycleEvent = {
  eventType: 'CHANNEL_JOIN' | 'BOT_START';
  telegramUserId: string | null;
  dedupeKey: string;
  eventDate: Date;
  occurredAt?: Date | null;
  telegramChatConnectionId: string | null;
  trackedLink?: {
    source: string | null;
    adPlatform: string | null;
  } | null;
};

export const telegramAudienceChatTypes = ['CHANNEL', 'SUPERGROUP'] as const;

export function uniqueCount(map: Map<string, Set<string>>, key: string, value: string) {
  const current = map.get(key) || new Set<string>();
  current.add(value);
  map.set(key, current);
}

export function sizeForKey(map: Map<string, Set<string>>, key: string) {
  return map.get(key)?.size || 0;
}

function getTelegramLifecycleUserKey(event: Pick<TelegramUserLifecycleEvent, 'telegramUserId' | 'dedupeKey'>) {
  return event.telegramUserId || event.dedupeKey;
}

function getTelegramLifecycleEventTime(event: Pick<TelegramUserLifecycleEvent, 'occurredAt' | 'eventDate'>) {
  return (event.occurredAt || event.eventDate).getTime();
}

function isEarlierTelegramLifecycleEvent(
  candidate: Pick<TelegramUserLifecycleEvent, 'occurredAt' | 'eventDate' | 'dedupeKey'>,
  existing: Pick<TelegramUserLifecycleEvent, 'occurredAt' | 'eventDate' | 'dedupeKey'>,
) {
  const candidateTime = getTelegramLifecycleEventTime(candidate);
  const existingTime = getTelegramLifecycleEventTime(existing);
  if (candidateTime !== existingTime) {
    return candidateTime < existingTime;
  }

  return candidate.dedupeKey < existing.dedupeKey;
}

function setFirstTelegramLifecycleEvent<T extends TelegramUserLifecycleEvent>(map: Map<string, T>, key: string, event: T) {
  const existing = map.get(key);
  if (!existing || isEarlierTelegramLifecycleEvent(event, existing)) {
    map.set(key, event);
  }
}

export function buildTelegramFirstSeenMaps<T extends TelegramUserLifecycleEvent>(events: T[]) {
  const firstTelegramEventByUser = new Map<string, T>();
  const firstChannelJoinByChatUser = new Map<string, T>();
  const firstBotStartByChatUser = new Map<string, T>();

  events.forEach((event) => {
    const userKey = getTelegramLifecycleUserKey(event);
    setFirstTelegramLifecycleEvent(firstTelegramEventByUser, userKey, event);

    if (!event.telegramChatConnectionId) {
      return;
    }

    const chatUserKey = `${event.telegramChatConnectionId}:${userKey}`;
    if (event.eventType === 'CHANNEL_JOIN') {
      setFirstTelegramLifecycleEvent(firstChannelJoinByChatUser, chatUserKey, event);
      return;
    }

    setFirstTelegramLifecycleEvent(firstBotStartByChatUser, chatUserKey, event);
  });

  return {
    firstTelegramEventByUser,
    firstChannelJoinByChatUser,
    firstBotStartByChatUser,
  };
}
