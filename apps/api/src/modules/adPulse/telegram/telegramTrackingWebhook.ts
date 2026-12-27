import type { TelegramEventTypeSlug, TelegramChatTypeSlug } from './telegramTrackingTypes';

type TelegramUser = {
  id?: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
};

type TelegramChat = {
  id?: number;
  type?: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
};

type TelegramInviteLink = {
  invite_link?: string;
  name?: string;
};

type TelegramChatMember = {
  status?: string;
  user?: TelegramUser;
};

type TelegramChatMemberUpdate = {
  date?: number;
  chat?: TelegramChat;
  invite_link?: TelegramInviteLink;
  old_chat_member?: TelegramChatMember;
  new_chat_member?: TelegramChatMember;
};

export interface TelegramWebhookUpdate {
  update_id: number;
  message?: {
    message_id?: number;
    date?: number;
    text?: string;
    caption?: string;
    chat?: TelegramChat;
    from?: TelegramUser;
    animation?: unknown;
    audio?: unknown;
    document?: unknown;
    photo?: unknown;
    sticker?: unknown;
    video?: unknown;
    voice?: unknown;
  };
  chat_member?: TelegramChatMemberUpdate;
  my_chat_member?: TelegramChatMemberUpdate;
  chat_join_request?: {
    date?: number;
    chat?: TelegramChat;
    from?: TelegramUser;
    invite_link?: TelegramInviteLink;
  };
}

export interface NormalizedTelegramEvent {
  eventType: TelegramEventTypeSlug;
  occurredAt: Date;
  telegramUserId: string | null;
  telegramChatId: string;
  telegramChatTitle: string | null;
  telegramChatUsername: string | null;
  inviteLinkUrl: string | null;
  inviteLinkName: string | null;
  startParameter: string | null;
  memberCount: number | null;
  messageId: string | null;
  telegramUsername: string | null;
  telegramDisplayName: string | null;
}

export interface NormalizedTelegramMembershipUpdate {
  telegramChatId: string;
  telegramChatTitle: string | null;
  telegramChatUsername: string | null;
  chatType: TelegramChatTypeSlug | null;
  isActive: boolean;
}

function toDate(unixSeconds?: number) {
  return typeof unixSeconds === 'number' && Number.isFinite(unixSeconds) && unixSeconds > 0
    ? new Date(unixSeconds * 1000)
    : new Date();
}

function normalizeChatType(value?: TelegramChat['type']): TelegramChatTypeSlug | null {
  if (value === 'channel') {
    return 'channel';
  }

  if (value === 'supergroup') {
    return 'supergroup';
  }

  if (value === 'private') {
    return 'bot';
  }

  return null;
}

function normalizeTelegramDisplayName(user?: TelegramUser) {
  return [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || null;
}

function hasPrivateMessageContent(message?: TelegramWebhookUpdate['message']) {
  return Boolean(
    message?.text
    || message?.caption
    || message?.animation
    || message?.audio
    || message?.document
    || message?.photo
    || message?.sticker
    || message?.video
    || message?.voice,
  );
}

export function parseTelegramStartParameter(text?: string | null) {
  const trimmed = text?.trim() || '';
  const match = trimmed.match(/^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{1,128}))?$/);
  return match?.[1] || null;
}

export function isTelegramStartCommand(text?: string | null) {
  return /^\/start(?:@\w+)?(?:\s+[A-Za-z0-9_-]{1,128})?$/.test(text?.trim() || '');
}

export function detectTelegramChatMemberJoin(update?: TelegramChatMemberUpdate) {
  const oldStatus = update?.old_chat_member?.status;
  const newStatus = update?.new_chat_member?.status;
  const joinedStatuses = new Set(['member', 'administrator', 'creator']);
  const leftStatuses = new Set(['left', 'kicked']);

  return Boolean(oldStatus && newStatus && leftStatuses.has(oldStatus) && joinedStatuses.has(newStatus));
}

