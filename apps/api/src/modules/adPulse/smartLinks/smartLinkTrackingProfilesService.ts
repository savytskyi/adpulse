import { Prisma, TrackingProvider } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { BadRequestError, NotFoundError } from '../../../middleware/errorHandler';
import { assertActiveWorkspaceSubscription } from '../workspace/subscriptionAccess';
import type { AdPulseTenantScope } from '../workspace/workspaceTenant';
import { sanitizeOptionalText } from './smartLinkPagesUtils';
import type {
  SmartLinkEventName,
  SmartLinkPublicTrackingProvider,
  SmartLinkPublicTrackingResponse,
  TrackingProfileResponse,
  TrackingProviderConfigResponse,
  TrackingProviderSlug,
} from './smartLinkPagesTypes';

type ProviderConfigInput = {
  provider?: TrackingProviderSlug;
  name?: string | null;
  enabled?: boolean;
  config?: Record<string, unknown> | null;
};

type TrackingProfileInput = {
  name?: string | null;
  description?: string | null;
  isDefault?: boolean;
};

type LoadedTrackingProfile = Prisma.TrackingProfileGetPayload<{
  include: { providers: true };
}>;

const serverOnlyConfigKeys = new Set([
  'accessToken',
  'apiSecret',
  'clientSecret',
  'privateKey',
]);

const providerLabels: Record<TrackingProvider, string> = {
  META_PIXEL: 'Meta Pixel',
  GOOGLE_GTAG: 'Google tag',
  GOOGLE_ANALYTICS_4: 'Google Analytics 4',
  GOOGLE_ADS: 'Google Ads',
  TIKTOK_PIXEL: 'TikTok Pixel',
  LINKEDIN_INSIGHT: 'LinkedIn Insight Tag',
  POSTHOG: 'PostHog',
  MIXPANEL: 'Mixpanel',
  CUSTOM_SCRIPT: 'Custom script',
};

