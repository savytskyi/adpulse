import axios from 'axios';
import type { Prisma } from '../../../generated/prisma/client';
import { mapWithConcurrency } from '../../../lib/boundedConcurrency';
import prisma from '../../../lib/database';
import { logger } from '../../../lib/logger';
import { providerAxios } from '../../../lib/providerRequests';
import { resolveMetaGraphVersion } from '../providers/metaGraphVersion';
import { getDiscordClientId, getDiscordClientSecret } from '../providers/discordApp';
import { getGoogleAdsClientId, readGoogleIdentity } from '../providers/googleIdentity';
import { getYouTubeClientId } from '../providers/youtubeApp';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { findProviderPolicy } from './retentionPolicies';

type Client = Prisma.TransactionClient | typeof prisma;

/** A short budget: the person waits for the answer, and the local copy is already gone. */
const REVOKE_TIMEOUT_MS = 5_000;

export type RevocationOutcome =
  /** The provider confirmed it, or said that the token was already invalid. */
  | 'revoked'
  /**
   * The provider ends everything of one person or project together. AdPulse asks for that when nothing else needs it. These
   * providers get no other outcome, also after a failure, because the other connection can belong to somebody else.
   */
  | 'check'
  /** The provider has no endpoint for it, or we could not verify one. */
  | 'manual'
  | 'failed';
export type RevocationResult = { provider: string; label: string; outcome: RevocationOutcome; manualRevocation: string | null };

export type ProviderGrant = {
  /** Key of the provider policy. */
  provider: string;
  /** Identifies the OAuth app, because an authorization belongs to one app. */
  appId: string;
  userId: string;
  externalUserId: string | null;
  accountIds: string[];
  encryptedAccessToken: string | null;
  encryptedRefreshToken: string | null;
};

const env = (...names: string[]) => names.map((name) => process.env[name]?.trim()).find(Boolean) || '';

/** Google ends an authorization for the whole Cloud project. A client ID starts with the project number. */
const googleProject = (clientId: string) => clientId.split('-')[0] || '';

const metaAppIds: Record<string, () => string> = {
  ads: () => env('AD_PULSE_META_APP_ID', 'FACEBOOK_APP_ID'),
  meta: () => env('AD_PULSE_META_AUDIENCE_APP_ID', 'AD_PULSE_META_APP_ID', 'FACEBOOK_APP_ID'),
  meta_messaging: () => env('AD_PULSE_META_MESSAGING_APP_ID', 'AD_PULSE_META_APP_ID', 'FACEBOOK_APP_ID'),
  whatsapp_messaging: () => env(
    'AD_PULSE_WHATSAPP_MESSAGING_APP_ID', 'AD_PULSE_META_MESSAGING_APP_ID', 'AD_PULSE_META_APP_ID', 'FACEBOOK_APP_ID',
  ),
};

const adPlatformApps: Record<string, { provider: string; appId: () => string }> = {
  META: { provider: 'meta', appId: () => `meta:${metaAppIds.ads!()}` },
  GOOGLE: { provider: 'google', appId: () => `google:${googleProject(getGoogleAdsClientId())}` },
  LINKEDIN: { provider: 'linkedin', appId: () => 'linkedin' },
  TIKTOK: { provider: 'tiktok', appId: () => 'tiktok' },
  REDDIT: { provider: 'reddit', appId: () => 'reddit:ads' },
};
const audienceApps: Record<string, { provider: string; appId: () => string }> = {
  meta: { provider: 'meta_pages', appId: () => `meta:${metaAppIds.meta!()}` },
  meta_messaging: { provider: 'meta_messaging', appId: () => `meta:${metaAppIds.meta_messaging!()}` },
  whatsapp_messaging: { provider: 'meta_messaging', appId: () => `meta:${metaAppIds.whatsapp_messaging!()}` },
  youtube: { provider: 'youtube', appId: () => `google:${googleProject(getYouTubeClientId())}` },
  slack: { provider: 'slack', appId: () => 'slack' },
  discord: { provider: 'discord', appId: () => 'discord' },
};

