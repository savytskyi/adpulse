import { FacebookAuthService } from '../../services/facebookAuthService';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import jwkToPem from 'jwk-to-pem';

jest.mock('axios');
jest.mock('jsonwebtoken');
jest.mock('jwk-to-pem', () => jest.fn(() => 'mock-pem'));

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedJwt = jwt as jest.Mocked<typeof jwt>;
const mockedJwkToPem = jwkToPem as jest.MockedFunction<typeof jwkToPem>;
const originalEnv = { ...process.env };

describe('FacebookAuthService', () => {
  let facebookAuthService: FacebookAuthService;
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;

  beforeEach(() => {
    facebookAuthService = new FacebookAuthService();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
    
    // Set up environment variables
    process.env.FACEBOOK_APP_ID = 'test-app-id';
    process.env.FACEBOOK_APP_SECRET = 'test-app-secret';
    
    jest.clearAllMocks();
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    process.env = { ...originalEnv };
  });

  describe('validateToken', () => {
    describe('when Facebook app credentials are not configured', () => {
      it('should return null and log error when app ID is missing', async () => {
        delete process.env.FACEBOOK_APP_ID;

        const result = await facebookAuthService.validateToken('test-token');

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_facebook_app_credentials_not_configured"'));
      });

      it('should return null and log error when app secret is missing', async () => {
        delete process.env.FACEBOOK_APP_SECRET;

        const result = await facebookAuthService.validateToken('test-token');

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_facebook_app_credentials_not_configured"'));
      });
    });

    describe('when token is JWT format (iOS)', () => {
      const jwtToken = 'header.payload.signature';

      it('should successfully validate JWT token', async () => {
        const mockPayload = {
          sub: 'facebook123',
          email: 'test@example.com',
          email_verified: true,
          name: 'John Doe',
          picture: 'https://example.com/photo.jpg'
        };

        mockedJwt.decode.mockReturnValue({ header: { kid: 'kid123' } } as any);
        mockedJwt.verify.mockReturnValue(mockPayload as any);
        mockedAxios.get.mockResolvedValueOnce({
          data: {
            keys: [
              { kid: 'kid123', kty: 'RSA', n: 'test', e: 'AQAB' },
            ],
          },
        });

        const result = await facebookAuthService.validateToken(jwtToken);

        expect(result).toEqual({
          facebookId: 'facebook123',
          email: 'test@example.com',
          emailVerified: true,
          name: 'John Doe',
          profilePhotoUrl: 'https://example.com/photo.jpg'
        });
        expect(mockedJwt.decode).toHaveBeenCalledWith(jwtToken, { complete: true });
        expect(mockedJwkToPem).toHaveBeenCalled();
        expect(mockedJwt.verify).toHaveBeenCalled();
      });

      it('should return null when app ID is missing for JWT token', async () => {
        delete process.env.FACEBOOK_APP_ID;

        const result = await facebookAuthService.validateToken(jwtToken);

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_facebook_app_credentials_not_configured"'));
      });

      it('should return null when JWT header is invalid', async () => {
        mockedJwt.decode.mockReturnValue(null);

        const result = await facebookAuthService.validateToken(jwtToken);

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_invalid_facebook_jwt_token"'));
      });

      it('should return null when JWT verification fails', async () => {
        mockedJwt.decode.mockReturnValue({ header: { kid: 'kid123' } } as any);
        mockedAxios.get.mockResolvedValueOnce({
          data: {
            keys: [
              { kid: 'kid123', kty: 'RSA', n: 'test', e: 'AQAB' },
            ],
          },
        });
        mockedJwt.verify.mockImplementation(() => {
          throw new Error('Bad JWT');
        });

        const result = await facebookAuthService.validateToken(jwtToken);

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_facebook_jwt_validation_error"'));
      });

      it('should return null when no matching signing key exists after refresh', async () => {
        mockedJwt.decode.mockReturnValue({ header: { kid: 'kid123' } } as any);
        mockedAxios.get
          .mockResolvedValueOnce({
            data: {
              keys: [{ kid: 'other', kty: 'RSA', n: 'test', e: 'AQAB' }],
            },
          })
          .mockResolvedValueOnce({
            data: {
              keys: [{ kid: 'another', kty: 'RSA', n: 'test', e: 'AQAB' }],
            },
          });

        const result = await facebookAuthService.validateToken(jwtToken);

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_no_matching_facebook_public_key_found_for_jwt"'));
      });

      it('should recover when signing key is available after refresh', async () => {
        const mockPayload = {
          sub: 'facebook123',
          email: 'test@example.com',
          email_verified: true,
          name: 'John Doe',
        };

        mockedJwt.decode.mockReturnValue({ header: { kid: 'kid123' } } as any);
        mockedJwt.verify.mockReturnValue(mockPayload as any);
        mockedAxios.get
          .mockResolvedValueOnce({
            data: {
              keys: [{ kid: 'other', kty: 'RSA', n: 'test', e: 'AQAB' }],
            },
          })
          .mockResolvedValueOnce({
            data: {
              keys: [{ kid: 'kid123', kty: 'RSA', n: 'test', e: 'AQAB' }],
            },
          });

        const result = await facebookAuthService.validateToken(jwtToken);

        expect(result?.facebookId).toBe('facebook123');
        expect(mockedJwt.verify).toHaveBeenCalled();
      });

      it('should return null when JWT payload is missing sub', async () => {
        mockedJwt.decode.mockReturnValue({ header: { kid: 'kid123' } } as any);
        mockedAxios.get.mockResolvedValueOnce({
          data: {
            keys: [{ kid: 'kid123', kty: 'RSA', n: 'test', e: 'AQAB' }],
          },
        });
        mockedJwt.verify.mockReturnValue({ email: 'test@example.com' } as any);

        const result = await facebookAuthService.validateToken(jwtToken);

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_invalid_facebook_jwt_payload"'));
      });
    });

    describe('when token is regular access token', () => {
      const accessToken = 'regular-access-token';

      it('should successfully validate access token', async () => {
        const mockDebugResponse = {
          data: {
            data: {
              is_valid: true,
              user_id: 'facebook123'
            }
          }
        };

        const mockUserResponse = {
          data: {
            name: 'John Doe',
            email: 'test@example.com',
            email_verified: true,
            picture: {
              data: {
                url: 'https://example.com/photo.jpg'
              }
            }
          }
        };

        mockedAxios.get
          .mockResolvedValueOnce(mockDebugResponse)
          .mockResolvedValueOnce(mockUserResponse);

        const result = await facebookAuthService.validateToken(accessToken);

        expect(result).toEqual({
          facebookId: 'facebook123',
          email: 'test@example.com',
          emailVerified: true,
          name: 'John Doe',
          profilePhotoUrl: 'https://example.com/photo.jpg'
        });

        // Verify debug token call
        expect(mockedAxios.get).toHaveBeenCalledWith(
          'https://graph.facebook.com/debug_token',
          {
            params: {
              input_token: accessToken,
              access_token: 'test-app-id|test-app-secret'
            }
          }
        );

        // Verify user data call
        expect(mockedAxios.get).toHaveBeenCalledWith(
          'https://graph.facebook.com/facebook123',
          {
            params: {
              fields: 'name,email,email_verified,picture',
              access_token: accessToken
            }
          }
        );
      });

      it('should return null when token is invalid', async () => {
        const mockDebugResponse = {
          data: {
            data: {
              is_valid: false,
              error: 'Invalid token'
            }
          }
        };

        mockedAxios.get.mockResolvedValueOnce(mockDebugResponse);

        const result = await facebookAuthService.validateToken(accessToken);

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_invalid_facebook_token"'));
      });

      it('should handle missing profile picture gracefully', async () => {
        const mockDebugResponse = {
          data: {
            data: {
              is_valid: true,
              user_id: 'facebook123'
            }
          }
        };

        const mockUserResponse = {
          data: {
            name: 'John Doe',
            email: 'test@example.com',
            email_verified: false
            // No picture field
          }
        };

        mockedAxios.get
          .mockResolvedValueOnce(mockDebugResponse)
          .mockResolvedValueOnce(mockUserResponse);

        const result = await facebookAuthService.validateToken(accessToken);

        expect(result).toEqual({
          facebookId: 'facebook123',
          email: 'test@example.com',
          emailVerified: false,
          name: 'John Doe',
          profilePhotoUrl: undefined
        });
      });

      it('should handle axios errors gracefully', async () => {
        mockedAxios.get.mockRejectedValue(new Error('Network error'));

        const result = await facebookAuthService.validateToken(accessToken);

        expect(result).toBeNull();
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"facebook_auth_service_facebook_token_validation_error"'));
      });
    });

    describe('token format detection', () => {
      it('should detect JWT token format correctly', async () => {
        const jwtToken = 'header.payload.signature';
        const mockPayload = {
          sub: 'facebook123',
          email: 'test@example.com',
          name: 'John Doe'
        };

        mockedJwt.decode.mockReturnValue({ header: { kid: 'kid123' } } as any);
        mockedJwt.verify.mockReturnValue(mockPayload as any);
        mockedAxios.get.mockResolvedValueOnce({
          data: {
            keys: [
              { kid: 'kid123', kty: 'RSA', n: 'test', e: 'AQAB' },
            ],
          },
        });

        await facebookAuthService.validateToken(jwtToken);

        expect(mockedJwt.decode).toHaveBeenCalledWith(jwtToken, { complete: true });
        expect(mockedAxios.get).toHaveBeenCalled();
      });

      it('should detect regular access token format correctly', async () => {
        const accessToken = 'regular-token-without-dots';
        const mockDebugResponse = {
          data: {
            data: {
              is_valid: true,
              user_id: 'facebook123'
            }
          }
        };

        const mockUserResponse = {
          data: {
            name: 'John Doe',
            email: 'test@example.com'
          }
        };

        mockedAxios.get
          .mockResolvedValueOnce(mockDebugResponse)
          .mockResolvedValueOnce(mockUserResponse);

        await facebookAuthService.validateToken(accessToken);

        expect(mockedAxios.get).toHaveBeenCalled();
        expect(mockedJwt.decode).not.toHaveBeenCalled();
      });

      it('should handle token with dots but not JWT format', async () => {
        const tokenWithDots = 'token.with.only.two.parts'; // Not 3 parts, so not JWT
        const mockDebugResponse = {
          data: {
            data: {
              is_valid: true,
              user_id: 'facebook123'
            }
          }
        };

        const mockUserResponse = {
          data: {
            name: 'John Doe',
            email: 'test@example.com'
          }
        };

        mockedAxios.get
          .mockResolvedValueOnce(mockDebugResponse)
          .mockResolvedValueOnce(mockUserResponse);

        await facebookAuthService.validateToken(tokenWithDots);

        expect(mockedAxios.get).toHaveBeenCalled();
        expect(mockedJwt.decode).not.toHaveBeenCalled();
      });
    });

    describe('getFacebookPublicKeys', () => {
      it('returns cached keys when still fresh', async () => {
        mockedAxios.get.mockResolvedValueOnce({
          data: {
            keys: [{ kid: 'kid123', kty: 'RSA', n: 'test', e: 'AQAB' }],
          },
        });

        const firstKeys = await (facebookAuthService as any).getFacebookPublicKeys();
        const secondKeys = await (facebookAuthService as any).getFacebookPublicKeys();

        expect(firstKeys).toEqual(secondKeys);
        expect(mockedAxios.get).toHaveBeenCalledTimes(1);
      });

      it('uses cached keys when refresh fails', async () => {
        mockedAxios.get.mockResolvedValueOnce({
          data: {
            keys: [{ kid: 'kid123', kty: 'RSA', n: 'test', e: 'AQAB' }],
          },
        });

        const cachedKeys = await (facebookAuthService as any).getFacebookPublicKeys();
        (facebookAuthService as any).keysFetchTimestamp =
          Date.now() - 25 * 60 * 60 * 1000;

        mockedAxios.get.mockResolvedValueOnce({
          data: { keys: [] },
        });

        const result = await (facebookAuthService as any).getFacebookPublicKeys();

        expect(result).toEqual(cachedKeys);
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('"event":"facebook_auth_service_error_fetching_facebook_jwks"')
        );
        expect(consoleWarnSpy).toHaveBeenCalledWith(
          expect.stringContaining('"event":"facebook_auth_service_using_cached_facebook_jwks_due_to_fetch_failure"')
        );
      });

      it('throws when refresh fails and no cached keys exist', async () => {
        mockedAxios.get.mockRejectedValue(new Error('Network error'));

        await expect((facebookAuthService as any).getFacebookPublicKeys()).rejects.toThrow(
          'Network error'
        );

        expect(consoleErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('"event":"facebook_auth_service_error_fetching_facebook_jwks"')
        );
      });

      it('stringifies non-Error failures when fetching keys', async () => {
        mockedAxios.get.mockRejectedValue('bad');

        await expect((facebookAuthService as any).getFacebookPublicKeys()).rejects.toBe('bad');

        expect(consoleErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('"event":"facebook_auth_service_error_fetching_facebook_jwks"')
        );
      });
    });
  });
});
