import axios, { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import prisma from '../../lib/database';
import { AdAccountsService } from '../../modules/adPulse/adAccounts/adAccountsService';
import { adDailySyncService } from '../../modules/adPulse/adAccounts/adDailySyncService';
import { authorizePlatform } from '../../modules/adPulse/adAccounts/platformAuthorization';
import { refreshIfNeeded } from '../../modules/adPulse/adAccounts/platformCredentialRefresh';
import { youtubeAudienceService } from '../../modules/adPulse/socialAudience/youtubeService';
import { deleteWorkspace } from '../../modules/adPulse/workspaceDeletion/workspaceDeletion';

// Google ends everything that one person gave one Cloud project, for all of its OAuth clients, whichever token it gets:
// https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke. This stand-in does the same. The
// database is real, and nothing is sent to Google.

jest.setTimeout(60_000);

type Person = 'nora' | 'omar';
/** What Google knows about each person. They can use several ad accounts. */
const people: Record<Person, { sub: string; channel: string }> = {
  nora: { sub: '100000000000000000001', channel: 'UCnora000000000000000000' }, omar: { sub: '100000000000000000002', channel: 'UComar000000000000000000' },
};
const PROJECT = '111111111111';
const OTHER_PROJECT = '222222222222';
const workspaces = { a: 'ann', b: 'bob', c: 'ann' } as const;
type WorkspaceId = keyof typeof workspaces;
const scopeOf = (workspaceId: WorkspaceId) => ({ workspaceId, userId: workspaces[workspaceId] });

/** Live tokens, each of one person in one project. */
let tokens: Map<string, { person: Person; project: string }>;
let adAccounts: string[];
let revoked: string[];
let isDown: { identity: boolean; revocation: boolean };
let count: number;
let beforeRevocation: (() => Promise<void>) | undefined;

const google = (async (config: InternalAxiosRequestConfig) => {
  const url = new URL(config.url!);
  const params = { ...Object.fromEntries(url.searchParams), ...config.params as Record<string, string> };
  const body = typeof config.data === 'string' && !config.data.startsWith('{') ? Object.fromEntries(new URLSearchParams(config.data)) : {};
  const answer = (data: unknown, status = 200) => {
    const response = { data, status, statusText: '', headers: {}, config };
    return status < 400 ? Promise.resolve(response) : Promise.reject(new AxiosError('refused', undefined, config, undefined, response));
  };
  const issue = (person: Person, project: string, kind: string) => {
    count += 1;
    const token = `${kind}-${count}`;
    tokens.set(token, { person, project });
    return token;
  };
  const place = `${url.host}${url.pathname}`;
  if (place === 'oauth2.googleapis.com/token') {
    const project = body.client_id!.split('-')[0]!;
    if (body.grant_type === 'authorization_code') {
      const person = body.code as Person;
      return answer({ access_token: issue(person, project, 'access'), refresh_token: issue(person, project, 'refresh'), expires_in: 3600, token_type: 'Bearer' });
    }
    const held = tokens.get(body.refresh_token!);
    return held ? answer({ access_token: issue(held.person, project, 'access'), expires_in: 3600 }) : answer({ error: 'invalid_grant' }, 400);
  }
  if (place === 'oauth2.googleapis.com/revoke') {
    await beforeRevocation?.();
    if (isDown.revocation) return answer({}, 503);
    const held = tokens.get(body.token!);
    if (!held) return answer({ error: 'invalid_token' }, 400);
    revoked.push(`${held.person} ${held.project}`);
    for (const [token, { person, project }] of tokens) if (person === held.person && project === held.project) tokens.delete(token);
    return answer({});
  }
  const held = tokens.get(String(config.headers.Authorization).replace('Bearer ', ''));
  if (!held) return answer({ error: { code: 401, status: 'UNAUTHENTICATED' } }, 401);
  if (place === 'www.googleapis.com/oauth2/v3/userinfo') return isDown.identity ? answer({}, 400) : answer({ sub: people[held.person].sub, name: held.person });
  if (place.endsWith('/customers:listAccessibleCustomers')) return answer({ resourceNames: adAccounts.map((id) => `customers/${id}`) });
  const customer = /\/customers\/(\d+)\/googleAds:searchStream$/.exec(place)?.[1];
  if (customer) return answer([{ results: [{ customer: { id: customer, descriptiveName: `Account ${customer}`, currencyCode: 'EUR', timeZone: 'UTC' } }] }]);
  if (place === 'www.googleapis.com/youtube/v3/channels') {
    return answer({ items: [{ id: people[held.person].channel, snippet: { title: held.person }, statistics: { subscriberCount: '5', viewCount: '5', videoCount: '1', hiddenSubscriberCount: false } }] });
  }
  if (url.host === 'youtubeanalytics.googleapis.com') return answer({ columnHeaders: [{ name: 'day' }], rows: [] });
  throw new Error(`The stand-in does not know ${place} ${JSON.stringify(params)}`);
}) as unknown as AxiosAdapter;

const env = { ...process.env };
const defaultAdapter = axios.defaults.adapter;
beforeEach(async () => {
  process.env = {
    ...env, AD_PULSE_GOOGLE_ADS_CLIENT_ID: `${PROJECT}-ads.apps.googleusercontent.com`, AD_PULSE_GOOGLE_ADS_CLIENT_SECRET: 'synthetic',
    AD_PULSE_YOUTUBE_CLIENT_ID: `${PROJECT}-youtube.apps.googleusercontent.com`, AD_PULSE_YOUTUBE_CLIENT_SECRET: 'synthetic',
    ADPULSE_YOUTUBE_ENABLED: 'true', ADPULSE_PROVIDER_RETENTION: 'enforce', GOOGLE_CLIENT_ID_WEB: '', GOOGLE_CLIENT_SECRET: '',
  };
  [tokens, adAccounts, revoked, isDown, count] = [new Map(), [], [], { identity: false, revocation: false }, 0];
  beforeRevocation = undefined;
  axios.defaults.adapter = google;
  jest.spyOn(adDailySyncService, 'syncRecentForConnection').mockResolvedValue({ processedAccountIds: [], rowsUpserted: 0, rowsSkipped: 0 } as never);
  for (const id of ['ann', 'bob']) await prisma.user.create({ data: { id, name: id } });
  for (const [id, ownerUserId] of Object.entries(workspaces)) {
    await prisma.workspace.create({ data: { id, name: id, ownerUserId, complimentaryAccessUntil: new Date('2099-01-01'), members: { create: { userId: ownerUserId, role: 'OWNER' } } } });
  }
});
afterEach(() => {
  axios.defaults.adapter = defaultAdapter;
  process.env = { ...env };
  jest.restoreAllMocks();
});

const ads = new AdAccountsService({} as never);
async function connectAds(workspaceId: WorkspaceId, person: Person, account: string) {
  adAccounts = [account];
  const authorization = await authorizePlatform(scopeOf(workspaceId), 'google', person, 'https://app.example.test/callback');
  await ads.connectAuthorizedPlatform(scopeOf(workspaceId), 'google', authorization, [account], async () => undefined);
}
async function connectYouTube(workspaceId: WorkspaceId, person: Person) {
  const { state } = await youtubeAudienceService.startConnection(scopeOf(workspaceId));
  await youtubeAudienceService.completeConnection(scopeOf(workspaceId), person, state);
  await prisma.socialAudienceConnection.updateMany({ where: { workspaceId }, data: { isSelected: true } });
}
const disconnectAds = (workspaceId: WorkspaceId) => ads.disconnectPlatform(scopeOf(workspaceId), 'google');
const disconnectYouTube = (workspaceId: WorkspaceId) => youtubeAudienceService.disconnect(scopeOf(workspaceId));
const adsOf = (workspaceId: WorkspaceId) => prisma.platformConnection.findFirstOrThrow({ where: { workspaceId } });
const youtubeOf = (workspaceId: WorkspaceId) => prisma.socialAudienceAuthConnection.findFirstOrThrow({ where: { workspaceId } });
const expire = { tokenExpiresAt: new Date(Date.now() - 1000) };

/** The access token is over, so the next import needs the refresh token and then asks for data. */
async function expectAdsImport(workspaceId: WorkspaceId, account: string) {
  adAccounts = [account];
  await prisma.platformConnection.updateMany({ where: { workspaceId }, data: expire });
  await refreshIfNeeded(await adsOf(workspaceId));
  await ads.syncPlatformAccounts(scopeOf(workspaceId), 'google');
  expect((await adsOf(workspaceId)).status).toBe('CONNECTED');
}
async function expectYouTubeImport(workspaceId: WorkspaceId) {
  await prisma.socialAudienceAuthConnection.updateMany({ where: { workspaceId }, data: expire });
  await prisma.socialAudienceConnection.updateMany({ where: { workspaceId }, data: { ...expire, lastSyncedAt: null } });
  await youtubeAudienceService.syncSelectedSources(scopeOf(workspaceId));
  expect(await youtubeOf(workspaceId)).toMatchObject({ status: 'CONNECTED', lastSyncedAt: expect.any(Date) });
}
async function expectNoAccess(workspaceId: WorkspaceId) {
  const rows = [...await prisma.platformConnection.findMany({ where: { workspaceId } }), ...await prisma.socialAudienceAuthConnection.findMany({ where: { workspaceId } }), ...await prisma.socialAudienceConnection.findMany({ where: { workspaceId } })];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.filter(({ encryptedAccessToken, encryptedRefreshToken, status }) => encryptedAccessToken || encryptedRefreshToken || status !== 'DISCONNECTED')).toEqual([]);
}

