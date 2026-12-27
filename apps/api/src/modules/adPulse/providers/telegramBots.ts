// The bots of this installation, and the usernames and links that Telegram accepts.

export function getConfiguredTelegramChannelTrackerBotToken() {
  return process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN?.trim()
    || process.env.TELEGRAM_CHANNEL_TRACKER_BOT_TOKEN?.trim()
    || '';
}

export function getConfiguredTelegramChannelTrackerBotUsername() {
  return process.env.AD_PULSE_TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME?.trim()
    || process.env.TELEGRAM_CHANNEL_TRACKER_BOT_USERNAME?.trim()
    || '';
}

export function getConfiguredTelegramReporterBotToken() {
  return process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_TOKEN?.trim()
    || process.env.TELEGRAM_REPORTER_BOT_TOKEN?.trim()
    || '';
}

export function getConfiguredTelegramReporterBotUsername() {
  return process.env.AD_PULSE_TELEGRAM_REPORTER_BOT_USERNAME?.trim()
    || process.env.TELEGRAM_REPORTER_BOT_USERNAME?.trim()
    || '';
}

/** True when this installation has a bot that can send reports. */
export function isTelegramDeliveryConfigured() {
  return Boolean(getConfiguredTelegramReporterBotToken() && getConfiguredTelegramReporterBotUsername());
}

export function buildTelegramBotDeepLink(botUsername: string, startToken: string) {
  return `https://t.me/${botUsername}?start=${encodeURIComponent(startToken)}`;
}

export function normalizeTelegramUsername(value: string) {
  const trimmed = value.trim();
  const withoutUrl = trimmed.replace(/^https?:\/\/t\.me\//i, '').replace(/^t\.me\//i, '');
  const withoutAt = withoutUrl.replace(/^@+/, '');
  return withoutAt ? `@${withoutAt}` : '';
}

export function isValidTelegramUsername(value: string) {
  return /^@[A-Za-z0-9_]{5,}$/.test(value);
}