export const smartLinkProviderEventMappings: Record<SmartLinkEventName, Partial<Record<TrackingProviderSlug, string>>> = {
  ADPULSE_PAGE_VIEW: {
    META_PIXEL: 'PageView',
    GOOGLE_GTAG: 'page_view',
    GOOGLE_ANALYTICS_4: 'page_view',
    GOOGLE_ADS: 'smart_page_view',
    TIKTOK_PIXEL: 'PageView',
    LINKEDIN_INSIGHT: 'page_view',
    POSTHOG: 'smart_page_view',
    MIXPANEL: 'smart_page_view',
  },
  ADPULSE_CTA_CLICK: {
    META_PIXEL: 'CTAClick',
    GOOGLE_GTAG: 'smart_page_cta_click',
    GOOGLE_ANALYTICS_4: 'smart_page_cta_click',
    GOOGLE_ADS: 'conversion',
    TIKTOK_PIXEL: 'ClickButton',
    LINKEDIN_INSIGHT: 'conversion',
    POSTHOG: 'smart_page_cta_click',
    MIXPANEL: 'smart_page_cta_click',
  },
  ADPULSE_REDIRECT: {
    META_PIXEL: 'Redirect',
    GOOGLE_GTAG: 'smart_page_redirect',
    GOOGLE_ANALYTICS_4: 'smart_page_redirect',
    TIKTOK_PIXEL: 'Redirect',
    POSTHOG: 'smart_page_redirect',
    MIXPANEL: 'smart_page_redirect',
  },
  ADPULSE_FORM_SUBMIT: {
    META_PIXEL: 'Lead',
    GOOGLE_GTAG: 'generate_lead',
    GOOGLE_ANALYTICS_4: 'generate_lead',
    TIKTOK_PIXEL: 'SubmitForm',
    LINKEDIN_INSIGHT: 'conversion',
    POSTHOG: 'form_submit',
    MIXPANEL: 'form_submit',
  },
  ADPULSE_TELEGRAM_OPEN: {
    META_PIXEL: 'Lead',
    GOOGLE_GTAG: 'telegram_open',
    GOOGLE_ANALYTICS_4: 'telegram_open',
    TIKTOK_PIXEL: 'ClickButton',
    POSTHOG: 'telegram_open',
    MIXPANEL: 'telegram_open',
  },
  ADPULSE_SLACK_OPEN: {
    META_PIXEL: 'Lead',
    GOOGLE_GTAG: 'slack_open',
    GOOGLE_ANALYTICS_4: 'slack_open',
    TIKTOK_PIXEL: 'ClickButton',
    POSTHOG: 'slack_open',
    MIXPANEL: 'slack_open',
  },
  ADPULSE_DISCORD_OPEN: {
    META_PIXEL: 'Lead',
    GOOGLE_GTAG: 'discord_open',
    GOOGLE_ANALYTICS_4: 'discord_open',
    TIKTOK_PIXEL: 'ClickButton',
    POSTHOG: 'discord_open',
    MIXPANEL: 'discord_open',
  },
  ADPULSE_WHATSAPP_OPEN: {
    META_PIXEL: 'Lead',
    GOOGLE_GTAG: 'whatsapp_open',
    GOOGLE_ANALYTICS_4: 'whatsapp_open',
    TIKTOK_PIXEL: 'Contact',
    POSTHOG: 'whatsapp_open',
    MIXPANEL: 'whatsapp_open',
  },
  ADPULSE_APP_STORE_OPEN: {
    META_PIXEL: 'ViewContent',
    GOOGLE_GTAG: 'app_store_open',
    GOOGLE_ANALYTICS_4: 'app_store_open',
    TIKTOK_PIXEL: 'Download',
    POSTHOG: 'app_store_open',
    MIXPANEL: 'app_store_open',
  },
  ADPULSE_PURCHASE: {
    META_PIXEL: 'Purchase',
    GOOGLE_GTAG: 'purchase',
    GOOGLE_ANALYTICS_4: 'purchase',
    GOOGLE_ADS: 'conversion',
    TIKTOK_PIXEL: 'CompletePayment',
    LINKEDIN_INSIGHT: 'conversion',
    POSTHOG: 'purchase',
    MIXPANEL: 'purchase',
  },
  ADPULSE_LEAD: {
    META_PIXEL: 'Lead',
    GOOGLE_GTAG: 'generate_lead',
    GOOGLE_ANALYTICS_4: 'generate_lead',
    GOOGLE_ADS: 'conversion',
    TIKTOK_PIXEL: 'SubmitForm',
    LINKEDIN_INSIGHT: 'conversion',
    POSTHOG: 'lead',
    MIXPANEL: 'lead',
  },
  ADPULSE_SIGNUP: {
    META_PIXEL: 'CompleteRegistration',
    GOOGLE_GTAG: 'sign_up',
    GOOGLE_ANALYTICS_4: 'sign_up',
    TIKTOK_PIXEL: 'CompleteRegistration',
    POSTHOG: 'sign_up',
    MIXPANEL: 'sign_up',
  },
  ADPULSE_CUSTOM: {
    META_PIXEL: 'CustomEvent',
    GOOGLE_GTAG: 'smart_page_custom',
    GOOGLE_ANALYTICS_4: 'smart_page_custom',
    TIKTOK_PIXEL: 'CustomEvent',
    POSTHOG: 'smart_page_custom',
    MIXPANEL: 'smart_page_custom',
  },
};

function toConfigObject(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {} as Record<string, unknown>;
  }

  return value as Record<string, unknown>;
}

function cleanString(value: unknown, maxLength = 500) {
  return sanitizeOptionalText(value, maxLength) || undefined;
}

function requireConfigString(config: Record<string, unknown>, key: string, label: string) {
  const value = cleanString(config[key], 500);
  if (!value) {
    throw new BadRequestError(`${label} is required`);
  }
  return value;
}

function optionalConfigString(config: Record<string, unknown>, key: string, maxLength = 1000) {
  return cleanString(config[key], maxLength);
}

function sanitizeConversionIds(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const conversionIds = Object.entries(value as Record<string, unknown>).reduce<Record<string, string>>((result, [key, entry]) => {
    const normalizedKey = sanitizeOptionalText(key, 80);
    const normalizedValue = sanitizeOptionalText(entry, 180);
    if (normalizedKey && normalizedValue) {
      result[normalizedKey] = normalizedValue;
    }
    return result;
  }, {});

  return Object.keys(conversionIds).length > 0 ? conversionIds : undefined;
}

