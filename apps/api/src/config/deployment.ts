/** Self-hosted is the default. Only the exact value `hosted` turns the hosted service on. */
export function isSelfHosted(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ADPULSE_DEPLOYMENT?.trim() !== 'hosted';
}

export function isLinkedInAdsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !isSelfHosted(env) || env.ADPULSE_LINKEDIN_ADS_ENABLED === 'true';
}

// The YouTube 30-day rule is enforced only with ADPULSE_PROVIDER_RETENTION=enforce. The explicit switch
// also stops Google sign-in credentials, which this connector can reuse, from turning it on.
export function isYouTubeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !isSelfHosted(env) || env.ADPULSE_YOUTUBE_ENABLED === 'true';
}
