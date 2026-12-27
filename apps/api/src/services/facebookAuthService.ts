import { logger } from '../lib/logger';
import jwt from 'jsonwebtoken';
import axios from 'axios';
import jwkToPem from 'jwk-to-pem';
import {FacebookUserData} from "../types";

type SigningKey = jwkToPem.JWK & { kid?: string };

export class FacebookAuthService {
  private facebookPublicKeys: SigningKey[] | null = null;
  private keysFetchTimestamp: number | null = null;
  private readonly JWKS_URL = process.env.FACEBOOK_JWKS_URL || 'https://www.facebook.com/.well-known/oauth/openid/jwks/';
  private readonly CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

  async validateToken(token: string): Promise<FacebookUserData | null> {
    try {
      const appId = process.env.FACEBOOK_APP_ID;
      const appSecret = process.env.FACEBOOK_APP_SECRET;

      // Check if token is JWT format (iOS) or regular access token
      const isJWT = token.includes('.') && token.split('.').length === 3;

      if (isJWT) {
        if (!appId) {
          logger.error('facebook_auth_service_facebook_app_credentials_not_configured');
          return null;
        }

        return await this.validateJwtToken(token, appId);
      } else {
        if (!appId || !appSecret) {
          logger.error('facebook_auth_service_facebook_app_credentials_not_configured');
          return null;
        }

        // Handle regular access token - verify with Facebook Graph API
        const debugUrl = 'https://graph.facebook.com/debug_token';
        const debugResponse = await axios.get(debugUrl, {
          params: {
            input_token: token,
            access_token: `${appId}|${appSecret}`,
          },
        });

        const debugData = debugResponse.data;

        if (!debugData.data?.is_valid) {
          logger.error('facebook_auth_service_invalid_facebook_token', { error: debugData.data?.error });
          return null;
        }

        const userId = debugData.data.user_id;

        // Get user data from Facebook Graph API
        const userResponse = await axios.get(`https://graph.facebook.com/${userId}`, {
          params: {
            fields: 'name,email,email_verified,picture',
            access_token: token,
          },
        });

        const userData = userResponse.data;

        return {
          facebookId: userId,
          email: userData.email,
          emailVerified: userData.email_verified === true,
          name: userData.name,
          profilePhotoUrl: userData.picture?.data?.url,
        };
      }
    } catch (error) {
      logger.error('facebook_auth_service_facebook_token_validation_error', { error: error });
      return null;
    }
  }

  private async validateJwtToken(token: string, appId: string): Promise<FacebookUserData | null> {
    try {
      const decodedHeader = jwt.decode(token, { complete: true });
      if (!decodedHeader || typeof decodedHeader === 'string' || !decodedHeader.header?.kid) {
        logger.error('facebook_auth_service_invalid_facebook_jwt_token');
        return null;
      }

      let keys = await this.getFacebookPublicKeys();
      let signingKey = keys.find((key) => key.kid === decodedHeader.header.kid);

      if (!signingKey) {
        this.facebookPublicKeys = null;
        this.keysFetchTimestamp = null;
        keys = await this.getFacebookPublicKeys();
        signingKey = keys.find((key) => key.kid === decodedHeader.header.kid);
        if (!signingKey) {
          logger.error('facebook_auth_service_no_matching_facebook_public_key_found_for_jwt');
          return null;
        }
      }

      const publicKey = jwkToPem(signingKey);
      const payload = jwt.verify(token, publicKey, {
        algorithms: ['RS256'],
        audience: appId,
        issuer: ['https://facebook.com', 'https://www.facebook.com'],
      });

      if (typeof payload === 'string' || typeof payload.sub !== 'string' || !payload.sub) {
        logger.error('facebook_auth_service_invalid_facebook_jwt_payload');
        return null;
      }

      const picture =
        typeof payload.picture === 'string'
          ? payload.picture
          : payload.picture?.data?.url;

      return {
        facebookId: payload.sub,
        email: payload.email,
        emailVerified: payload.email_verified === true,
        name: payload.name,
        profilePhotoUrl: picture,
      };
    } catch (error) {
      logger.error('facebook_auth_service_facebook_jwt_validation_error', { error: error });
      return null;
    }
  }

  private async getFacebookPublicKeys(): Promise<SigningKey[]> {
    const now = Date.now();
    if (this.facebookPublicKeys && this.keysFetchTimestamp &&
      now - this.keysFetchTimestamp < this.CACHE_MAX_AGE_MS) {
      return this.facebookPublicKeys;
    }

    try {
      const response = await axios.get<{ keys: SigningKey[] }>(this.JWKS_URL);
      if (response.data?.keys?.length) {
        this.facebookPublicKeys = response.data.keys;
        this.keysFetchTimestamp = now;
        return this.facebookPublicKeys;
      }
      throw new Error('Facebook JWKS response did not include keys');
    } catch (error) {
      logger.error('facebook_auth_service_error_fetching_facebook_jwks');
      if (this.facebookPublicKeys) {
        logger.warn('facebook_auth_service_using_cached_facebook_jwks_due_to_fetch_failure');
        return this.facebookPublicKeys;
      }
      throw error;
    }
  }
}