/** Meta ends everything that one person gave one app, in every workspace. So it has to be certain that nobody needs it. */
const isMeta = (appId: string) => appId.startsWith('meta:');
/** Google does the same for one person and one Cloud project, with all of its OAuth clients. */
const isGoogle = (appId: string) => appId.startsWith('google:');

/**
 * Sign-ins of an invitation that wait for a choice of accounts. They belong to no connection yet, and a revocation would
 * end them as well. One that cannot be read counts as a sign-in of an unknown person.
 */
async function readUnfinishedMetaSignIns(client: Client): Promise<ProviderGrant[]> {
  const steps = await client.connectionInvitationStep.findMany({
    where: { connector: { in: ['meta', 'instagram', 'facebook_page'] }, encryptedAuthorization: { not: null }, authorizationExpiresAt: { gt: new Date() } },
    select: { connector: true, encryptedAuthorization: true },
  });
  return steps.map(({ connector, encryptedAuthorization }) => {
    let externalUserId: string | null = null;
    try {
      const held = JSON.parse(tokenEncryptionService.decrypt(encryptedAuthorization)!) as { externalUserId?: string | null; credentials?: { externalUserId?: string | null } };
      externalUserId = held.externalUserId ?? held.credentials?.externalUserId ?? null;
    } catch { /* Unknown, see above. */ }
    const app = connector === 'meta' ? adPlatformApps.META! : audienceApps.meta!;
    return { provider: app.provider, appId: app.appId(), userId: '', externalUserId, accountIds: [], encryptedAccessToken: null, encryptedRefreshToken: null };
  });
}

/**
 * Reads the live authorizations. Call it in the transaction that clears them, so that the tokens for the revocation
 * are the ones that were removed.
 */
export async function readProviderGrants(
  client: Client,
  filter: { workspaceId: string; provider?: string } | { sameAs: ProviderGrant[] },
): Promise<ProviderGrant[]> {
  const sameAs = 'sameAs' in filter ? filter.sameAs : [];
  const people = [
    { userId: { in: sameAs.map(({ userId }) => userId) } },
    { externalUserId: { in: sameAs.flatMap(({ externalUserId }) => externalUserId || []) } },
  ];
  const asksMeta = sameAs.some(({ appId }) => isMeta(appId));
  // Connections from before the identity was stored. The next refresh of a token adds it, and an expired one is over.
  const unknownAds = asksMeta ? [{ platform: 'META' as const, externalUserId: null, OR: [{ tokenExpiresAt: null }, { tokenExpiresAt: { gt: new Date() } }] }] : [];
  // A Page token can outlive the sign-in that it came from, so here the date proves nothing.
  const unknownAudiences = asksMeta ? [{ provider: { in: ['meta', 'meta_messaging', 'whatsapp_messaging'] }, externalUserId: null }] : [];
  const google = sameAs.filter(({ appId }) => isGoogle(appId));
  // Older rows do not say whose they are, and one of YouTube can name a channel instead. The next refresh adds the person.
  const unknownPerson = google.some(({ externalUserId }) => !readGoogleIdentity(externalUserId)) ? {} : { OR: [{ externalUserId: null }, { externalUserId: { startsWith: 'UC' } }] };
  // Google Ads needs a new sign-in after a refusal. YouTube tries again, so there the status proves nothing.
  const unknownGoogleAds = google.length ? [{ platform: 'GOOGLE' as const, status: 'CONNECTED' as const, ...unknownPerson }] : [];
  const unknownYouTube = google.length ? [{ provider: 'youtube', ...unknownPerson }] : [];
  const accounts = { some: { externalAccountId: { in: sameAs.flatMap(({ accountIds }) => accountIds) } } };
  const scope = 'sameAs' in filter ? null : { workspaceId: filter.workspaceId };
  const hasToken = { OR: [{ encryptedAccessToken: { not: null } }, { encryptedRefreshToken: { not: null } }] };
  const token = { userId: true, externalUserId: true, encryptedAccessToken: true, encryptedRefreshToken: true } as const;
  const platforms = await client.platformConnection.findMany({
    where: { AND: [hasToken, scope || { OR: [...people, ...unknownAds, ...unknownGoogleAds, { adAccounts: accounts }] }] },
    select: { ...token, platform: true, adAccounts: { select: { externalAccountId: true } } },
  });
  const audiences = await client.socialAudienceAuthConnection.findMany({
    where: { AND: [hasToken, scope || { OR: [...people, ...unknownAudiences, ...unknownYouTube, { socialAudienceConnections: accounts }] }] },
    select: { ...token, provider: true, socialAudienceConnections: { select: { externalAccountId: true } } },
  });
  const organic = await client.organicSocialAuthConnection.findMany({
    where: { AND: [hasToken, scope || { OR: people }] }, select: { ...token, provider: true },
  });

  const grants: ProviderGrant[] = [
    ...platforms.flatMap(({ platform, adAccounts, ...grant }) => {
      const app = adPlatformApps[platform];
      return app ? [{ ...grant, provider: app.provider, appId: app.appId(), accountIds: adAccounts.map((row) => row.externalAccountId) }] : [];
    }),
    ...audiences.flatMap(({ provider, socialAudienceConnections, ...grant }) => {
      const app = audienceApps[provider];
      return app ? [{
        ...grant, provider: app.provider, appId: app.appId(), accountIds: socialAudienceConnections.map((row) => row.externalAccountId),
      }] : [];
    }),
    ...organic.map(({ provider, ...grant }) => ({ ...grant, provider, appId: `${provider}:organic`, accountIds: [] })),
    ...(asksMeta ? await readUnfinishedMetaSignIns(client) : []),
  ];
  return 'provider' in filter && filter.provider ? grants.filter(({ provider }) => provider === filter.provider) : grants;
}

