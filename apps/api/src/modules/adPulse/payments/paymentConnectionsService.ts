import prisma from '../../../lib/database';
import {
  ADPULSE_WEBHOOK_TOKEN_HEADER,
  buildPaymentWebhookUrl,
  storeMobileWebhookEndpoint,
  readMetadataText,
  resolvePaymentWebhookBaseUrl,
} from './paymentUtils';
import {
  getPaymentProviderLabel,
  paymentProviderSlugToDb,
  paymentProviderSlugs,
  paymentProviderDbToSlug,
  type PaymentConnectionsOverviewResponse,
  type PaymentIntegrationStatusResponse,
  type PaymentProviderSlug,
} from './paymentTypes';
import type { PaymentTenantScope } from './paymentWorkspaceScope';
import { paymentTenantWhere } from './paymentWorkspaceScope';

const mobilePaymentProviders = new Set(['APPLE_IAP', 'GOOGLE_PLAY']);

const paymentIntegrationOverviewSelect = {
  id: true,
  provider: true,
  status: true,
  accountName: true,
  externalAccountId: true,
  lastSyncedAt: true,
  connectedAt: true,
  encryptedWebhookSecret: true,
  webhookEndpointId: true,
  metadata: true,
} as const;

function mapPaymentStatus(input: {
  provider: PaymentProviderSlug;
  integration: {
    id: string;
    status: 'CONNECTED' | 'RECONNECT_REQUIRED' | 'DISCONNECTED';
    accountName: string | null;
    externalAccountId: string | null;
    lastSyncedAt: Date | null;
    connectedAt: Date | null;
    encryptedWebhookSecret: string | null;
    webhookEndpointId: string | null;
    metadata: unknown;
  } | null;
}): PaymentIntegrationStatusResponse {
  const { integration, provider } = input;
  const hasWebhookBaseUrl = resolvePaymentWebhookBaseUrl() !== null;
  const metadata = integration?.metadata;
  const appName = readMetadataText(metadata, 'appName') || integration?.accountName || null;
  const environment = readMetadataText(metadata, 'environment');

  let appIdentifier = integration?.externalAccountId || null;
  let appIdentifierLabel: string | null = null;
  let webhookUrl: string | null = null;
  let webhookHeaderName: string | null = null;
  const hasWebhookSecret = Boolean(integration?.encryptedWebhookSecret);
  const webhookToken = integration?.webhookEndpointId || null;
  let supportsSync = provider === 'stripe' || provider === 'wayforpay' || provider === 'shopify' || provider === 'paddle';
  let isConfigured = provider === 'wayforpay' ? true : hasWebhookBaseUrl;

  if (provider === 'apple_iap') {
    appIdentifier = readMetadataText(metadata, 'bundleId') || integration?.externalAccountId || null;
    appIdentifierLabel = 'Bundle ID';
    webhookUrl = integration && integration.status !== 'DISCONNECTED' && hasWebhookBaseUrl && hasWebhookSecret && webhookToken
      ? buildPaymentWebhookUrl(`/api/ad-pulse/payments/apple-iap/webhook/${integration.id}`)
      : null;
    webhookHeaderName = webhookUrl ? ADPULSE_WEBHOOK_TOKEN_HEADER : null;
    supportsSync = false;
  }

  if (provider === 'google_play') {
    appIdentifier = readMetadataText(metadata, 'packageName') || integration?.externalAccountId || null;
    appIdentifierLabel = 'Package name';
    webhookUrl = integration && integration.status !== 'DISCONNECTED' && hasWebhookBaseUrl && hasWebhookSecret && webhookToken
      ? buildPaymentWebhookUrl(`/api/ad-pulse/payments/google-play/webhook/${integration.id}`)
      : null;
    webhookHeaderName = webhookUrl ? ADPULSE_WEBHOOK_TOKEN_HEADER : null;
    supportsSync = false;
  }

  if (provider === 'wayforpay') {
    appIdentifier = integration?.externalAccountId || null;
    appIdentifierLabel = 'Merchant account';
    webhookUrl = null;
  }

  if (provider === 'shopify') {
    appIdentifier = readMetadataText(metadata, 'shopDomain') || integration?.externalAccountId || null;
    appIdentifierLabel = 'Store domain';
    webhookUrl = integration && integration.status !== 'DISCONNECTED' && hasWebhookBaseUrl && hasWebhookSecret
      ? buildPaymentWebhookUrl(`/api/ad-pulse/payments/shopify/webhook/${integration.id}`, { generation: readMetadataText(metadata, 'webhookGeneration') })
      : null;
    webhookHeaderName = 'X-Shopify-Hmac-Sha256';
    isConfigured = hasWebhookBaseUrl && Boolean(process.env.SHOPIFY_CLIENT_ID || process.env.SHOPIFY_API_KEY) && Boolean(process.env.SHOPIFY_CLIENT_SECRET || process.env.SHOPIFY_API_SECRET);
  }

  if (provider === 'paddle') {
    appIdentifier = integration?.externalAccountId || null;
    appIdentifierLabel = 'Environment';
    webhookUrl = integration && integration.status !== 'DISCONNECTED' && hasWebhookBaseUrl && hasWebhookSecret
      ? buildPaymentWebhookUrl(`/api/ad-pulse/payments/paddle/webhook/${integration.id}`, { generation: readMetadataText(metadata, 'webhookGeneration') })
      : null;
    webhookHeaderName = 'Paddle-Signature';
    isConfigured = hasWebhookBaseUrl;
  }

  return {
    provider,
    label: getPaymentProviderLabel(provider),
    status: integration?.status || 'DISCONNECTED',
    isConfigured,
    accountName: integration?.accountName || null,
    lastSyncedAt: integration?.lastSyncedAt?.toISOString() || null,
    connectedAt: integration?.connectedAt?.toISOString() || null,
    appName,
    appIdentifier,
    appIdentifierLabel,
    environment,
    webhookUrl,
    webhookHeaderName,
    hasWebhookSecret,
    supportsSync,
  };
}

