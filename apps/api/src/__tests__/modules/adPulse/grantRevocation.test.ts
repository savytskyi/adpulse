/** Simulated provider answers. No provider is contacted. */
const database = {
  platformConnection: { findMany: jest.fn() },
  socialAudienceAuthConnection: { findMany: jest.fn() },
  organicSocialAuthConnection: { findMany: jest.fn() },
  connectionInvitationStep: { findMany: jest.fn() },
};
const client = { ...database, $executeRaw: jest.fn(), $transaction: jest.fn((work: (tx: unknown) => unknown) => work(client)) };
jest.mock('../../../lib/database', () => ({ __esModule: true, default: client }));
jest.mock('../../../lib/logger', () => ({ logger: { warn: jest.fn() } }));
jest.mock('../../../lib/providerRequests', () => ({ providerAxios: { post: jest.fn(), delete: jest.fn() } }));

import { logger } from '../../../lib/logger';
import { providerAxios } from '../../../lib/providerRequests';
import { endProviderGrants, revokeProviderGrants, type ProviderGrant } from '../../../modules/adPulse/lifecycle/grantRevocation';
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

const end = async (value: ProviderGrant) => (await endProviderGrants([value]))[0]!;
const answer = async (value: ProviderGrant) => (await revokeProviderGrants([value]))[0]!;

it.each([
  ['google', 'google:111', 'https://oauth2.googleapis.com/revoke', 'refresh-token'],
  ['discord', 'discord', 'https://discord.com/api/oauth2/token/revoke', 'refresh-token'],
  ['x', 'x:organic', 'https://api.x.com/2/oauth2/revoke', 'refresh-token'],
  ['reddit', 'reddit:ads', 'https://www.reddit.com/api/v1/revoke_token', 'refresh-token'],
])('revokes the refresh token of %s', async (provider, appId, url, token) => {
  expect(await end(grant(provider, appId))).toBe('revoked');
  expect(http.post).toHaveBeenCalledWith(url, expect.any(String), expect.objectContaining({ timeout: 5_000 }));
  expect(new URLSearchParams(http.post.mock.calls[0]![1] as string).get('token')).toBe(token);
});

it('removes the app permissions at Meta without a token in the URL', async () => {
  expect(await end(grant('meta', 'meta:app'))).toBe('revoked');
  expect(http.delete.mock.calls[0]![0]).toMatch(/\/ext-1\/permissions$/);
  expect(http.delete.mock.calls[0]![0]).not.toContain('token');
});

it('reads the Slack answer, because Slack reports a failure with status 200', async () => {
  http.post.mockResolvedValueOnce({ data: { ok: false, error: 'ratelimited' } } as never);
  expect(await end(grant('slack', 'slack'))).toBe('failed');
  http.post.mockResolvedValueOnce({ data: { ok: false, error: 'token_revoked' } } as never);
  expect(await end(grant('slack', 'slack'))).toBe('revoked');
});

it.each([['linkedin', 'linkedin'], ['tiktok', 'tiktok'], ['threads', 'threads:organic']])('tells the person how to revoke %s by hand', async (provider, appId) => {
  expect(await answer(grant(provider, appId))).toMatchObject({ outcome: 'manual', manualRevocation: expect.any(String) });
  expect(http.post).not.toHaveBeenCalled();
});

it('counts a token that is already invalid as revoked, and any other refusal as failed', async () => {
  http.post.mockRejectedValueOnce(failure(400, { error: 'invalid_token' }));
  expect(await end(grant('google', 'google:111'))).toBe('revoked');
  http.post.mockRejectedValueOnce(failure(500, null));
  expect(await end(grant('google', 'google:111'))).toBe('failed');
  expect(JSON.stringify(jest.mocked(logger.warn).mock.calls)).not.toMatch(/access-token|refresh-token/);
});

it('does not break another live connection of the same person, and fails closed without that list', async () => {
  database.platformConnection.findMany.mockResolvedValue([{ userId: 'u2', externalUserId: 'ext-1', encryptedAccessToken: 'x', encryptedRefreshToken: null, platform: 'META', adAccounts: [] }]);
  expect(await end(grant('meta', 'meta:app'))).toBe('kept');
  database.platformConnection.findMany.mockRejectedValue(new Error('database'));
  expect(await end(grant('meta', 'meta:app'))).toBe('failed');
  expect(http.delete).not.toHaveBeenCalled();
});