describe('one person at Google with two ad accounts in two workspaces', () => {
  it.each<[string, WorkspaceId]>([['of two AdPulse users', 'b'], ['of the same AdPulse user', 'c']])('%s: the other one goes on, and the last disconnect ends the authorization', async (_name, other) => {
    await connectAds('a', 'nora', '1111111111');
    await connectAds(other, 'nora', '2222222222');
    await disconnectAds('a');
    await expectNoAccess('a');
    expect(revoked).toEqual([]);
    await expectAdsImport(other, '2222222222');

    await disconnectAds(other);
    await expectNoAccess(other);
    expect(revoked).toEqual([`nora ${PROJECT}`]);
    expect(tokens.size).toBe(0);
  });

  it('goes on as well when the first workspace is deleted', async () => {
    await connectAds('a', 'nora', '1111111111');
    await connectAds('b', 'nora', '2222222222');
    await deleteWorkspace('a', 'ann');
    expect(revoked).toEqual([]);
    await expectAdsImport('b', '2222222222');
  });
});

it('the answer to a disconnect is the same, whether another workspace needs the authorization or not', async () => {
  await connectAds('a', 'nora', '1111111111');
  const alone = await disconnectAds('a');
  await connectAds('b', 'nora', '2222222222');
  await connectAds('a', 'nora', '1111111111');
  const shared = await disconnectAds('a');
  const readable = (value: unknown) => JSON.stringify(value).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'time');
  expect(readable(shared)).toBe(readable(alone));
  expect(readable(shared)).not.toMatch(/2222222222|bob/);
});

