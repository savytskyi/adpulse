import { logger } from '../lib/logger';
import jwt from 'jsonwebtoken';
import axios from 'axios';
import jwkToPem from 'jwk-to-pem';
import {AppleUserData} from "../types";

type SigningKey = jwkToPem.JWK & { kid?: string };


interface AppleTokenPayload {
  iss: string;
  aud: string | string[];
  exp: number;
  iat: number;
  sub: string; // User's unique Apple ID
  c_hash?: string;
  email?: string;
  email_verified?: string | boolean; // Can be 'true' (string) or true (boolean)
  auth_time?: number;
  nonce_supported?: boolean;
  is_private_email?: string | boolean; // For private relay emails
  real_user_status?: number; // Indicates if Apple believes the user is real
}

export class AppleAuthService {
  private applePublicKeys: SigningKey[] | null = null;
  private keysFetchTimestamp: number | null = null;
  private readonly APPLE_KEYS_URI = 'https://appleid.apple.com/auth/keys';
  private readonly CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours in milliseconds

  constructor() {
    // No specific initialization needed for jwkToPem if imported as a function
  }

  /**
   * Fetches Apple's public keys for verifying ID tokens.
   * Implements caching to avoid excessive requests.
   */
  private async getApplePublicKeys(): Promise<SigningKey[]> {
    const now = Date.now();
    if (this.applePublicKeys && this.keysFetchTimestamp && (now - this.keysFetchTimestamp < this.CACHE_MAX_AGE_MS)) {
      return this.applePublicKeys;
    }

    try {
      const response = await axios.get<{ keys: SigningKey[] }>(this.APPLE_KEYS_URI);
      if (response.data && response.data.keys && response.data.keys.length > 0) {
        this.applePublicKeys = response.data.keys;
        this.keysFetchTimestamp = now;
        return this.applePublicKeys;
      }

      // If response format is unexpected but stale keys exist, use them with a warning
      if (this.applePublicKeys) {
        logger.warn('apple_auth_service_failed_to_refresh_apple_public_keys_invalid_format_from_apple_using_stale_keys');
        return this.applePublicKeys;
      }
      throw new Error('Failed to fetch Apple public keys or keys format is invalid, and no stale keys available.');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('apple_auth_service_error_fetching_apple_public_keys');
      // If fetching fails but stale keys exist, use them with a warning
      if (this.applePublicKeys) {
        logger.warn('apple_auth_service_error_fetching_apple_public_keys_using_stale_keys_due_to_fetch_failure');
        return this.applePublicKeys;
      }
      throw new Error(`Could not fetch Apple public keys and no stale keys available. Original error: ${errorMessage}`);
    }
  }

