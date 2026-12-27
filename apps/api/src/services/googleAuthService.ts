import { logger } from '../lib/logger';
import { OAuth2Client } from 'google-auth-library';
import {GoogleUserData} from "../types";

export class GoogleAuthService {
  private client: OAuth2Client;
  private clientIds: string[];

  constructor() {
    this.clientIds = [
      process.env.GOOGLE_CLIENT_ID_IOS,
      process.env.GOOGLE_CLIENT_ID_ANDROID,
      process.env.GOOGLE_CLIENT_ID_ANDROID_DEBUG,
      process.env.GOOGLE_CLIENT_ID_WEB,
    ].filter(Boolean) as string[];

    this.client = new OAuth2Client();
  }

  async validateToken(token: string): Promise<GoogleUserData | null> {
    try {
      const ticket = await this.client.verifyIdToken({
        idToken: token,
        audience: this.clientIds,
      });

      const payload = ticket.getPayload();

      if (!payload) {
        logger.error('google_auth_service_no_payload_in_google_token');
        return null;
      }

      // Check issuer
      if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) {
        logger.error('google_auth_service_invalid_google_token_issuer');
        return null;
      }

      return {
        googleId: payload.sub,
        email: payload.email,
        emailVerified: payload.email_verified === true,
        name: payload.name,
        profilePhotoUrl: payload.picture,
      };
    } catch (error) {
      logger.error('google_auth_service_google_token_validation_error', { error: error });
      return null;
    }
  }
}
