import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const MIN_PRODUCTION_TOKEN_ENCRYPTION_KEY_LENGTH = 32;
const TOKEN_ENCRYPTION_KEY_REQUIRED_ERROR = 'AD_PULSE_TOKEN_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is required';
const TOKEN_ENCRYPTION_PLACEHOLDER_ERROR = 'Token encryption key must not use a placeholder value in production';

function tokenEncryptionKeyLengthError() {
  return `Token encryption key must be at least ${MIN_PRODUCTION_TOKEN_ENCRYPTION_KEY_LENGTH} characters in production`;
}

function isPlaceholderKey(value: string) {
  const normalized = value.trim().toLowerCase();

  return normalized === 'replace-me'
    || normalized === 'replace_me'
    || normalized === 'placeholder'
    || normalized === 'changeme'
    || normalized.includes('replace-me')
    || normalized.includes('replace_me')
    || normalized.includes('replace-with')
    || normalized.includes('placeholder')
    || normalized.includes('changeme');
}

function buildKeyMaterial(): Buffer {
  const rawKey = (
    process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY ||
    process.env.TOKEN_ENCRYPTION_KEY ||
    ''
  ).trim();

  if (!rawKey) {
    throw new Error(TOKEN_ENCRYPTION_KEY_REQUIRED_ERROR);
  }

  if (process.env.NODE_ENV === 'production') {
    if (rawKey.length < MIN_PRODUCTION_TOKEN_ENCRYPTION_KEY_LENGTH) {
      throw new Error(tokenEncryptionKeyLengthError());
    }

    if (isPlaceholderKey(rawKey)) {
      throw new Error(TOKEN_ENCRYPTION_PLACEHOLDER_ERROR);
    }
  }

  return createHash('sha256').update(rawKey).digest();
}

export function isTokenEncryptionConfigurationError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message === TOKEN_ENCRYPTION_KEY_REQUIRED_ERROR
    || message === tokenEncryptionKeyLengthError()
    || message === TOKEN_ENCRYPTION_PLACEHOLDER_ERROR;
}

export class TokenEncryptionService {
  private readonly algorithm = 'aes-256-gcm';

  private getKey() {
    return buildKeyMaterial();
  }

  encrypt(value: string | null | undefined): string | null {
    if (!value) {
      return null;
    }

    const iv = randomBytes(16);
    const cipher = createCipheriv(this.algorithm, this.getKey(), iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(value: string | null | undefined): string | null {
    if (!value) {
      return null;
    }

    const [ivHex, tagHex, payloadHex] = value.split(':');
    if (!ivHex || !tagHex || !payloadHex) {
      throw new Error('Invalid encrypted token format');
    }

    const decipher = createDecipheriv(this.algorithm, this.getKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payloadHex, 'hex')),
      decipher.final(),
    ]);

    return decrypted.toString('utf8');
  }
}

export const tokenEncryptionService = new TokenEncryptionService();