/** Providers whose revocation ends every connection of the same person or team with the same app. */
const endsWholeGrant = (appId: string) => /^(meta|google|slack|discord)(:|$)/.test(appId);

function mayBeSameGrant(grant: ProviderGrant, other: ProviderGrant) {
  if (grant.appId !== other.appId) return false;
  const [person, otherPerson] = isGoogle(grant.appId)
    ? [readGoogleIdentity(grant.externalUserId), readGoogleIdentity(other.externalUserId)] : [grant.externalUserId, other.externalUserId];
  if (person && otherPerson) return person === otherPerson;
  // Neither the AdPulse user nor a common account says who signed in there.
  if (isMeta(grant.appId) || isGoogle(grant.appId)) return true;
  return grant.userId === other.userId || grant.accountIds.some((id) => other.accountIds.includes(id));
}

const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
const basic = (id: string, secret: string) => ({ Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` });

/** Resolves when the token is unusable. Throws when that is not certain. Null means that no endpoint is known. */
const revokers: Record<string, (tokens: { access: string | null; refresh: string | null; grant: ProviderGrant }) => Promise<unknown> | null> = {
  google: ({ access, refresh }) => providerAxios.post('https://oauth2.googleapis.com/revoke',
    new URLSearchParams({ token: refresh || access || '' }).toString(), { headers: form, timeout: REVOKE_TIMEOUT_MS }),
  meta: ({ access, grant }) => access && grant.externalUserId
    ? providerAxios.delete(`https://graph.facebook.com/${resolveMetaGraphVersion(process.env.AD_PULSE_META_API_VERSION)}/${encodeURIComponent(grant.externalUserId)}/permissions`,
      { headers: { Authorization: `Bearer ${access}` }, timeout: REVOKE_TIMEOUT_MS })
    : null,
  slack: async ({ access }) => {
    const { data } = await providerAxios.post<{ ok?: boolean; error?: string }>('https://slack.com/api/auth.revoke', '',
      { headers: { ...form, Authorization: `Bearer ${access}` }, timeout: REVOKE_TIMEOUT_MS });
    if (!data.ok && !['token_revoked', 'token_expired', 'invalid_auth', 'account_inactive'].includes(data.error || '')) {
      throw new Error('Slack did not confirm the revocation');
    }
  },
  discord: ({ access, refresh }) => {
    const id = getDiscordClientId();
    const secret = getDiscordClientSecret();
    if (!id || !secret) return null;
    return providerAxios.post('https://discord.com/api/oauth2/token/revoke',
      new URLSearchParams({ token: refresh || access || '', token_type_hint: refresh ? 'refresh_token' : 'access_token' }).toString(),
      { headers: { ...form, ...basic(id, secret) }, timeout: REVOKE_TIMEOUT_MS });
  },
  x: ({ access, refresh }) => {
    const id = env('AD_PULSE_X_ORGANIC_CLIENT_ID', 'X_CLIENT_ID', 'TWITTER_CLIENT_ID');
    const secret = env('AD_PULSE_X_ORGANIC_CLIENT_SECRET', 'X_CLIENT_SECRET', 'TWITTER_CLIENT_SECRET');
    if (!id) return null;
    return providerAxios.post('https://api.x.com/2/oauth2/revoke',
      new URLSearchParams({ token: refresh || access || '', ...(secret ? {} : { client_id: id }) }).toString(),
      { headers: { ...form, ...(secret ? basic(id, secret) : {}) }, timeout: REVOKE_TIMEOUT_MS });
  },
  reddit: ({ access, refresh, grant }) => {
    const [id, secret, agent] = grant.appId === 'reddit:ads'
      ? [env('AD_PULSE_REDDIT_CLIENT_ID'), env('AD_PULSE_REDDIT_CLIENT_SECRET'), env('AD_PULSE_REDDIT_USER_AGENT')]
      : [env('AD_PULSE_REDDIT_ORGANIC_CLIENT_ID', 'REDDIT_ORGANIC_CLIENT_ID'),
        env('AD_PULSE_REDDIT_ORGANIC_CLIENT_SECRET', 'REDDIT_ORGANIC_CLIENT_SECRET'), env('AD_PULSE_REDDIT_ORGANIC_USER_AGENT', 'AD_PULSE_REDDIT_USER_AGENT')];
    if (!id || !secret) return null;
    return providerAxios.post('https://www.reddit.com/api/v1/revoke_token',
      new URLSearchParams({ token: refresh || access || '', token_type_hint: refresh ? 'refresh_token' : 'access_token' }).toString(),
      { headers: { ...form, ...basic(id, secret), 'User-Agent': agent || 'ad-pulse/1.0' }, timeout: REVOKE_TIMEOUT_MS });
  },
};

