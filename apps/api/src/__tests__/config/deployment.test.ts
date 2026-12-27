import { isLinkedInAdsEnabled, isSelfHosted, isYouTubeEnabled } from '../../config/deployment';
import { validateProductionConfig } from '../../config/productionConfig';
import { YouTubeAudienceService } from '../../modules/adPulse/socialAudience/youtubeService';
import { isYouTubeConfigured } from '../../modules/adPulse/providers/youtubeApp';

describe('deployment modes', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('is self-hosted unless hosted mode is asked for by name', () => {
    expect(isSelfHosted({})).toBe(true);
    expect(isSelfHosted({ ADPULSE_DEPLOYMENT: 'Hosted ' })).toBe(true);
    const hosted = { ADPULSE_DEPLOYMENT: 'hosted' };
    expect(isSelfHosted(hosted)).toBe(false);
    expect(isLinkedInAdsEnabled(hosted)).toBe(true);
    expect(isYouTubeEnabled(hosted)).toBe(true);
  });

  it('keeps retention-limited providers off in a self-hosted install until the operator opts in', () => {
    const env = { ADPULSE_DEPLOYMENT: 'self-hosted' };
    expect(isLinkedInAdsEnabled(env)).toBe(false);
    expect(isYouTubeEnabled(env)).toBe(false);
    expect(isLinkedInAdsEnabled({ ...env, ADPULSE_LINKEDIN_ADS_ENABLED: 'true' })).toBe(true);
    expect(isYouTubeEnabled({ ...env, ADPULSE_YOUTUBE_ENABLED: 'true' })).toBe(true);
  });

  it('does not enable YouTube because Google sign-in is configured', () => {
    process.env.ADPULSE_DEPLOYMENT = 'self-hosted';
    process.env.GOOGLE_CLIENT_ID_WEB = 'google-web-client';
    process.env.GOOGLE_CLIENT_SECRET = 'google-web-secret';
    delete process.env.ADPULSE_YOUTUBE_ENABLED;
    expect(isYouTubeConfigured()).toBe(false);

    process.env.ADPULSE_YOUTUBE_ENABLED = 'true';
    expect(isYouTubeConfigured()).toBe(true);
  });

  it('does not sync an existing YouTube connection while YouTube is off', async () => {
    process.env.ADPULSE_DEPLOYMENT = 'self-hosted';
    delete process.env.ADPULSE_YOUTUBE_ENABLED;
    await expect(new YouTubeAudienceService().syncSelectedSources({ userId: 'user-1', workspaceId: 'workspace-1' }))
      .rejects.toThrow('YouTube is turned off');
  });

  it('does not require YouTube credentials in production while YouTube is off', () => {
    const env = { NODE_ENV: 'production', ADPULSE_DEPLOYMENT: 'self-hosted', AD_PULSE_YOUTUBE_CLIENT_ID: 'client' };
    const label = expect.stringContaining('YouTube audience');
    expect(validateProductionConfig(env).missing).not.toContainEqual(label);
    expect(validateProductionConfig({ ...env, ADPULSE_YOUTUBE_ENABLED: 'true' }).missing).toContainEqual(label);
  });
});