it('gives the same answer whether another connection needs the authorization or not', async () => {
  const alone = [await answer(grant('meta', 'meta:app')), await answer(grant('google', 'google:111'))];
  database.platformConnection.findMany.mockResolvedValue(['META', 'GOOGLE'].map((platform) => (
    { userId: 'u1', externalUserId: null, encryptedAccessToken: 'x', encryptedRefreshToken: null, platform, adAccounts: [] })));
  expect([await answer(grant('meta', 'meta:app')), await answer(grant('google', 'google:111'))]).toEqual(alone);
  expect(alone).toEqual(['meta', 'google'].map((provider) => expect.objectContaining({ provider, outcome: 'check', manualRevocation: expect.any(String) })));
  expect(await answer(grant('x', 'x:organic'))).toMatchObject({ provider: 'x', outcome: 'revoked', manualRevocation: null });
});

it.each([
  ['the provider does not answer', {}],
  ['nobody knows whose authorization it was', { externalUserId: null }],
])('gives the same answer also when %s', async (_name, extra) => {
  http.delete.mockRejectedValue(failure(500, null));
  http.post.mockRejectedValue(failure(500, null));
  const both = async () => [await answer(grant('meta', 'meta:app', extra)), await answer(grant('google', 'google:111', extra))];
  const alone = await both();
  database.platformConnection.findMany.mockResolvedValue(['META', 'GOOGLE'].map((platform) => (
    { userId: 'u1', externalUserId: null, encryptedAccessToken: 'x', encryptedRefreshToken: null, platform, adAccounts: [] })));
  expect(await both()).toEqual(alone);
});

describe('a permission at Meta', () => {
  const live = (row: object) => database.platformConnection.findMany.mockResolvedValue([
    { userId: 'u2', externalUserId: null, encryptedAccessToken: 'x', encryptedRefreshToken: null, platform: 'META', adAccounts: [], ...row },
  ]);

  it('stays while it is not known whose another connection is', async () => {
    live({});
    expect(await end(grant('meta_pages', 'meta:app'))).toBe('kept');
    expect(http.delete).not.toHaveBeenCalled();
  });

  it('ends when the other connection is of somebody else, also of the same AdPulse user', async () => {
    live({ userId: 'u1', externalUserId: 'ext-2' });
    expect(await end(grant('meta_pages', 'meta:app'))).toBe('revoked');
  });

  it('stays while a sign-in of an invitation cannot be read', async () => {
    database.connectionInvitationStep.findMany.mockResolvedValue([{ connector: 'meta', encryptedAuthorization: 'unreadable' }]);
    expect(await end(grant('meta_pages', 'meta:app'))).toBe('kept');
  });

  it('is not ended when nobody knows whose it was', async () => {
    expect(await end(grant('meta', 'meta:app', { externalUserId: null }))).toBe('manual');
    expect(http.delete).not.toHaveBeenCalled();
  });
});

describe('an authorization at Google', () => {
  const nora = { externalUserId: '100000000000000000001' };
  const live = (externalUserId: string | null) => database.platformConnection.findMany.mockResolvedValue([
    { userId: 'u2', externalUserId, encryptedAccessToken: null, encryptedRefreshToken: 'x', platform: 'GOOGLE', adAccounts: [] },
  ]);
  it.each([
    ['stays for another connection of the same person', nora.externalUserId, {}, 'kept'],
    ['ends when the other one is of somebody else', '100000000000000000002', {}, 'revoked'],
    ['stays while it is not known whose the other one is', null, {}, 'kept'],
    ['stays while it is not known whose it is', nora.externalUserId, { externalUserId: null }, 'kept'],
    ['stays while only a channel is known', nora.externalUserId, { externalUserId: 'UC0000000000000000000000' }, 'kept'],
    ['ends when the other one is in another project', nora.externalUserId, { appId: 'google:222' }, 'revoked'],
  ])('%s', async (_name, other, extra, expected) => {
    live(other);
    expect(await end(grant('google', 'google:', { ...nora, ...extra }))).toBe(expected);
    expect(http.post).toHaveBeenCalledTimes(expected === 'revoked' ? 1 : 0);
  });
});
