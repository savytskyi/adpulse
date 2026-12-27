import { providerAxios as axios } from '../../../lib/providerRequests';
import { tokenEncryptionService } from '../../../lib/tokenEncryption';
import { resolveMetaGraphVersion } from '../providers/metaGraphVersion';

export type MetaMessagingProvider = 'instagram_messaging' | 'facebook_messenger';

type MetaProfileResult =
  | { profile: { displayName: string | null; username: string | null }; reason: null }
  | {
    profile: null;
    reason:
      | 'meta_connection_access_token_missing'
      | 'meta_connection_access_token_unreadable'
      | 'meta_profile_empty'
      | 'meta_profile_fetch_failed';
  };

function readText(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  return String(value).trim().slice(0, 255) || null;
}

function normalizeProfile(value: unknown) {
  const record: Record<string, unknown> = value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  const fullName = [readText(record.first_name), readText(record.last_name)].filter(Boolean).join(' ');
  return { displayName: readText(record.name) || readText(fullName), username: readText(record.username) };
}

function graphApiVersion() {
  return resolveMetaGraphVersion(
    process.env.AD_PULSE_META_MESSAGING_API_VERSION,
    process.env.AD_PULSE_META_AUDIENCE_API_VERSION,
    process.env.AD_PULSE_META_API_VERSION,
  );
}

/** Reads the name of a person who wrote to a connected Messenger page or Instagram account. It never throws. */
export async function fetchMetaProfile(
  provider: MetaMessagingProvider,
  encryptedAccessToken: string | null | undefined,
  personId: string,
): Promise<MetaProfileResult> {
  if (!encryptedAccessToken) return { profile: null, reason: 'meta_connection_access_token_missing' };

  let accessToken: string | null;
  try {
    accessToken = tokenEncryptionService.decrypt(encryptedAccessToken);
  } catch {
    return { profile: null, reason: 'meta_connection_access_token_unreadable' };
  }
  if (!accessToken) return { profile: null, reason: 'meta_connection_access_token_missing' };

  const fields = provider === 'instagram_messaging'
    ? 'name,username,profile_pic'
    : 'first_name,last_name,name,profile_pic';

  try {
    const response = await axios.get(`https://graph.facebook.com/${graphApiVersion()}/${personId}`, {
      params: { access_token: accessToken, fields },
    });
    const profile = normalizeProfile(response.data);
    return profile.displayName || profile.username
      ? { profile, reason: null }
      : { profile: null, reason: 'meta_profile_empty' };
  } catch {
    return { profile: null, reason: 'meta_profile_fetch_failed' };
  }
}