it('two people at Google: the first disconnect ends the authorization of the first one at once', async () => {
  await connectAds('a', 'nora', '1111111111');
  // A common account says nothing about the person.
  await connectAds('b', 'omar', '1111111111');
  await connectAds('c', 'omar', '3333333333');
  await disconnectAds('a');
  expect(revoked).toEqual([`nora ${PROJECT}`]);
  await expectAdsImport('b', '1111111111');
  await expectAdsImport('c', '3333333333');
});

describe('Google Ads and YouTube', () => {
  it.each<WorkspaceId>(['a', 'b', 'c'])('in one project: each keeps the other, with YouTube in workspace %s', async (other) => {
    await connectAds('a', 'nora', '1111111111');
    await connectYouTube(other, 'nora');
    await disconnectAds('a');
    expect(revoked).toEqual([]);
    await expectYouTubeImport(other);

    await connectAds('a', 'nora', '1111111111');
    await disconnectYouTube(other);
    expect(revoked).toEqual([]);
    await expectAdsImport('a', '1111111111');
    await disconnectAds('a');
    expect(revoked).toEqual([`nora ${PROJECT}`]);
  });

  it('in two projects: each ends its own', async () => {
    process.env.AD_PULSE_YOUTUBE_CLIENT_ID = `${OTHER_PROJECT}-youtube.apps.googleusercontent.com`;
    await connectAds('a', 'nora', '1111111111');
    await connectYouTube('b', 'nora');
    await disconnectAds('a');
    expect(revoked).toEqual([`nora ${PROJECT}`]);
    await expectYouTubeImport('b');
    await disconnectYouTube('b');
    expect(revoked).toEqual([`nora ${PROJECT}`, `nora ${OTHER_PROJECT}`]);
  });

  it('share the client of the Google sign-in when they have none of their own', async () => {
    Object.assign(process.env, { AD_PULSE_GOOGLE_ADS_CLIENT_ID: '', AD_PULSE_GOOGLE_ADS_CLIENT_SECRET: '', GOOGLE_CLIENT_ID_WEB: `${PROJECT}-web.apps.googleusercontent.com`, GOOGLE_CLIENT_SECRET: 'synthetic' });
    await connectAds('a', 'nora', '1111111111');
    await connectYouTube('b', 'nora');
    await disconnectAds('a');
    expect(revoked).toEqual([]);
    await expectYouTubeImport('b');
  });
});

