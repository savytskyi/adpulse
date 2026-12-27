import { normalizeOptionalText } from './paymentUtils';

export type GoogleDeveloperNotification = {
  packageName?: string;
  eventTimeMillis?: string;
  subscriptionNotification?: {
    notificationType?: number;
    purchaseToken?: string;
    subscriptionId?: string;
  };
  oneTimeProductNotification?: {
    notificationType?: number;
    purchaseToken?: string;
    sku?: string;
  };
  voidedPurchaseNotification?: {
    orderId?: string;
    productType?: number;
    purchaseToken?: string;
  };
};

export type GooglePlayProductCatalogEntry = {
  amount: number;
  currency: string;
  label?: string | null;
};

function decodeBase64(value: string) {
  return Buffer.from(value, 'base64').toString('utf8');
}

export function parseGoogleDeveloperNotification(body: {
  message?: {
    data?: string;
    messageId?: string;
  };
}) {
  const encodedPayload = normalizeOptionalText(body.message?.data, 20_000);
  if (!encodedPayload) {
    return {
      messageId: normalizeOptionalText(body.message?.messageId, 191),
      notification: null,
    };
  }

  try {
    return {
      messageId: normalizeOptionalText(body.message?.messageId, 191),
      notification: JSON.parse(decodeBase64(encodedPayload)) as GoogleDeveloperNotification,
    };
  } catch (_error) {
    return {
      messageId: normalizeOptionalText(body.message?.messageId, 191),
      notification: null,
    };
  }
}

export function mapGooglePlayEventType(notification: GoogleDeveloperNotification) {
  if (notification.voidedPurchaseNotification) {
    return 'refund';
  }

  const subscriptionType = notification.subscriptionNotification?.notificationType;
  if (subscriptionType === 2 || subscriptionType === 1 || subscriptionType === 7) {
    return 'renewal';
  }

  if (subscriptionType === 4) {
    return 'purchase';
  }

  if (subscriptionType === 12) {
    return 'refund';
  }

  if (subscriptionType === 3 || subscriptionType === 10) {
    return 'cancel';
  }

  if (subscriptionType === 13) {
    return 'expire';
  }

  const oneTimeType = notification.oneTimeProductNotification?.notificationType;
  if (oneTimeType === 1) {
    return 'purchase';
  }

  return null;
}

export function mapGooglePlayProductType(notification: GoogleDeveloperNotification) {
  return notification.subscriptionNotification ? 'subscription' : 'one_time';
}

export function microsToAmount(value: string | number | null | undefined) {
  if (value === null || value === undefined) {
    return null;
  }

  const numericValue = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numericValue)) {
    return null;
  }

  return numericValue / 1_000_000;
}

export function parseGooglePlayProductCatalog(input: string | null | undefined) {
  const normalized = normalizeOptionalText(input, 20_000);
  if (!normalized) {
    return {} as Record<string, GooglePlayProductCatalogEntry>;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(normalized);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'invalid JSON');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('must be a JSON object keyed by product id');
  }

  return Object.fromEntries(
    Object.entries(parsed)
      .map(([productId, value]) => {
        const normalizedProductId = normalizeOptionalText(productId);
        const record = value && typeof value === 'object' && !Array.isArray(value)
          ? value as Record<string, unknown>
          : null;
        const amount = typeof record?.amount === 'number' ? record.amount : NaN;
        const currency = normalizeOptionalText(typeof record?.currency === 'string' ? record.currency : null);
        const label = normalizeOptionalText(typeof record?.label === 'string' ? record.label : null);

        if (!normalizedProductId || !Number.isFinite(amount) || amount <= 0 || !currency) {
          throw new Error(`invalid catalog entry for ${productId}`);
        }

        return [normalizedProductId, {
          amount,
          currency,
          ...(label ? { label } : {}),
        }] as const;
      }),
  ) as Record<string, GooglePlayProductCatalogEntry>;
}

export function readGooglePlayCatalogEntry(
  catalog: Record<string, GooglePlayProductCatalogEntry> | null | undefined,
  productId: string | null | undefined,
) {
  const normalizedProductId = normalizeOptionalText(productId);
  if (!normalizedProductId || !catalog) {
    return null;
  }

  return catalog[normalizedProductId] || null;
}
