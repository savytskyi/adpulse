import type {
  TelegramChatType,
  TelegramConnectionMethod,
  TelegramDestinationType,
} from '../../../generated/prisma/client';
import type { AudienceGrowthVsSpendSeries } from '../socialAudienceTypes';

export type TelegramIntegrationModeSlug = 'shared_bot' | 'user_bot_token';
export type TelegramForwardingStatusSlug = 'not_configured' | 'configured';
export type TelegramChatTypeSlug = 'channel' | 'supergroup' | 'bot';
export type TelegramConnectionMethodSlug = 'username' | 'bot_start';
export type TelegramDestinationTypeSlug = 'channel' | 'bot' | 'external';
export type TelegramEventTypeSlug = 'channel_join' | 'join_request' | 'bot_start' | 'private_message' | 'outbound_message' | 'member_count_snapshot';
export type TelegramMetricKeySlug = 'acquired_users' | 'observed_joins' | 'bot_starts' | 'member_count_delta' | 'member_count_total';

export const telegramChatTypeDbToSlug: Record<TelegramChatType, TelegramChatTypeSlug> = {
  CHANNEL: 'channel',
  SUPERGROUP: 'supergroup',
  BOT: 'bot',
};

export const telegramConnectionMethodDbToSlug: Record<TelegramConnectionMethod, TelegramConnectionMethodSlug> = {
  USERNAME: 'username',
  BOT_START: 'bot_start',
};

export const telegramDestinationTypeDbToSlug: Record<TelegramDestinationType, TelegramDestinationTypeSlug> = {
  CHANNEL: 'channel',
  BOT: 'bot',
  EXTERNAL: 'external',
};

export interface TelegramChatConnectionItemResponse {
  id: string;
  telegramChatId: string;
  telegramChatUsername: string | null;
  telegramChatTitle: string;
  chatType: TelegramChatTypeSlug;
  isActive: boolean;
  connectionMethod: TelegramConnectionMethodSlug;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramTrackedLinkItemResponse {
  id: string;
  telegramChatConnectionId: string;
  telegramChatId: string;
  telegramChatTitle: string;
  telegramChatUsername: string | null;
  chatType: TelegramChatTypeSlug;
  inviteLinkUrl: string | null;
  redirectUrl: string;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  adPlatform: string | null;
  adAccountId: string | null;
  campaignId: string | null;
  adSetId: string | null;
  adId: string | null;
  destinationType: TelegramDestinationTypeSlug;
  destinationUrl: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramSettingsResponse {
  provider: 'telegram';
  customerBotUsername: string | null;
  customerBotForwardingStatus: TelegramForwardingStatusSlug;
  customerBotConfiguredAt: string | null;
  customerBotForwardingUrl: string;
  customerBotForwardingSecret: string | null;
  channelTrackerBotUsername: string | null;
  channels: TelegramChatConnectionItemResponse[];
}

export interface TelegramReportSummaryResponse {
  newUsers: number;
  newChannelSubscribers: number;
  newBotUsers: number;
  memberCountDelta: number;
}

export interface TelegramReportDailyPointResponse {
  date: string;
  spend: number;
  newUsers: number;
  newChannelSubscribers: number;
  newBotUsers: number;
  memberCountDelta: number;
}

export interface TelegramReportFilterChatResponse {
  id: string;
  label: string;
  chatType: TelegramChatTypeSlug;
}

export interface TelegramReportResponse {
  dateFrom: string;
  dateTo: string;
  currency: string | null;
  summary: TelegramReportSummaryResponse;
  points: TelegramReportDailyPointResponse[];
  series: AudienceGrowthVsSpendSeries[];
  filters: {
    chats: TelegramReportFilterChatResponse[];
    sources: string[];
    adPlatforms: string[];
  };
}