describe('a connection from before the identity was stored', () => {
  const forget = (workspaceId: WorkspaceId) => prisma.platformConnection.updateMany({ where: { workspaceId }, data: { externalUserId: null } });

  it('keeps every authorization that may be its own, until the next refresh tells whose it is', async () => {
    await connectAds('a', 'nora', '1111111111');
    await connectAds('b', 'omar', '2222222222');
    await forget('b');
    await disconnectAds('a');
    await expectNoAccess('a');
    expect(revoked).toEqual([]);

    await expectAdsImport('b', '2222222222');
    expect((await adsOf('b')).externalUserId).toBe(people.omar.sub);
    await connectAds('a', 'nora', '1111111111');
    await disconnectAds('a');
    expect(revoked).toEqual([`nora ${PROJECT}`]);
    await expectAdsImport('b', '2222222222');
  });

  it('is itself ended only when no other connection is left that may be of the same person', async () => {
    await connectAds('a', 'nora', '1111111111');
    await connectAds('b', 'omar', '2222222222');
    await forget('a');
    await disconnectAds('a');
    expect(revoked).toEqual([]);
    await expectAdsImport('b', '2222222222');
    await disconnectAds('b');
    expect(revoked).toEqual([`omar ${PROJECT}`]);

    await connectAds('a', 'nora', '1111111111');
    await forget('a');
    await disconnectAds('a');
    expect(revoked).toEqual([`omar ${PROJECT}`, `nora ${PROJECT}`]);
  });

  it('does not count once Google has refused it, because only a new sign-in brings it back', async () => {
    await connectAds('a', 'nora', '1111111111');
    await connectAds('b', 'nora', '2222222222');
    await prisma.platformConnection.updateMany({ where: { workspaceId: 'b' }, data: { externalUserId: null, status: 'RECONNECT_REQUIRED' } });
    await disconnectAds('a');
    expect(revoked).toEqual([`nora ${PROJECT}`]);
  });

  it('of YouTube has the id of a channel, which names no person', async () => {
    await connectAds('a', 'nora', '1111111111');
    await connectYouTube('b', 'nora');
    await prisma.socialAudienceAuthConnection.updateMany({ where: { workspaceId: 'b' }, data: { externalUserId: people.nora.channel } });
    await disconnectAds('a');
    expect(revoked).toEqual([]);
    await expectYouTubeImport('b');
    expect((await youtubeOf('b')).externalUserId).toBe(people.nora.sub);
  });
});

it('connects without the identity when Google does not tell it, and then protects the others', async () => {
  isDown.identity = true;
  await connectAds('a', 'nora', '1111111111');
  await connectYouTube('b', 'nora');
  expect([(await adsOf('a')).externalUserId, (await youtubeOf('b')).externalUserId]).toEqual([null, null]);
  isDown.identity = false;
  await disconnectAds('a');
  expect(revoked).toEqual([]);
  await expectYouTubeImport('b');
});

it('removes the local access also when Google does not answer', async () => {
  isDown.revocation = true;
  await connectAds('a', 'nora', '1111111111');
  await disconnectAds('a');
  await expectNoAccess('a');
  expect(revoked).toEqual([]);
});

it('two disconnects at the same moment end the authorization', async () => {
  await connectAds('a', 'nora', '1111111111');
  await connectAds('b', 'nora', '2222222222');
  await Promise.all([disconnectAds('a'), disconnectAds('b')]);
  expect(revoked).toEqual([`nora ${PROJECT}`]);
  await expectNoAccess('a');
  await expectNoAccess('b');
});

it('a sign-in that is stored during a revocation waits for it, and asks to sign in again', async () => {
  await connectAds('a', 'nora', '1111111111');
  let release = () => {};
  const released = new Promise<void>((resolve) => { release = resolve; });
  const reached = new Promise<void>((resolve) => { beforeRevocation = () => { resolve(); return released; }; });
  const ending = disconnectAds('a');
  await reached;
  const connecting = connectAds('b', 'nora', '2222222222');
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(await prisma.platformConnection.count({ where: { workspaceId: 'b' } })).toBe(0);
  release();
  await Promise.all([ending, connecting]);
  await expect(expectAdsImport('b', '2222222222')).rejects.toThrow();
  expect((await adsOf('b')).status).toBe('RECONNECT_REQUIRED');
  await connectAds('b', 'nora', '2222222222');
  await expectAdsImport('b', '2222222222');
});
