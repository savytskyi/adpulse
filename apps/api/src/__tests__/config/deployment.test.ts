import { assertDeploymentMode, findDeploymentProblem, isLinkedInAdsEnabled, isSelfHosted, isYouTubeEnabled, listProvidersOffWithCredentials } from '../../config/deployment';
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
  });

  it.each([undefined, '', '  ', '\n', 'self-hosted', ' self-hosted ', 'hosted', 'hosted\n'])('accepts the mode %j', (mode) => {
    expect(findDeploymentProblem({ ADPULSE_DEPLOYMENT: mode })).toBeNull();
    expect(() => assertDeploymentMode({ ADPULSE_DEPLOYMENT: mode })).not.toThrow();
    expect(validateProductionConfig({ ADPULSE_DEPLOYMENT: mode }).ok).toBe(true);
  });

  it.each(['Hosted', 'HOSTED', 'Self-Hosted', 'selfhosted', 'self hosted', 'self-hostd', 'production', 'cloud', 'true', '"hosted"'])(
    'refuses the mode %j everywhere with the same words', (mode) => {
      const problem = 'ADPULSE_DEPLOYMENT must be self-hosted or hosted';
      expect(() => assertDeploymentMode({ ADPULSE_DEPLOYMENT: mode })).toThrow(problem);
      expect(validateProductionConfig({ ADPULSE_DEPLOYMENT: mode })).toEqual({ ok: false, missing: [], invalid: [problem] });
    });

  it.each([
    ['LinkedIn', isLinkedInAdsEnabled, 'ADPULSE_LINKEDIN_ADS_ENABLED', 'linkedin', { AD_PULSE_LINKEDIN_CLIENT_ID: 'id', AD_PULSE_LINKEDIN_CLIENT_SECRET: 'secret' }],
    ['YouTube', isYouTubeEnabled, 'ADPULSE_YOUTUBE_ENABLED', 'youtube', { AD_PULSE_YOUTUBE_CLIENT_ID: 'id', AD_PULSE_YOUTUBE_CLIENT_SECRET: 'secret' }],
  ] as const)('needs the %s switch and active retention in hosted mode', (_name, isEnabled, setting, provider, credentials) => {
    const hosted = { NODE_ENV: 'production', ADPULSE_DEPLOYMENT: 'hosted', GOOGLE_CLIENT_ID_WEB: 'sign-in', GOOGLE_CLIENT_SECRET: 'sign-in', ...credentials };
    const enforced = { ...hosted, ADPULSE_PROVIDER_RETENTION: 'enforce' };
    expect(isEnabled(hosted)).toBe(false);
    expect(isEnabled(enforced)).toBe(false);
    expect(isEnabled({ ...hosted, [setting]: 'true' })).toBe(false);
    expect(isEnabled({ ...enforced, [setting]: 'true', ADPULSE_LIFECYCLE_ENABLED: 'false' })).toBe(false);
    expect(isEnabled({ ...enforced, [setting]: 'true' })).toBe(true);

    expect(listProvidersOffWithCredentials(hosted)).toEqual([provider]);
    expect(listProvidersOffWithCredentials({ ...enforced, [setting]: 'true' })).toEqual([]);
    // A switch without its condition is refused before anything starts.
    expect(validateProductionConfig({ ...hosted, [setting]: 'true' }).invalid).toContainEqual(expect.stringContaining(setting));
    expect(validateProductionConfig({ ...enforced, [setting]: 'true' }).invalid).not.toContainEqual(expect.stringContaining(setting));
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
