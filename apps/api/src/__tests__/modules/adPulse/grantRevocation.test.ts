/** Simulated provider answers. No provider is contacted. */
const database = {
  platformConnection: { findMany: jest.fn() },
  socialAudienceAuthConnection: { findMany: jest.fn() },
  organicSocialAuthConnection: { findMany: jest.fn() },
};
jest.mock('../../../lib/database', () => ({ __esModule: true, default: database }));
jest.mock('../../../lib/logger', () => ({ logger: { warn: jest.fn() } }));
jest.mock('../../../lib/providerRequests', () => ({ providerAxios: { post: jest.fn(), delete: jest.fn() } }));

import { logger } from '../../../lib/logger';
import { providerAxios } from '../../../lib/providerRequests';
import { revokeProviderGrants, type ProviderGrant } from '../../../modules/adPulse/lifecycle/grantRevocation';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';

const http = jest.mocked(providerAxios);
const originalEnv = { ...process.env };
const grant = (provider: string, appId: string, extra: Partial<ProviderGrant> = {}): ProviderGrant => ({
  provider, appId, userId: 'u1', externalUserId: 'ext-1', accountIds: ['acc-1'],
  encryptedAccessToken: tokenEncryptionService.encrypt('access-token'), encryptedRefreshToken: tokenEncryptionService.encrypt('refresh-token'), ...extra,
});
const failure = (status: number, data: unknown) => Object.assign(new Error('refused'), { isAxiosError: true, response: { status, data } });

beforeAll(() => Object.assign(process.env, {
  AD_PULSE_TOKEN_ENCRYPTION_KEY: 'test-token-encryption-secret-32-chars', AD_PULSE_META_APP_ID: 'app',
  AD_PULSE_DISCORD_CLIENT_ID: 'd', AD_PULSE_DISCORD_CLIENT_SECRET: 'ds', AD_PULSE_X_ORGANIC_CLIENT_ID: 'x', AD_PULSE_X_ORGANIC_CLIENT_SECRET: 'xs',
  AD_PULSE_REDDIT_CLIENT_ID: 'r', AD_PULSE_REDDIT_CLIENT_SECRET: 'rs',
}));
afterAll(() => { process.env = originalEnv; });
beforeEach(() => {
  jest.clearAllMocks();
  Object.values(database).forEach(({ findMany }) => findMany.mockResolvedValue([]));
  http.post.mockResolvedValue({ data: { ok: true } } as never);
  http.delete.mockResolvedValue({ data: { success: true } } as never);
});

const outcome = async (value: ProviderGrant) => (await revokeProviderGrants([value]))[0]!;

it.each([
  ['google', 'google:111', 'https://oauth2.googleapis.com/revoke', 'refresh-token'],
  ['discord', 'discord', 'https://discord.com/api/oauth2/token/revoke', 'refresh-token'],
  ['x', 'x:organic', 'https://api.x.com/2/oauth2/revoke', 'refresh-token'],
  ['reddit', 'reddit:ads', 'https://www.reddit.com/api/v1/revoke_token', 'refresh-token'],
])('revokes the refresh token of %s', async (provider, appId, url, token) => {
  expect(await outcome(grant(provider, appId))).toMatchObject({ provider, outcome: 'revoked', manualRevocation: null });
  expect(http.post).toHaveBeenCalledWith(url, expect.any(String), expect.objectContaining({ timeout: 5_000 }));
  expect(new URLSearchParams(http.post.mock.calls[0]![1] as string).get('token')).toBe(token);
});

it('removes the app permissions at Meta without a token in the URL', async () => {
  expect(await outcome(grant('meta', 'meta:app'))).toMatchObject({ outcome: 'revoked' });
  expect(http.delete.mock.calls[0]![0]).toMatch(/\/ext-1\/permissions$/);
  expect(http.delete.mock.calls[0]![0]).not.toContain('token');
});

it('reads the Slack answer, because Slack reports a failure with status 200', async () => {
  http.post.mockResolvedValueOnce({ data: { ok: false, error: 'ratelimited' } } as never);
  expect(await outcome(grant('slack', 'slack'))).toMatchObject({ outcome: 'failed' });
  http.post.mockResolvedValueOnce({ data: { ok: false, error: 'token_revoked' } } as never);
  expect(await outcome(grant('slack', 'slack'))).toMatchObject({ outcome: 'revoked' });
});

it.each([['linkedin', 'linkedin'], ['tiktok', 'tiktok'], ['threads', 'threads:organic']])('tells the person how to revoke %s by hand', async (provider, appId) => {
  expect(await outcome(grant(provider, appId))).toMatchObject({ outcome: 'manual', manualRevocation: expect.any(String) });
  expect(http.post).not.toHaveBeenCalled();
});

it('counts a token that is already invalid as revoked, and any other refusal as failed', async () => {
  http.post.mockRejectedValueOnce(failure(400, { error: 'invalid_token' }));
  expect(await outcome(grant('google', 'google:111'))).toMatchObject({ outcome: 'revoked' });
  http.post.mockRejectedValueOnce(failure(500, null));
  expect(await outcome(grant('google', 'google:111'))).toMatchObject({ outcome: 'failed', manualRevocation: expect.any(String) });
  expect(JSON.stringify(jest.mocked(logger.warn).mock.calls)).not.toMatch(/access-token|refresh-token/);
});

it('does not break another live connection of the same person, and fails closed without that list', async () => {
  database.platformConnection.findMany.mockResolvedValue([{ userId: 'u2', externalUserId: 'ext-1', encryptedAccessToken: 'x', encryptedRefreshToken: null, platform: 'META', adAccounts: [] }]);
  expect(await outcome(grant('meta', 'meta:app'))).toMatchObject({ outcome: 'shared_grant' });
  database.platformConnection.findMany.mockRejectedValue(new Error('database'));
  expect(await outcome(grant('meta', 'meta:app'))).toMatchObject({ outcome: 'failed' });
  expect(http.delete).not.toHaveBeenCalled();
});
