import { legacyProviderAxios as axios } from '../../../lib/providerRequests';
import { logger } from '../../../lib/logger';

export const getGoogleAdsClientId = () => process.env.AD_PULSE_GOOGLE_ADS_CLIENT_ID?.trim() || process.env.GOOGLE_CLIENT_ID_WEB?.trim() || '';

/** The stable id of a person. An older YouTube connection can hold the id of a channel instead, which names nobody. */
export const readGoogleIdentity = (value: unknown): string | null => (typeof value === 'string' && value && !/^UC[\w-]{22}$/.test(value) ? value : null);

/**
 * Whose sign-in a token is. Google ends everything of one person and Cloud project together, so a disconnect has to know.
 * An import does not need it. Null means unknown, and then nothing that may be of the same person is ended.
 */
export async function fetchGoogleIdentity(accessToken: string | null | undefined): Promise<string | null> {
  if (!accessToken) return null;
  try {
    const { data } = await axios.get('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } });
    return readGoogleIdentity(data?.sub);
  } catch (error) {
    logger.warn('google_identity_lookup_failed', { error });
    return null;
  }
}
