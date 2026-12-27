export function getDiscordClientId() {
  return process.env.AD_PULSE_DISCORD_CLIENT_ID?.trim() || '';
}

export function getDiscordClientSecret() {
  return process.env.AD_PULSE_DISCORD_CLIENT_SECRET?.trim() || '';
}
