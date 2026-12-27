import { X509Certificate } from 'crypto';
import jwt from 'jsonwebtoken';
import { normalizeOptionalText } from './paymentUtils';
import { decodePaymentUnits } from '../money/paymentMoney';

export type AppleNotificationEnvelope = {
  notificationUUID?: string;
  notificationType?: string;
  signedDate?: number;
  subtype?: string;
  data?: {
    bundleId?: string;
    environment?: string;
    signedTransactionInfo?: string;
  };
};

export type AppleSignedTransactionInfo = {
  transactionId?: string;
  originalTransactionId?: string;
  appAccountToken?: string;
  productId?: string;
  bundleId?: string;
  currency?: string;
  storefront?: string;
  environment?: string;
  type?: string;
  transactionReason?: string;
  price?: number;
  purchaseDate?: number | string;
  originalPurchaseDate?: number | string;
  revocationDate?: number | string;
  revocationType?: string;
  revocationPercentage?: number;
  inAppOwnershipType?: string;
  signedDate?: number;
};

function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

type AppleJwsHeader = {
  alg?: string;
  x5c?: string[];
};

function toPemCertificate(base64DerCertificate: string) {
  const wrapped = base64DerCertificate.match(/.{1,64}/g)?.join('\n') || base64DerCertificate;
  return `-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----`;
}

function assertCertificateIsCurrent(certificate: X509Certificate) {
  const now = Date.now();
  if (Date.parse(certificate.validFrom) > now || Date.parse(certificate.validTo) < now) {
    throw new Error('Apple JWS certificate is not currently valid');
  }
}

function verifyCertificateChain(x5c: string[]) {
  const certificates = x5c.map((certificate) => new X509Certificate(Buffer.from(certificate, 'base64')));
  certificates.forEach(assertCertificateIsCurrent);

  for (let index = 0; index < certificates.length - 1; index += 1) {
    if (!certificates[index].verify(certificates[index + 1].publicKey)) {
      throw new Error('Apple JWS certificate chain is invalid');
    }
  }

  const configuredRootCertificate = normalizeOptionalText(process.env.APPLE_IAP_ROOT_CERT_PEM, 10_000)?.replace(/\\n/g, '\n');
  if (!configuredRootCertificate && process.env.NODE_ENV === 'production') {
    throw new Error('APPLE_IAP_ROOT_CERT_PEM is required to verify Apple JWS certificate chains in production');
  }

  if (configuredRootCertificate) {
    const configuredRoot = new X509Certificate(configuredRootCertificate);
    const presentedRoot = certificates[certificates.length - 1];
    if (presentedRoot.fingerprint256 !== configuredRoot.fingerprint256) {
      throw new Error('Apple JWS certificate root does not match the configured Apple root certificate');
    }
  }

  return certificates[0];
}

function readConfiguredVerificationKey() {
  if (process.env.NODE_ENV === 'production') {
    return null;
  }

  return normalizeOptionalText(process.env.APPLE_IAP_JWS_PUBLIC_KEY_PEM, 10_000);
}

function readJwsHeader(signedPayload: string): AppleJwsHeader | null {
  const [header] = signedPayload.split('.');
  if (!header) {
    return null;
  }

  try {
    return JSON.parse(decodeBase64Url(header)) as AppleJwsHeader;
  } catch (_error) {
    return null;
  }
}

function resolveAppleJwsVerificationKey(signedPayload: string) {
  const header = readJwsHeader(signedPayload);
  if (!header || header.alg !== 'ES256') {
    return null;
  }

  const certificateChain = Array.isArray(header.x5c)
    ? header.x5c.filter((certificate): certificate is string => typeof certificate === 'string' && certificate.trim().length > 0)
    : [];
  if (certificateChain.length > 0) {
    return toPemCertificate(certificateChain[0]);
  }

  return readConfiguredVerificationKey();
}

export function verifyAndDecodeSignedPayload<T>(signedPayload: string | null | undefined): T | null {
  const normalized = normalizeOptionalText(signedPayload, 20_000);
  if (!normalized) {
    return null;
  }

  const header = readJwsHeader(normalized);
  const certificateChain = Array.isArray(header?.x5c)
    ? header.x5c.filter((certificate): certificate is string => typeof certificate === 'string' && certificate.trim().length > 0)
    : [];

  try {
    if (certificateChain.length > 0) {
      verifyCertificateChain(certificateChain);
    }

    const verificationKey = resolveAppleJwsVerificationKey(normalized);
    if (!verificationKey) {
      return null;
    }

    const payload = jwt.verify(normalized, verificationKey, { algorithms: ['ES256'] });
    return typeof payload === 'object' && payload !== null ? payload as T : null;
  } catch (_error) {
    return null;
  }
}

export function mapAppleNotificationEventType(
  notification: AppleNotificationEnvelope,
  transaction: AppleSignedTransactionInfo | null,
) {
  const notificationType = normalizeOptionalText(notification.notificationType)?.toUpperCase();
  const subtype = normalizeOptionalText(notification.subtype)?.toUpperCase();

  if (notificationType === 'REFUND_REVERSED') return 'refund_reversed';
  if (notificationType === 'REVOKE' || notificationType === 'REFUND_DECLINED' || notificationType === 'CONSUMPTION_REQUEST') return null;
  if (transaction?.revocationDate || notificationType === 'REFUND') {
    return 'refund';
  }

  if (notificationType === 'DID_RENEW') {
    return 'renewal';
  }

  if (notificationType === 'SUBSCRIBED') {
    if (subtype === 'FREE_TRIAL') {
      return 'trial_started';
    }

    return 'purchase';
  }

  if (notificationType === 'DID_CHANGE_RENEWAL_STATUS' || notificationType === 'DID_FAIL_TO_RENEW') {
    return 'cancel';
  }

  if (notificationType === 'EXPIRED') {
    return 'expire';
  }

  if (transaction?.transactionReason?.toUpperCase() === 'RENEWAL') {
    return 'renewal';
  }

  return transaction ? 'purchase' : null;
}

export function mapAppleProductType(value: string | null | undefined) {
  const normalized = normalizeOptionalText(value)?.toUpperCase();
  if (!normalized) {
    return 'one_time' as const;
  }

  return normalized.includes('SUBSCRIPTION') ? 'subscription' : 'one_time';
}

export function normalizeAppleAmount(price: number | null | undefined) {
  return decodePaymentUnits(price, 3);
}

function readAppleTimestamp(value: number | string | null | undefined) {
  const timestamp = typeof value === 'string' ? Number(value) : value;
  return timestamp && Number.isFinite(timestamp) ? new Date(Number(timestamp)) : null;
}

export function resolveAppleOccurredAt(transaction: AppleSignedTransactionInfo, fallback = new Date()) {
  const resolvedDate = readAppleTimestamp(transaction.purchaseDate) || readAppleTimestamp(transaction.originalPurchaseDate);
  if (!resolvedDate) {
    return fallback;
  }

  return resolvedDate;
}

export function resolveAppleRevocationOccurredAt(transaction: AppleSignedTransactionInfo, fallback = new Date()) {
  const resolvedDate = readAppleTimestamp(transaction.revocationDate);
  if (!resolvedDate) {
    return fallback;
  }

  return resolvedDate;
}

export function buildAppleRefundId(transaction: AppleSignedTransactionInfo) {
  const transactionId = normalizeOptionalText(transaction.transactionId, 191);
  return transactionId ? `apple-refund:${transactionId}` : null;
}
