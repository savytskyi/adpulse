import { TokenEncryptionService } from '../../../lib/tokenEncryption';

describe('TokenEncryptionService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalKey = process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
  const originalLegacyKey = process.env.TOKEN_ENCRYPTION_KEY;
  const originalJwtSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'unit-test-secret';
    delete process.env.TOKEN_ENCRYPTION_KEY;
    process.env.JWT_SECRET = 'jwt-secret-that-must-not-be-used';
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalKey === undefined) {
      delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = originalKey;
    }

    if (originalLegacyKey === undefined) {
      delete process.env.TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.TOKEN_ENCRYPTION_KEY = originalLegacyKey;
    }

    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
  });

  it('encrypts and decrypts tokens', () => {
    const service = new TokenEncryptionService();
    const encrypted = service.encrypt('token-123');

    expect(encrypted).not.toBe('token-123');
    expect(service.decrypt(encrypted)).toBe('token-123');
  });

  it('returns null for empty values', () => {
    const service = new TokenEncryptionService();

    expect(service.encrypt(null)).toBeNull();
    expect(service.decrypt(undefined)).toBeNull();
  });

  it('throws on malformed input', () => {
    const service = new TokenEncryptionService();

    expect(() => service.decrypt('bad-value')).toThrow('Invalid encrypted token format');
  });

  it('reads the configured encryption key lazily', () => {
    delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;

    const service = new TokenEncryptionService();

    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'late-bound-secret';
    const encrypted = service.encrypt('token-456');

    expect(service.decrypt(encrypted)).toBe('token-456');
  });

  it('supports the explicit legacy token encryption key', () => {
    delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = 'legacy-secret';
    const service = new TokenEncryptionService();

    const encrypted = service.encrypt('token-789');

    expect(service.decrypt(encrypted)).toBe('token-789');
  });

  it('does not fall back to JWT_SECRET when no token encryption key is configured', () => {
    delete process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY;
    delete process.env.TOKEN_ENCRYPTION_KEY;
    process.env.JWT_SECRET = 'jwt-secret';
    const service = new TokenEncryptionService();

    expect(() => service.encrypt('token-999')).toThrow('AD_PULSE_TOKEN_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is required');
  });

  it('rejects weak production token encryption keys', () => {
    process.env.NODE_ENV = 'production';
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'short-secret';
    const service = new TokenEncryptionService();

    expect(() => service.encrypt('token-123')).toThrow('Token encryption key must be at least 32 characters in production');
  });

  it('rejects placeholder production token encryption keys', () => {
    process.env.NODE_ENV = 'production';
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'replace-with-32-byte-secret-value';
    const service = new TokenEncryptionService();

    expect(() => service.encrypt('token-123')).toThrow('Token encryption key must not use a placeholder value in production');
  });
});