  /**
   * Core logic to verify an Apple ID token.
   * @param token The JWT ID token from Apple.
   * @param expectedAudiences An array of allowed audience values (client IDs/app IDs).
   * @param isWebToken Flag to differentiate minor logic, e.g., name handling.
   * @param userNameFromRequest Optional user name, typically from native client's first auth.
   */
  private async _verifyAppleTokenInternal(
    token: string,
    expectedAudiences: string[],
    isWebToken: boolean = false,
    userNameFromRequest?: string,
  ): Promise<AppleUserData | null> {
    try {
      const decodedHeader = jwt.decode(token, { complete: true });
      if (!decodedHeader || typeof decodedHeader === 'string' || !decodedHeader.header || !decodedHeader.header.kid) {
        logger.error('apple_auth_service_invalid_apple_token_missing_header_or_kid_in_header');
        return null;
      }
      const kid = decodedHeader.header.kid;

      let appleKeys: SigningKey[];
      try {
        appleKeys = await this.getApplePublicKeys();
      } catch (e) {
        logger.error('apple_auth_service_failed_to_retrieve_apple_public_keys_for_token_validation');
        return null; // Cannot proceed without keys
      }

      let signingKeyJwk = appleKeys.find((key) => key.kid === kid);

      // If key not found, try refreshing the cache once, as keys might have rotated
      if (!signingKeyJwk) {
        logger.warn('apple_auth_service_no_matching_apple_public_key_found_for_kid_invalidating_cache_and_retrying_once');
        this.applePublicKeys = null;
        this.keysFetchTimestamp = null;
        try {
            appleKeys = await this.getApplePublicKeys(); // Fetch fresh keys
        } catch (e) {
            logger.error('apple_auth_service_failed_to_get_fresh_apple_public_keys_after_cache_invalidation');
            return null; // Cannot proceed if fresh keys also fail
        }
        signingKeyJwk = appleKeys.find((key) => key.kid === kid);

        if (!signingKeyJwk) {
          logger.error('apple_auth_service_no_matching_apple_public_key_found_for_kid_even_after_cache_refresh');
          return null;
        }
      }

      const publicKey = jwkToPem(signingKeyJwk);

      const validAudiences = expectedAudiences.filter(aud => aud && aud.trim() !== '');
      if (validAudiences.length === 0) {
          logger.error('apple_auth_service_no_valid_audience_provided_for_apple_token_verification_ensure_apple_app_id_or_apple_client_id_are_set');
          return null;
      }

      const payload = jwt.verify(token, publicKey, {
        issuer: 'https://appleid.apple.com', // Apple's issuer URL
        algorithms: ['RS256'], // Apple uses RS256
        audience: validAudiences as [string, ...string[]],
      }) as AppleTokenPayload; // Cast to your defined payload type

      let nameToStore: string | undefined;
      if (!isWebToken) { // For native tokens (validateToken)
        nameToStore = userNameFromRequest || ''; // Keep original behavior: empty string if name not provided
      } else { // For web tokens (validateWebToken)
        nameToStore = undefined; // Name is not typically passed/expected this way for web ID tokens
      }

      return {
        appleId: payload.sub,
        email: payload.email, // Email may be undefined (e.g., if user hides it or not requested)
        emailVerified: payload.email_verified === true || payload.email_verified === 'true',
        name: nameToStore,
      };

    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        logger.error('apple_auth_service_apple_token_validation_failed_token_has_expired', { error: error.message });
      } else if (error instanceof jwt.JsonWebTokenError) { // Broad category for JWT errors (e.g., invalid signature, audience, issuer)
        logger.error('apple_auth_service_apple_token_validation_failed');
      } else {
        logger.error('apple_auth_service_an_unexpected_error_occurred_during_apple_token_validation');
      }
      return null;
    }
  }

  /**
   * Validates an Apple ID token, typically obtained from a native iOS/macOS client.
   * The token's audience can be the app's bundle ID (APPLE_APP_ID) or a services ID (APPLE_CLIENT_ID).
   * @param identityToken The Apple ID token (JWT).
   * @param userName Optional. The user's full name, usually available on the first sign-in from the client.
   *                 Apple only provides this on the initial authorization.
   * @returns {Promise<AppleUserData | null>} User data if validation is successful, otherwise null.
   */
  async validateToken(identityToken: string, userName?: string): Promise<AppleUserData | null> {
    const audiences: string[] = [];
    // Native app tokens usually have the Bundle ID as audience.
    if (process.env.APPLE_APP_ID) {
        audiences.push(process.env.APPLE_APP_ID);
    }
    // Some setups might use a Service ID (Client ID) for native apps, or you might want to accept both.
    if (process.env.APPLE_CLIENT_ID) {
        audiences.push(process.env.APPLE_CLIENT_ID);
    }

    if (audiences.filter(aud => aud && aud.trim() !== '').length === 0) {
      logger.error('apple_auth_service_apple_audience_environment_variables_apple_app_id_and_or_apple_client_id_are_not_configured_correctly_for_native_token_validation');
      return null;
    }
    return this._verifyAppleTokenInternal(identityToken, audiences, false, userName);
  }

  /**
   * Validates an Apple ID token, typically obtained from a web client (Sign in with Apple JS).
   * The token's audience is the Service ID (APPLE_CLIENT_ID).
   * @param idToken The Apple ID token (JWT).
   * @param _code Optional. The authorization code. Not used in this ID token validation logic
   *              but often part of the Apple Sign In response on the web. It can be used to
   *              fetch refresh tokens and more user info from Apple's token endpoint.
   * @returns {Promise<AppleUserData | null>} User data if validation is successful, otherwise null.
   *                                        The 'name' field in AppleUserData will typically be undefined,
   *                                        as name is usually part of the initial POST data from Apple, not the id_token itself.
   */
  async validateWebToken(idToken: string, _code?: string): Promise<AppleUserData | null> {
    const clientId = process.env.APPLE_CLIENT_ID;
    if (!clientId || clientId.trim() === '') {
      logger.error('apple_auth_service_apple_client_id_environment_variable_is_not_set_or_is_empty_for_web_token_validation');
      return null;
    }
    // For web tokens, userName is not passed directly with the ID token in this manner.
    // Name (if provided by user) comes in the initial POST from Apple along with id_token.
    return this._verifyAppleTokenInternal(idToken, [clientId], true);
  }
}