/** The provider answered that the token does not work any more, which is what we wanted. */
function isAlreadyInvalid(error: unknown) {
  if (!axios.isAxiosError(error)) return false;
  const body = error.response?.data as { error?: unknown } | undefined;
  if (body?.error === 'invalid_token') return true;
  return Boolean(body?.error && typeof body.error === 'object' && (body.error as { code?: unknown }).code === 190);
}

/** What really happened. Only tests and this module see `kept`. */
type GrantEnd = Exclude<RevocationOutcome, 'check'> | 'kept';

async function revokeGrant(grant: ProviderGrant, live: ProviderGrant[]): Promise<GrantEnd> {
  if (endsWholeGrant(grant.appId) && live.some((other) => mayBeSameGrant(grant, other))) return 'kept';
  try {
    const access = tokenEncryptionService.decrypt(grant.encryptedAccessToken);
    const refresh = tokenEncryptionService.decrypt(grant.encryptedRefreshToken);
    if (!access && !refresh) return 'manual';
    const request = revokers[grant.appId.split(':')[0]!]?.({ access, refresh, grant });
    if (!request) return 'manual';
    await request;
    return 'revoked';
  } catch (error) {
    if (isAlreadyInvalid(error)) return 'revoked';
    logger.warn('provider_grant_revocation_failed', { provider: grant.provider, error });
    return 'failed';
  }
}