export class PaymentConnectionsService {
  async getOverview(scope: PaymentTenantScope, options: { allowReadMaintenance?: boolean } = {}): Promise<PaymentConnectionsOverviewResponse> {
    const integrations = await prisma.paymentIntegration.findMany({
      where: {
        ...paymentTenantWhere(scope),
        provider: {
          in: paymentProviderSlugs.map((provider) => paymentProviderSlugToDb[provider]),
        },
      },
      select: paymentIntegrationOverviewSelect,
    });
    const integrationsWithEndpointTokens = await Promise.all(integrations.map(async (integration) => {
      if (
        options.allowReadMaintenance === false
        || !mobilePaymentProviders.has(String(integration.provider))
        || integration.status === 'DISCONNECTED'
        || !integration.encryptedWebhookSecret
        || integration.webhookEndpointId
      ) {
        return integration;
      }

      await prisma.paymentIntegration.updateMany({
        where: {
          id: integration.id,
          workspaceId: scope.workspaceId,
          webhookEndpointId: null,
        },
        data: {
          webhookEndpointId: storeMobileWebhookEndpoint(),
        },
      });

      const refreshedIntegration = await prisma.paymentIntegration.findUnique({
        where: { id: integration.id },
        select: paymentIntegrationOverviewSelect,
      });

      return refreshedIntegration || integration;
    }));

    const integrationByProvider = new Map<PaymentProviderSlug, typeof integrationsWithEndpointTokens[number]>(
      integrationsWithEndpointTokens.map((integration) => [
        paymentProviderDbToSlug[integration.provider as keyof typeof paymentProviderDbToSlug] as PaymentProviderSlug,
        integration,
      ]),
    );

    return {
      statuses: paymentProviderSlugs.map((provider) => mapPaymentStatus({
        provider,
        integration: integrationByProvider.get(provider) || null,
      })),
    };
  }
}

export const paymentConnectionsService = new PaymentConnectionsService();