function compactConfig(config: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  );
}

function sanitizeCustomHtml(value: unknown) {
  const html = sanitizeOptionalText(value, 10000);
  if (!html) {
    return undefined;
  }

  if (/(javascript:|<iframe|<object|<embed|onerror\s*=|onload\s*=)/i.test(html)) {
    throw new BadRequestError('Custom script HTML contains unsafe markup');
  }

  return html;
}

function customScriptsAreAllowed() {
  return ['1', 'true', 'yes'].includes(String(process.env.ADPULSE_ALLOW_CUSTOM_TRACKING_SCRIPTS || '').trim().toLowerCase());
}

export function validateTrackingProviderConfig(provider: TrackingProviderSlug, inputConfig: Record<string, unknown>, existingConfig?: Record<string, unknown>) {
  const config = {
    ...(existingConfig || {}),
    ...inputConfig,
  };

  if (provider === 'META_PIXEL') {
    return compactConfig({
      pixelId: requireConfigString(config, 'pixelId', 'Meta pixel ID'),
      accessToken: optionalConfigString(config, 'accessToken', 2000),
      testEventCode: optionalConfigString(config, 'testEventCode', 200),
    });
  }

  if (provider === 'GOOGLE_GTAG') {
    const measurementId = optionalConfigString(config, 'measurementId', 200);
    const adsConversionId = optionalConfigString(config, 'adsConversionId', 200);
    if (!measurementId && !adsConversionId) {
      throw new BadRequestError('Google tag measurement ID or Ads conversion ID is required');
    }

    return compactConfig({
      measurementId,
      adsConversionId,
      defaultConversionLabel: optionalConfigString(config, 'defaultConversionLabel', 300),
    });
  }

  if (provider === 'GOOGLE_ANALYTICS_4') {
    return compactConfig({
      measurementId: requireConfigString(config, 'measurementId', 'GA4 measurement ID'),
    });
  }

  if (provider === 'GOOGLE_ADS') {
    return compactConfig({
      adsConversionId: requireConfigString(config, 'adsConversionId', 'Google Ads conversion ID'),
      defaultConversionLabel: optionalConfigString(config, 'defaultConversionLabel', 300),
    });
  }

  if (provider === 'TIKTOK_PIXEL') {
    return compactConfig({
      pixelId: requireConfigString(config, 'pixelId', 'TikTok pixel ID'),
      accessToken: optionalConfigString(config, 'accessToken', 2000),
    });
  }

  if (provider === 'LINKEDIN_INSIGHT') {
    return compactConfig({
      partnerId: requireConfigString(config, 'partnerId', 'LinkedIn partner ID'),
      conversionIds: sanitizeConversionIds(config.conversionIds),
    });
  }

  if (provider === 'POSTHOG') {
    return compactConfig({
      apiKey: requireConfigString(config, 'apiKey', 'PostHog API key'),
      host: optionalConfigString(config, 'host', 500) || 'https://app.posthog.com',
    });
  }

  if (provider === 'MIXPANEL') {
    return compactConfig({
      token: requireConfigString(config, 'token', 'Mixpanel token'),
    });
  }

  if (!customScriptsAreAllowed()) {
    throw new BadRequestError('Custom scripts are disabled for this workspace');
  }

  return compactConfig({
    headHtml: sanitizeCustomHtml(config.headHtml),
    bodyHtml: sanitizeCustomHtml(config.bodyHtml),
  });
}

function redactProviderConfig(config: unknown) {
  const rawConfig = toConfigObject(config);
  return Object.fromEntries(
    Object.entries(rawConfig)
      .filter(([key]) => !serverOnlyConfigKeys.has(key))
      .map(([key, value]) => [key, value]),
  );
}

function toPublicProviderConfig(provider: TrackingProvider, config: unknown) {
  const publicConfig = redactProviderConfig(config);

  if (provider === 'CUSTOM_SCRIPT') {
    return null;
  }

  return publicConfig;
}