/**
 * Everything that stores a sign-in with Meta calls this first, in the same transaction. It waits for a revocation that
 * runs for this person, and the next one sees the new connection. A sign-in from before a revocation is dead by then, and
 * the first import says that the person has to sign in again.
 */
export async function holdMetaGrant(tx: Prisma.TransactionClient, provider: keyof typeof metaAppIds, externalUserId: string | null | undefined) {
  if (externalUserId) await lockPersonGrant(tx, `meta:${metaAppIds[provider]!()}`, externalUserId);
}
/** The same for a sign-in with Google, for an ad platform or an audience provider. Other ones have nothing to wait for. */
export async function holdGoogleGrant(tx: Prisma.TransactionClient, app: 'GOOGLE' | 'youtube', externalUserId: string | null | undefined) {
  if (externalUserId) await lockPersonGrant(tx, (app === 'GOOGLE' ? adPlatformApps.GOOGLE! : audienceApps.youtube!).appId(), externalUserId);
}

const lockPersonGrant = (tx: Prisma.TransactionClient, appId: string, externalUserId: string) => (
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`adpulse.grant:${appId}:${externalUserId}`}, 0))`);

/** With these, a known person has one authorization for everything. Its revocations and new connections take turns. */
const isOfKnownPerson = ({ appId, externalUserId }: ProviderGrant) => Boolean(externalUserId) && (isMeta(appId) || isGoogle(appId));

/** Looks for other users of the authorization and ends it. Nobody can store a new connection of a known person in between. */
async function endGrant(grant: ProviderGrant, grants: ProviderGrant[]): Promise<GrantEnd> {
  try {
    if (!isOfKnownPerson(grant)) return await revokeGrant(grant, await readProviderGrants(prisma, { sameAs: grants }));
    return await prisma.$transaction(async (tx) => {
      await lockPersonGrant(tx, grant.appId, grant.externalUserId!);
      return revokeGrant(grant, await readProviderGrants(tx, { sameAs: [grant] }));
    }, { maxWait: 10_000, timeout: 4 * REVOKE_TIMEOUT_MS });
  } catch (error) {
    // Without the list we cannot rule out that somebody else depends on the authorization.
    logger.warn('provider_grant_lookup_failed', { provider: grant.provider, error });
    return 'failed';
  }
}

/** The true outcomes, in the order of the grants. Nobody outside the server may see them. */
export async function endProviderGrants(grants: ProviderGrant[]): Promise<GrantEnd[]> {
  // The grants of one person wait for each other anyway. Together they need one connection to the database.
  const queues: ProviderGrant[][] = [];
  for (const grant of grants) {
    const queue = isOfKnownPerson(grant)
      ? queues.find(([other]) => other!.appId === grant.appId && other!.externalUserId === grant.externalUserId) : undefined;
    if (queue) queue.push(grant); else queues.push([grant]);
  }
  const ends = new Map<ProviderGrant, GrantEnd>();
  await mapWithConcurrency(queues, 6, async (queue) => {
    for (const grant of queue) ends.set(grant, await endGrant(grant, grants));
  });
  return grants.map((grant) => ends.get(grant)!);
}

/**
 * Ends authorizations at the providers. Call it after the local copies are cleared and committed: whatever happens here,
 * AdPulse can no longer use them. It never throws.
 */
export async function revokeProviderGrants(grants: ProviderGrant[]): Promise<RevocationResult[]> {
  const ends = await endProviderGrants(grants);
  return grants.map((grant, index) => {
    const policy = findProviderPolicy(grant.provider);
    const end = ends[index]!;
    const outcome = end === 'kept' || endsWholeGrant(grant.appId) ? 'check' : end;
    return {
      provider: grant.provider,
      label: policy?.label || grant.provider,
      outcome,
      manualRevocation: outcome === 'revoked' ? null : policy?.manualRevocation || null,
    };
  });
}
