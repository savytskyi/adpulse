import {
  buildDimensionKey,
  buildTelegramChannelTrackerWebhookUrl,
  buildTelegramCustomerBotForwardingUrl,
  buildTelegramRedirectUrl,
  extractTelegramInviteHash,
  getTelegramPublicBaseUrl,
} from '../../../modules/adPulse/telegram/telegramTrackingUtils';
import {
  buildTelegramBotDeepLink,
  getConfiguredTelegramChannelTrackerBotToken,
  getConfiguredTelegramChannelTrackerBotUsername,
  getConfiguredTelegramReporterBotToken,
  getConfiguredTelegramReporterBotUsername,
  isValidTelegramUsername,
  normalizeTelegramUsername,
} from '../../../modules/adPulse/providers/telegramBots';

describe('telegramTrackingUtils bot configuration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN;
    delete process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME;
    delete process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN;
    delete process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME;
    delete process.env.TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN;
    delete process.env.TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME;
    delete process.env.TELEGRAM_REPORTER_BOT_TOKEN;
    delete process.env.TELEGRAM_REPORTER_BOT_USERNAME;
    delete process.env.BACKEND_URL;
    delete process.env.FRONTEND_URL;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('uses separate configured Telegram bot credentials for each bot role', () => {
    process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN = 'reporter-token';
    process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME = 'reporter_bot';
    process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN = 'tracker-token';
    process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME = 'tracker_bot';

    expect(getConfiguredTelegramReporterBotToken()).toBe('reporter-token');
    expect(getConfiguredTelegramChannelTrackerBotToken()).toBe('tracker-token');
    expect(getConfiguredTelegramReporterBotUsername()).toBe('reporter_bot');
    expect(getConfiguredTelegramChannelTrackerBotUsername()).toBe('tracker_bot');
  });

  it('does not fall back across Telegram bot roles', () => {
    process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN = 'reporter-token';
    process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME = 'reporter_bot';

    expect(getConfiguredTelegramReporterBotToken()).toBe('reporter-token');
    expect(getConfiguredTelegramReporterBotUsername()).toBe('reporter_bot');
    expect(getConfiguredTelegramChannelTrackerBotToken()).toBe('');
    expect(getConfiguredTelegramChannelTrackerBotUsername()).toBe('');
  });

  it('builds public Telegram tracking URLs from the configured backend URL', () => {
    process.env.BACKEND_URL = 'https://api.example.com/';

    expect(getTelegramPublicBaseUrl()).toBe('https://api.example.com');
    expect(buildTelegramCustomerBotForwardingUrl('workspace-1'))
      .toBe('https://api.example.com/api/integrations/telegram/customer-bot/webhook/workspace-1');
    expect(buildTelegramChannelTrackerWebhookUrl())
      .toBe('https://api.example.com/api/integrations/telegram/channel-tracker/webhook');
    expect(buildTelegramRedirectUrl('link-1')).toBe('https://api.example.com/r/tg/link-1');
    expect(buildTelegramBotDeepLink('adpulse_bot', 'campaign+space token'))
      .toBe('https://t.me/adpulse_bot?start=campaign%2Bspace%20token');
  });

  it('normalizes and validates Telegram usernames from common user input forms', () => {
    expect(normalizeTelegramUsername(' https://t.me/Growth_Channel ')).toBe('@Growth_Channel');
    expect(normalizeTelegramUsername('t.me/adpulsebot')).toBe('@adpulsebot');
    expect(normalizeTelegramUsername('@@creator_1')).toBe('@creator_1');
    expect(normalizeTelegramUsername('   ')).toBe('');
    expect(isValidTelegramUsername('@creator_1')).toBe(true);
    expect(isValidTelegramUsername('@abcd')).toBe(false);
    expect(isValidTelegramUsername('creator_1')).toBe(false);
  });

  it('extracts invite hashes from full Telegram URLs and fallback strings', () => {
    expect(extractTelegramInviteHash('https://t.me/+abcdef?start=1')).toBe('abcdef');
    expect(extractTelegramInviteHash('not a url/+fallback#fragment')).toBe('fallback');
    expect(extractTelegramInviteHash(null)).toBeNull();
  });

  it('creates stable dimension keys for grouped Telegram metrics', () => {
    expect(buildDimensionKey(null)).toBe('all');
    expect(buildDimensionKey({ medium: 'community', source: undefined, campaign: 'spring' }))
      .toBe('{"campaign":"spring","medium":"community","source":null}');
  });
});