function mapProvider(row: Prisma.TrackingProviderConfigGetPayload<{}>): TrackingProviderConfigResponse {
  return {
    id: row.id,
    trackingProfileId: row.trackingProfileId,
    provider: row.provider as TrackingProviderSlug,
    name: row.name,
    enabled: row.enabled,
    config: redactProviderConfig(row.config),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapProfile(row: LoadedTrackingProfile): TrackingProfileResponse {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    description: row.description,
    isDefault: row.isDefault,
    providers: row.providers
      .slice()
      .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
      .map(mapProvider),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function buildPublicTrackingProfile(profile: LoadedTrackingProfile | null | undefined): SmartLinkPublicTrackingResponse {
  if (!profile) {
    return null;
  }

  const providers: SmartLinkPublicTrackingProvider[] = profile.providers
    .filter((provider) => provider.enabled)
    .flatMap((provider) => {
      const config = toPublicProviderConfig(provider.provider, provider.config);
      if (!config) {
        return [] as SmartLinkPublicTrackingProvider[];
      }

      return [{
        id: provider.id,
        provider: provider.provider as TrackingProviderSlug,
        name: provider.name,
        config,
      }];
    });

  if (providers.length === 0) {
    return null;
  }

  return {
    profileId: profile.id,
    profileName: profile.name,
    providers,
    eventMappings: smartLinkProviderEventMappings,
  };
}

export class SmartLinkTrackingProfilesService {
  private async assertWorkspaceAccess(scope: AdPulseTenantScope) {
    await assertActiveWorkspaceSubscription({ id: scope.workspaceId, ownerUserId: scope.userId });
  }

  async listProfiles(scope: AdPulseTenantScope): Promise<TrackingProfileResponse[]> {
    await this.assertWorkspaceAccess(scope);
    const profiles = await prisma.trackingProfile.findMany({
      where: { projectId: scope.userId, workspaceId: scope.workspaceId },
      include: { providers: true },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });

    return profiles.map(mapProfile);
  }

  async getProfile(scope: AdPulseTenantScope, profileId: string): Promise<TrackingProfileResponse> {
    await this.assertWorkspaceAccess(scope);
    const profile = await this.getOwnedProfile(scope, profileId);
    return mapProfile(profile);
  }

  async createProfile(scope: AdPulseTenantScope, input: TrackingProfileInput): Promise<TrackingProfileResponse> {
    await this.assertWorkspaceAccess(scope);
    const name = sanitizeOptionalText(input.name, 140);
    if (!name) {
      throw new BadRequestError('Tracking profile name is required');
    }

    const existingCount = await prisma.trackingProfile.count({ where: { projectId: scope.userId, workspaceId: scope.workspaceId } });
    const isDefault = typeof input.isDefault === 'boolean' ? input.isDefault : existingCount === 0;

    const created = await prisma.$transaction(async (tx) => {
      if (isDefault) {
        await tx.trackingProfile.updateMany({
          where: { projectId: scope.userId, workspaceId: scope.workspaceId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.trackingProfile.create({
        data: {
          projectId: scope.userId,
          workspaceId: scope.workspaceId,
          name,
          description: sanitizeOptionalText(input.description, 500),
          isDefault,
        },
        include: { providers: true },
      });
    });

    return mapProfile(created);
  }

  async updateProfile(scope: AdPulseTenantScope, profileId: string, input: TrackingProfileInput): Promise<TrackingProfileResponse> {
    await this.assertWorkspaceAccess(scope);
    const profile = await this.getOwnedProfile(scope, profileId);
    const nextName = input.name === undefined ? profile.name : sanitizeOptionalText(input.name, 140);
    if (!nextName) {
      throw new BadRequestError('Tracking profile name is required');
    }

    const nextIsDefault = typeof input.isDefault === 'boolean' ? input.isDefault : profile.isDefault;
    const updated = await prisma.$transaction(async (tx) => {
      if (nextIsDefault) {
        await tx.trackingProfile.updateMany({
          where: { projectId: scope.userId, workspaceId: scope.workspaceId, isDefault: true, id: { not: profile.id } },
          data: { isDefault: false },
        });
      }

      return tx.trackingProfile.update({
        where: { id: profile.id },
        data: {
          name: nextName,
          description: input.description === undefined ? profile.description : sanitizeOptionalText(input.description, 500),
          isDefault: nextIsDefault,
        },
        include: { providers: true },
      });
    });

    return mapProfile(updated);
  }

  async deleteProfile(scope: AdPulseTenantScope, profileId: string) {
    await this.assertWorkspaceAccess(scope);
    await this.getOwnedProfile(scope, profileId);
    await prisma.trackingProfile.delete({ where: { id: profileId } });
    return { success: true };
  }

  async createProvider(scope: AdPulseTenantScope, trackingProfileId: string, input: ProviderConfigInput): Promise<TrackingProfileResponse> {
    await this.assertWorkspaceAccess(scope);
    const profile = await this.getOwnedProfile(scope, trackingProfileId);
    const provider = this.normalizeProvider(input.provider);
    const config = validateTrackingProviderConfig(provider, toConfigObject(input.config));

    await prisma.trackingProviderConfig.create({
        data: {
          projectId: scope.userId,
          workspaceId: scope.workspaceId,
          trackingProfileId: profile.id,
        provider,
        name: sanitizeOptionalText(input.name, 140) || providerLabels[provider],
        enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
        config: config as Prisma.InputJsonValue,
      },
    });

    return this.getProfile(scope, profile.id);
  }

  async updateProvider(scope: AdPulseTenantScope, providerConfigId: string, input: ProviderConfigInput): Promise<TrackingProfileResponse> {
    await this.assertWorkspaceAccess(scope);
    const providerConfig = await prisma.trackingProviderConfig.findFirst({
      where: { id: providerConfigId, projectId: scope.userId, workspaceId: scope.workspaceId },
    });
    if (!providerConfig) {
      throw new NotFoundError('Tracking provider config not found');
    }

    const nextProvider = input.provider ? this.normalizeProvider(input.provider) : providerConfig.provider;
    const nextConfig = input.config === undefined && nextProvider === providerConfig.provider
      ? toConfigObject(providerConfig.config)
      : validateTrackingProviderConfig(nextProvider, toConfigObject(input.config), toConfigObject(providerConfig.config));

    await prisma.trackingProviderConfig.update({
      where: { id: providerConfig.id },
      data: {
        provider: nextProvider,
        name: input.name === undefined ? undefined : sanitizeOptionalText(input.name, 140) || providerLabels[nextProvider],
        enabled: typeof input.enabled === 'boolean' ? input.enabled : undefined,
        config: nextConfig as Prisma.InputJsonValue,
      },
    });

    return this.getProfile(scope, providerConfig.trackingProfileId);
  }

  async deleteProvider(scope: AdPulseTenantScope, providerConfigId: string): Promise<TrackingProfileResponse> {
    await this.assertWorkspaceAccess(scope);
    const providerConfig = await prisma.trackingProviderConfig.findFirst({
      where: { id: providerConfigId, projectId: scope.userId, workspaceId: scope.workspaceId },
    });
    if (!providerConfig) {
      throw new NotFoundError('Tracking provider config not found');
    }

    await prisma.trackingProviderConfig.delete({ where: { id: providerConfig.id } });
    return this.getProfile(scope, providerConfig.trackingProfileId);
  }

  private async getOwnedProfile(scope: AdPulseTenantScope, profileId: string) {
    const profile = await prisma.trackingProfile.findFirst({
      where: { id: profileId, projectId: scope.userId, workspaceId: scope.workspaceId },
      include: { providers: true },
    });

    if (!profile) {
      throw new NotFoundError('Tracking profile not found');
    }

    return profile;
  }

  private normalizeProvider(value: unknown): TrackingProvider {
    const provider = sanitizeOptionalText(value, 80) as TrackingProvider | null;
    if (!provider || !(provider in providerLabels)) {
      throw new BadRequestError('Tracking provider is not supported');
    }

    return provider;
  }
}

export const smartLinkTrackingProfilesService = new SmartLinkTrackingProfilesService();