export function normalizeTelegramUpdate(update: TelegramWebhookUpdate): NormalizedTelegramEvent[] {
  if (update.chat_member && detectTelegramChatMemberJoin(update.chat_member) && update.chat_member.chat?.id) {
    return [{
      eventType: 'channel_join',
      occurredAt: toDate(update.chat_member.date),
      telegramUserId: update.chat_member.new_chat_member?.user?.id ? String(update.chat_member.new_chat_member.user.id) : null,
      telegramChatId: String(update.chat_member.chat.id),
      telegramChatTitle: update.chat_member.chat.title || null,
      telegramChatUsername: update.chat_member.chat.username || null,
      inviteLinkUrl: update.chat_member.invite_link?.invite_link || null,
      inviteLinkName: update.chat_member.invite_link?.name || null,
      startParameter: null,
      memberCount: null,
      messageId: null,
      telegramUsername: null,
      telegramDisplayName: null,
    }];
  }

  if (update.chat_join_request?.chat?.id) {
    return [{
      eventType: 'join_request',
      occurredAt: toDate(update.chat_join_request.date),
      telegramUserId: update.chat_join_request.from?.id ? String(update.chat_join_request.from.id) : null,
      telegramChatId: String(update.chat_join_request.chat.id),
      telegramChatTitle: update.chat_join_request.chat.title || null,
      telegramChatUsername: update.chat_join_request.chat.username || null,
      inviteLinkUrl: update.chat_join_request.invite_link?.invite_link || null,
      inviteLinkName: update.chat_join_request.invite_link?.name || null,
      startParameter: null,
      memberCount: null,
      messageId: null,
      telegramUsername: update.chat_join_request.from?.username || null,
      telegramDisplayName: normalizeTelegramDisplayName(update.chat_join_request.from),
    }];
  }

  if (update.message?.chat?.id && update.message.chat.type === 'private' && update.message.from?.id && !update.message.from.is_bot && isTelegramStartCommand(update.message.text)) {
    return [{
      eventType: 'bot_start',
      occurredAt: toDate(update.message.date),
      telegramUserId: update.message.from?.id ? String(update.message.from.id) : null,
      telegramChatId: String(update.message.chat.id),
      telegramChatTitle: update.message.chat.title || null,
      telegramChatUsername: update.message.chat.username || null,
      inviteLinkUrl: null,
      inviteLinkName: null,
      startParameter: parseTelegramStartParameter(update.message.text),
      memberCount: null,
      messageId: update.message.message_id ? String(update.message.message_id) : null,
      telegramUsername: update.message.from.username || update.message.chat.username || null,
      telegramDisplayName: normalizeTelegramDisplayName(update.message.from),
    }];
  }

  if (update.message?.chat?.id && update.message.chat.type === 'private' && update.message.from?.id && !update.message.from.is_bot && hasPrivateMessageContent(update.message)) {
    return [{
      eventType: 'private_message',
      occurredAt: toDate(update.message.date),
      telegramUserId: String(update.message.from.id),
      telegramChatId: String(update.message.chat.id),
      telegramChatTitle: update.message.chat.title || null,
      telegramChatUsername: update.message.chat.username || null,
      inviteLinkUrl: null,
      inviteLinkName: null,
      startParameter: null,
      memberCount: null,
      messageId: update.message.message_id ? String(update.message.message_id) : null,
      telegramUsername: update.message.from.username || update.message.chat.username || null,
      telegramDisplayName: normalizeTelegramDisplayName(update.message.from),
    }];
  }

  return [];
}

export function normalizeMyChatMemberUpdate(update: TelegramWebhookUpdate): NormalizedTelegramMembershipUpdate | null {
  if (!update.my_chat_member?.chat?.id) {
    return null;
  }

  const nextStatus = update.my_chat_member.new_chat_member?.status;
  return {
    telegramChatId: String(update.my_chat_member.chat.id),
    telegramChatTitle: update.my_chat_member.chat.title || null,
    telegramChatUsername: update.my_chat_member.chat.username || null,
    chatType: normalizeChatType(update.my_chat_member.chat.type),
    isActive: nextStatus === 'administrator' || nextStatus === 'creator' || nextStatus === 'member',
  };
}

export function buildTelegramWebhookDedupeKey(botKey: string, updateId: number, eventType: TelegramEventTypeSlug) {
  return `${botKey}:${updateId}:${eventType}`;
}
