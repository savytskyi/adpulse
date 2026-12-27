import {
  buildTelegramWebhookDedupeKey,
  detectTelegramChatMemberJoin,
  isTelegramStartCommand,
  normalizeMyChatMemberUpdate,
  normalizeTelegramUpdate,
  parseTelegramStartParameter,
} from '../../../modules/adPulse/telegram/telegramTrackingWebhook';

describe('telegramTrackingWebhook', () => {
  it('parses /start parameters for bot tracking', () => {
    expect(parseTelegramStartParameter('/start link_123')).toBe('link_123');
    expect(parseTelegramStartParameter('/start')).toBeNull();
    expect(parseTelegramStartParameter('/start@adpulse_bot campaign-1')).toBe('campaign-1');
    expect(parseTelegramStartParameter('/start invalid token')).toBeNull();
    expect(parseTelegramStartParameter(`/start ${'a'.repeat(129)}`)).toBeNull();
    expect(isTelegramStartCommand('/start@adpulse_bot campaign-1')).toBe(true);
    expect(isTelegramStartCommand('/start invalid token')).toBe(false);
    expect(isTelegramStartCommand('/help campaign-1')).toBe(false);
  });

  it('detects chat_member join transitions from left to member', () => {
    expect(detectTelegramChatMemberJoin({
      old_chat_member: { status: 'left' },
      new_chat_member: { status: 'member' },
    })).toBe(true);

    expect(detectTelegramChatMemberJoin({
      old_chat_member: { status: 'member' },
      new_chat_member: { status: 'member' },
    })).toBe(false);
  });

  it('normalizes chat joins and bot starts into internal events', () => {
    expect(normalizeTelegramUpdate({
      update_id: 101,
      chat_member: {
        date: 1713782400,
        chat: { id: -1001, type: 'channel', title: 'Growth Channel', username: 'growthdaily' },
        old_chat_member: { status: 'left' },
        new_chat_member: { status: 'member', user: { id: 55 } },
        invite_link: { invite_link: 'https://t.me/+invitehash', name: 'adpulse_1' },
      },
    })).toEqual([
      expect.objectContaining({
        eventType: 'channel_join',
        telegramUserId: '55',
        telegramChatId: '-1001',
        telegramChatTitle: 'Growth Channel',
        telegramChatUsername: 'growthdaily',
        inviteLinkUrl: 'https://t.me/+invitehash',
        inviteLinkName: 'adpulse_1',
      }),
    ]);

    expect(normalizeTelegramUpdate({
      update_id: 102,
      message: {
        date: 1713782400,
        text: '/start link_123',
        chat: { id: 999, type: 'private', username: 'person_1' },
        from: { id: 77 },
      },
    })).toEqual([
      expect.objectContaining({
        eventType: 'bot_start',
        telegramUserId: '77',
        telegramChatId: '999',
        startParameter: 'link_123',
      }),
    ]);
  });

  it('normalizes join requests with invite link context', () => {
    expect(normalizeTelegramUpdate({
      update_id: 103,
      chat_join_request: {
        date: 1713782500,
        chat: { id: -1002, type: 'supergroup', title: 'Private Community', username: 'private_growth' },
        from: { id: 88 },
        invite_link: { invite_link: 'https://t.me/+joinhash', name: 'spring-campaign' },
      },
    })).toEqual([
      expect.objectContaining({
        eventType: 'join_request',
        occurredAt: new Date('2024-04-22T10:41:40.000Z'),
        telegramUserId: '88',
        telegramChatId: '-1002',
        telegramChatTitle: 'Private Community',
        telegramChatUsername: 'private_growth',
        inviteLinkUrl: 'https://t.me/+joinhash',
        inviteLinkName: 'spring-campaign',
        startParameter: null,
      }),
    ]);
  });

  it('normalizes private customer bot messages without storing message text in the normalized event', () => {
    expect(normalizeTelegramUpdate({
      update_id: 106,
      message: {
        message_id: 5001,
        date: 1713782600,
        text: 'Please tell me more',
        chat: { id: 999, type: 'private', username: 'person_1' },
        from: { id: 77, first_name: 'Pat', last_name: 'Buyer', username: 'person_1' },
      },
    })).toEqual([
      expect.objectContaining({
        eventType: 'private_message',
        telegramUserId: '77',
        telegramChatId: '999',
        messageId: '5001',
        telegramUsername: 'person_1',
        telegramDisplayName: 'Pat Buyer',
        startParameter: null,
      }),
    ]);
  });

  it('defaults missing Telegram message timestamps to the ingestion time instead of Unix epoch', () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-04-23T12:00:00.000Z'));

    try {
      expect(normalizeTelegramUpdate({
        update_id: 112,
        message: {
          text: 'Hello',
          chat: { id: 999, type: 'private' },
          from: { id: 77 },
        },
      })).toEqual([
        expect.objectContaining({
          eventType: 'private_message',
          occurredAt: new Date('2024-04-23T12:00:00.000Z'),
        }),
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ignores updates that do not represent supported tracking events', () => {
    expect(normalizeTelegramUpdate({
      update_id: 104,
      message: {
        date: 1713782400,
        text: '/start link_123',
        chat: { id: -1003, type: 'group', title: 'Group Chat' },
        from: { id: 77 },
      },
    })).toEqual([]);

    expect(normalizeTelegramUpdate({
      update_id: 105,
      chat_member: {
        date: 1713782400,
        chat: { id: -1001, type: 'channel', title: 'Growth Channel' },
        old_chat_member: { status: 'member' },
        new_chat_member: { status: 'member', user: { id: 55 } },
      },
    })).toEqual([]);
  });

  it('normalizes bot membership updates across chat types and active states', () => {
    expect(normalizeMyChatMemberUpdate({
      update_id: 107,
      my_chat_member: {
        chat: { id: -1001, type: 'channel', title: 'Broadcast Channel', username: 'broadcast' },
        new_chat_member: { status: 'administrator' },
      },
    })).toEqual({
      telegramChatId: '-1001',
      telegramChatTitle: 'Broadcast Channel',
      telegramChatUsername: 'broadcast',
      chatType: 'channel',
      isActive: true,
    });

    expect(normalizeMyChatMemberUpdate({
      update_id: 108,
      my_chat_member: {
        chat: { id: -1002, type: 'supergroup', title: 'Community', username: undefined },
        new_chat_member: { status: 'creator' },
      },
    })).toEqual(expect.objectContaining({
      telegramChatId: '-1002',
      chatType: 'supergroup',
      isActive: true,
    }));

    expect(normalizeMyChatMemberUpdate({
      update_id: 109,
      my_chat_member: {
        chat: { id: 1234, type: 'private' },
        new_chat_member: { status: 'left' },
      },
    })).toEqual(expect.objectContaining({
      telegramChatId: '1234',
      telegramChatTitle: null,
      telegramChatUsername: null,
      chatType: 'bot',
      isActive: false,
    }));

    expect(normalizeMyChatMemberUpdate({
      update_id: 110,
      my_chat_member: {
        chat: { id: -1004, type: 'group', title: 'Small Group' },
        new_chat_member: { status: 'kicked' },
      },
    })).toEqual(expect.objectContaining({
      chatType: null,
      isActive: false,
    }));

    expect(normalizeMyChatMemberUpdate({ update_id: 111 })).toBeNull();
  });

  it('builds stable dedupe keys per bot key and update', () => {
    expect(buildTelegramWebhookDedupeKey('shared', 42, 'channel_join')).toBe('shared:42:channel_join');
  });
});
