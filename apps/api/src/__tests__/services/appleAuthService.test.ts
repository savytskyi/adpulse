import { AppleAuthService } from '../../services/appleAuthService';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import jwkToPem from 'jwk-to-pem';

jest.mock('axios');
jest.mock('jsonwebtoken');
jest.mock('jwk-to-pem');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedJwt = jwt as jest.Mocked<typeof jwt>;
const mockedJwkToPem = jwkToPem as jest.MockedFunction<typeof jwkToPem>;

describe('AppleAuthService', () => {
  let appleAuthService: AppleAuthService;
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;

  const mockAppleKeys = [
    {
      kty: 'RSA',
      kid: 'test-key-id',
      use: 'sig',
      alg: 'RS256',
      n: 'test-n-value',
      e: 'AQAB'
    }
  ];

  const mockValidPayload = {
    iss: 'https://appleid.apple.com',
    aud: 'com.test.app',
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    sub: 'test-apple-id',
    email: 'test@example.com',
    email_verified: 'true'
  };

  beforeEach(() => {
    appleAuthService = new AppleAuthService();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
    
    // Reset environment variables
    process.env.APPLE_APP_ID = 'com.test.app';
    process.env.APPLE_CLIENT_ID = 'com.test.service';
    
    jest.clearAllMocks();
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
  });

  describe('getApplePublicKeys', () => {
    it('should fetch and cache Apple public keys', async () => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });

      // Access private method via any type
      const keys = await (appleAuthService as any).getApplePublicKeys();

      expect(keys).toEqual(mockAppleKeys);
      expect(mockedAxios.get).toHaveBeenCalledWith('https://appleid.apple.com/auth/keys');
    });

    it('should use cached keys when they are fresh', async () => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });

      // First call - should fetch
      await (appleAuthService as any).getApplePublicKeys();
      
      // Second call - should use cache
      await (appleAuthService as any).getApplePublicKeys();

      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should handle axios errors and use stale keys if available', async () => {
      // First successful call to populate cache
      mockedAxios.get.mockResolvedValueOnce({
        data: { keys: mockAppleKeys }
      });
      await (appleAuthService as any).getApplePublicKeys();

      // Make keys stale by manipulating timestamp
      (appleAuthService as any).keysFetchTimestamp = Date.now() - 25 * 60 * 60 * 1000;

      // Second call fails
      mockedAxios.get.mockRejectedValue(new Error('Network error'));

      const keys = await (appleAuthService as any).getApplePublicKeys();

      expect(keys).toEqual(mockAppleKeys);
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"apple_auth_service_error_fetching_apple_public_keys"'));
      expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"apple_auth_service_error_fetching_apple_public_keys_using_stale_keys_due_to_fetch_failure"'));
    });

    it('should throw error when no keys available and fetch fails', async () => {
      mockedAxios.get.mockRejectedValue(new Error('Network error'));

      await expect((appleAuthService as any).getApplePublicKeys()).rejects.toThrow(
        'Could not fetch Apple public keys and no stale keys available. Original error: Network error'
      );
    });

    it('should handle non-Error failures when fetching keys', async () => {
      mockedAxios.get.mockRejectedValue('Network down');

      await expect((appleAuthService as any).getApplePublicKeys()).rejects.toThrow(
        'Could not fetch Apple public keys and no stale keys available. Original error: Network down'
      );
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"apple_auth_service_error_fetching_apple_public_keys"'));
    });

    it('should use stale keys when response format is invalid', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: { keys: mockAppleKeys }
      });

      await (appleAuthService as any).getApplePublicKeys();

      (appleAuthService as any).keysFetchTimestamp = Date.now() - 25 * 60 * 60 * 1000;
      mockedAxios.get.mockResolvedValueOnce({ data: { keys: [] } });

      const keys = await (appleAuthService as any).getApplePublicKeys();

      expect(keys).toEqual(mockAppleKeys);
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_failed_to_refresh_apple_public_keys_invalid_format_from_apple_using_stale_keys"')
      );
    });

    it('should throw when response format is invalid and no stale keys exist', async () => {
      mockedAxios.get.mockResolvedValue({ data: { keys: [] } });

      await expect((appleAuthService as any).getApplePublicKeys()).rejects.toThrow(
        'Failed to fetch Apple public keys or keys format is invalid, and no stale keys available.'
      );
    });
  });

  describe('validateToken', () => {
    beforeEach(() => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });
      
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'test-key-id' },
        payload: mockValidPayload
      } as any);
      
      mockedJwt.verify.mockReturnValue(mockValidPayload as any);
      mockedJwkToPem.mockReturnValue('mock-pem-key');
    });

    it('should validate token successfully with userName', async () => {
      const result = await appleAuthService.validateToken('valid-token', 'John Doe');

      expect(result).toEqual({
        appleId: 'test-apple-id',
        email: 'test@example.com',
        emailVerified: true,
        name: 'John Doe'
      });
    });

    it('should validate token successfully without userName', async () => {
      const result = await appleAuthService.validateToken('valid-token');

      expect(result).toEqual({
        appleId: 'test-apple-id',
        email: 'test@example.com',
        emailVerified: true,
        name: ''
      });
    });

    it('should return null when no audience environment variables are set', async () => {
      delete process.env.APPLE_APP_ID;
      delete process.env.APPLE_CLIENT_ID;

      const result = await appleAuthService.validateToken('valid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_apple_audience_environment_variables_apple_app_id_and_or_apple_client_id_are_not_configured_correctly_for_native_token_validation"')
      );
    });

    it('should return null when token header is invalid', async () => {
      mockedJwt.decode.mockReturnValue(null);

      const result = await appleAuthService.validateToken('invalid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"apple_auth_service_invalid_apple_token_missing_header_or_kid_in_header"'));
    });

    it('should use default internal verification settings when isWebToken is omitted', async () => {
      mockedJwt.decode.mockReturnValue(null);

      const result = await (appleAuthService as any)._verifyAppleTokenInternal(
        'invalid-token',
        ['com.test.app']
      );

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"apple_auth_service_invalid_apple_token_missing_header_or_kid_in_header"'));
    });

    it('should handle JWT verification errors', async () => {
      mockedJwt.verify.mockImplementation(() => {
        throw new jwt.TokenExpiredError('Token expired', new Date());
      });

      const result = await appleAuthService.validateToken('expired-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('"event":"apple_auth_service_apple_token_validation_failed_token_has_expired"'));
    });

    it('should handle key not found and retry with fresh keys', async () => {
      const freshKeys = [
        {
          kty: 'RSA',
          kid: 'fresh-key-id',
          use: 'sig',
          alg: 'RS256',
          n: 'fresh-n-value',
          e: 'AQAB'
        }
      ];

      mockedJwt.decode.mockReturnValue({
        header: { kid: 'fresh-key-id' },
        payload: mockValidPayload
      } as any);

      // First call returns old keys without matching kid
      mockedAxios.get
        .mockResolvedValueOnce({ data: { keys: mockAppleKeys } })
        .mockResolvedValueOnce({ data: { keys: freshKeys } });

      const result = await appleAuthService.validateToken('valid-token');

      expect(result).toEqual({
        appleId: 'test-apple-id',
        email: 'test@example.com',
        emailVerified: true,
        name: ''
      });
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_no_matching_apple_public_key_found_for_kid_invalidating_cache_and_retrying_once"')
      );
    });

    it('should return null when fetching Apple public keys fails', async () => {
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'test-key-id' },
        payload: mockValidPayload
      } as any);

      jest.spyOn(appleAuthService as any, 'getApplePublicKeys')
        .mockRejectedValue(new Error('Key fetch failed'));

      const result = await appleAuthService.validateToken('valid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_failed_to_retrieve_apple_public_keys_for_token_validation"')
      );
    });

    it('should return null when key is missing after cache refresh', async () => {
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'missing-key' },
        payload: mockValidPayload
      } as any);

      mockedAxios.get
        .mockResolvedValueOnce({ data: { keys: mockAppleKeys } })
        .mockResolvedValueOnce({ data: { keys: mockAppleKeys } });

      const result = await appleAuthService.validateToken('valid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_no_matching_apple_public_key_found_for_kid_even_after_cache_refresh"')
      );
    });

    it('should return null when cache refresh fails', async () => {
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'missing-key' },
        payload: mockValidPayload
      } as any);

      mockedAxios.get
        .mockResolvedValueOnce({ data: { keys: mockAppleKeys } })
        .mockRejectedValueOnce(new Error('Refresh failed'));

      const result = await appleAuthService.validateToken('valid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_failed_to_get_fresh_apple_public_keys_after_cache_invalidation"')
      );
    });
  });

  describe('validateWebToken', () => {
    beforeEach(() => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });
      
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'test-key-id' },
        payload: mockValidPayload
      } as any);
      
      mockedJwt.verify.mockReturnValue(mockValidPayload as any);
      mockedJwkToPem.mockReturnValue('mock-pem-key');
    });

    it('should validate web token successfully', async () => {
      const result = await appleAuthService.validateWebToken('valid-web-token');

      expect(result).toEqual({
        appleId: 'test-apple-id',
        email: 'test@example.com',
        emailVerified: true,
        name: undefined
      });
    });

    it('should return null when APPLE_CLIENT_ID is not set', async () => {
      delete process.env.APPLE_CLIENT_ID;

      const result = await appleAuthService.validateWebToken('valid-web-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_apple_client_id_environment_variable_is_not_set_or_is_empty_for_web_token_validation"')
      );
    });

    it('should validate web token with authorization code', async () => {
      const result = await appleAuthService.validateWebToken('valid-web-token', 'auth-code');

      expect(result).toEqual({
        appleId: 'test-apple-id',
        email: 'test@example.com',
        emailVerified: true,
        name: undefined
      });
    });

    it('should return null when no valid audiences are provided', async () => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'test-key-id' },
        payload: mockValidPayload
      } as any);
      mockedJwt.verify.mockReturnValue(mockValidPayload as any);
      mockedJwkToPem.mockReturnValue('mock-pem-key');

      const result = await (appleAuthService as any)._verifyAppleTokenInternal(
        'valid-token',
        [' ', ''],
        false
      );

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_no_valid_audience_provided_for_apple_token_verification_ensure_apple_app_id_or_apple_client_id_are_set"')
      );
    });
  });

  describe('error handling', () => {
    it('should handle JsonWebTokenError', async () => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });
      
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'test-key-id' },
        payload: mockValidPayload
      } as any);
      
      mockedJwt.verify.mockImplementation(() => {
        throw new jwt.JsonWebTokenError('Invalid signature');
      });
      
      mockedJwkToPem.mockReturnValue('mock-pem-key');

      const result = await appleAuthService.validateToken('invalid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_apple_token_validation_failed"')
      );
    });

    it('should handle unexpected non-Error failures during verification', async () => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });

      mockedJwt.decode.mockReturnValue({
        header: { kid: 'test-key-id' },
        payload: mockValidPayload
      } as any);

      mockedJwt.verify.mockImplementation(() => {
        throw 'Unexpected verification failure';
      });

      mockedJwkToPem.mockReturnValue('mock-pem-key');

      const result = await appleAuthService.validateToken('invalid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_an_unexpected_error_occurred_during_apple_token_validation"')
      );
    });

    it('should handle unexpected errors', async () => {
      mockedAxios.get.mockResolvedValue({
        data: { keys: mockAppleKeys }
      });
      
      mockedJwt.decode.mockReturnValue({
        header: { kid: 'test-key-id' },
        payload: mockValidPayload
      } as any);
      
      mockedJwt.verify.mockImplementation(() => {
        throw new Error('Unexpected error');
      });
      
      mockedJwkToPem.mockReturnValue('mock-pem-key');

      const result = await appleAuthService.validateToken('invalid-token');

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"apple_auth_service_an_unexpected_error_occurred_during_apple_token_validation"')
      );
    });
  });
});
