import { useCallback, useRef, useState } from 'react';
import { adPulseApi } from '../lib/api';
import { buildIntegrationReconnectWarnings, notifyIntegrationReconnectWarningsChanged } from '../lib/integrationReconnectWarnings';
import { captureFrontendException } from '../lib/telemetry';
import type {
  AttributionConnectionsOverview,
  AudienceConnectionsOverview,
  IntegrationItem,
  MessagingIntegrationsOverview,
  OrganicSocialConnectionsOverviewResponse,
  PaymentConnectionsOverview,
  TelegramTrackedLink,
  TelegramTrackingSettings,
} from '../lib/types';

export function useIntegrationsPageData(token: string | null, workspaceId?: string | null, hasFeatureAccess = true) {
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [audienceOverview, setAudienceOverview] = useState<AudienceConnectionsOverview | null>(null);
  const [attributionOverview, setAttributionOverview] = useState<AttributionConnectionsOverview | null>(null);
  const [messagingOverview, setMessagingOverview] = useState<MessagingIntegrationsOverview | null>(null);
  const [organicSocialOverview, setOrganicSocialOverview] = useState<OrganicSocialConnectionsOverviewResponse | null>(null);
  const [paymentOverview, setPaymentOverview] = useState<PaymentConnectionsOverview | null>(null);
  const [telegramTrackingSettings, setTelegramTrackingSettings] = useState<TelegramTrackingSettings | null>(null);
  const [telegramTrackedLinks, setTelegramTrackedLinks] = useState<TelegramTrackedLink[]>([]);
  const [integrationsLoading, setIntegrationsLoading] = useState(true);
  const [audienceOverviewError, setAudienceOverviewError] = useState<string | null>(null);
  const [attributionOverviewError, setAttributionOverviewError] = useState<string | null>(null);
  const [messagingOverviewError, setMessagingOverviewError] = useState<string | null>(null);
  const [organicSocialOverviewError, setOrganicSocialOverviewError] = useState<string | null>(null);
  const [paymentOverviewError, setPaymentOverviewError] = useState<string | null>(null);
  const loadRequestIdRef = useRef(0);
  const activeWorkspaceIdRef = useRef<string | null>(workspaceId ?? null);
  const dataWorkspaceIdRef = useRef<string | null>(null);
  const telegramForwardingSecretRef = useRef<string | null>(null);
  activeWorkspaceIdRef.current = workspaceId ?? null;

  const applyTelegramTrackingSettings = useCallback((settings: TelegramTrackingSettings | null) => {
    dataWorkspaceIdRef.current = workspaceId ?? null;
    telegramForwardingSecretRef.current = settings?.customerBotForwardingSecret || null;
    setTelegramTrackingSettings(settings);
  }, [workspaceId]);

  const loadIntegrations = useCallback(async (options?: { showLoading?: boolean; workspaceId?: string | null }) => {
    if (!token) {
      return [];
    }

    const showLoading = options?.showLoading ?? true;
    const hasWorkspaceOverride = Boolean(options && Object.prototype.hasOwnProperty.call(options, 'workspaceId'));
    const activeWorkspaceIdAtStart = workspaceId ?? null;
    const requestWorkspaceId = hasWorkspaceOverride
      ? options?.workspaceId || undefined
      : workspaceId || undefined;
    const requestWorkspaceKey = requestWorkspaceId ?? null;
    const isActiveWorkspaceRequest = requestWorkspaceKey === activeWorkspaceIdAtStart;
    const requestId = loadRequestIdRef.current + 1;
    loadRequestIdRef.current = requestId;

    function shouldApplyLoad() {
      return loadRequestIdRef.current === requestId
        && (!isActiveWorkspaceRequest || activeWorkspaceIdRef.current === activeWorkspaceIdAtStart);
    }

    if (showLoading) {
      setIntegrationsLoading(true);
      if (dataWorkspaceIdRef.current !== requestWorkspaceKey) {
        setIntegrations([]);
        setAudienceOverview(null);
        setAttributionOverview(null);
        setMessagingOverview(null);
        setOrganicSocialOverview(null);
        setPaymentOverview(null);
        setTelegramTrackingSettings(null);
        setTelegramTrackedLinks([]);
        setAudienceOverviewError(null);
        setAttributionOverviewError(null);
        setMessagingOverviewError(null);
        setOrganicSocialOverviewError(null);
        setPaymentOverviewError(null);
        telegramForwardingSecretRef.current = null;
      }
    }

    try {
      const [integrationsResult, audienceOverviewResult, attributionOverviewResult, messagingOverviewResult, organicSocialOverviewResult, paymentOverviewResult, telegramSettingsResult, telegramLinksResult] = await Promise.allSettled([
        adPulseApi.getIntegrations(token, requestWorkspaceId),
        adPulseApi.getAudienceConnectionsOverview(token, requestWorkspaceId),
        hasFeatureAccess ? adPulseApi.getAttributionConnectionsOverview(token, requestWorkspaceId) : null,
        hasFeatureAccess ? adPulseApi.getMessagingIntegrationsOverview(token, requestWorkspaceId) : null,
        hasFeatureAccess ? adPulseApi.getOrganicSocialConnections(token, requestWorkspaceId) : null,
        adPulseApi.getPaymentConnectionsOverview(token, requestWorkspaceId),
        adPulseApi.getTelegramTrackingSettings(token, requestWorkspaceId),
        adPulseApi.getTelegramTrackedLinks(token, requestWorkspaceId),
      ]);

      if (!shouldApplyLoad()) {
        return [];
      }

      if (integrationsResult.status !== 'fulfilled') {
        throw integrationsResult.reason;
      }

      if (audienceOverviewResult.status !== 'fulfilled') {
        captureFrontendException(audienceOverviewResult.reason, { area: 'audience_connections_load' });
      }

      if (attributionOverviewResult.status !== 'fulfilled') {
        captureFrontendException(attributionOverviewResult.reason, { area: 'attribution_connections_load' });
      }

      if (paymentOverviewResult.status !== 'fulfilled') {
        captureFrontendException(paymentOverviewResult.reason, { area: 'payment_connections_load' });
      }

      if (messagingOverviewResult.status !== 'fulfilled') {
        captureFrontendException(messagingOverviewResult.reason, { area: 'messaging_connections_load' });
      }

      if (organicSocialOverviewResult.status !== 'fulfilled') {
        captureFrontendException(organicSocialOverviewResult.reason, { area: 'organic_social_connections_load' });
      }

      if (telegramSettingsResult.status !== 'fulfilled') {
        captureFrontendException(telegramSettingsResult.reason, { area: 'telegram_tracking_settings_load' });
      }

      if (telegramLinksResult.status !== 'fulfilled') {
        captureFrontendException(telegramLinksResult.reason, { area: 'telegram_tracked_links_load' });
      }

      const nextIntegrations = integrationsResult.value;
      const nextTelegramTrackingSettings = telegramSettingsResult.status === 'fulfilled'
        ? telegramSettingsResult.value
          ? {
              ...telegramSettingsResult.value,
              customerBotForwardingSecret: telegramSettingsResult.value.customerBotForwardingSecret || telegramForwardingSecretRef.current,
            }
          : null
        : null;
      const nextTelegramTrackedLinks = telegramLinksResult.status === 'fulfilled' ? telegramLinksResult.value : [];
      const nextAudienceOverviewError = audienceOverviewResult.status === 'fulfilled'
        ? null
        : audienceOverviewResult.reason instanceof Error
          ? audienceOverviewResult.reason.message
          : 'Unable to load audience connections';
      const nextAttributionOverviewError = attributionOverviewResult.status === 'fulfilled'
        ? null
        : attributionOverviewResult.reason instanceof Error
          ? attributionOverviewResult.reason.message
          : 'Unable to load attribution connections';
      const nextPaymentOverviewError = paymentOverviewResult.status === 'fulfilled'
        ? null
        : paymentOverviewResult.reason instanceof Error
          ? paymentOverviewResult.reason.message
          : 'Unable to load payment connections';
      const nextMessagingOverviewError = messagingOverviewResult.status === 'fulfilled'
        ? null
        : messagingOverviewResult.reason instanceof Error
          ? messagingOverviewResult.reason.message
          : 'Unable to load messaging connections';
      const nextOrganicSocialOverviewError = organicSocialOverviewResult.status === 'fulfilled'
        ? null
        : organicSocialOverviewResult.reason instanceof Error
          ? organicSocialOverviewResult.reason.message
          : 'Unable to load audience channel connections';

      if (shouldApplyLoad()) {
        dataWorkspaceIdRef.current = requestWorkspaceId ?? null;
        setIntegrations(nextIntegrations);
        setAudienceOverviewError(nextAudienceOverviewError);
        setAttributionOverviewError(nextAttributionOverviewError);
        setMessagingOverviewError(nextMessagingOverviewError);
        setOrganicSocialOverviewError(nextOrganicSocialOverviewError);
        setPaymentOverviewError(nextPaymentOverviewError);
        if (audienceOverviewResult.status === 'fulfilled') {
          setAudienceOverview(audienceOverviewResult.value);
        }
        if (attributionOverviewResult.status === 'fulfilled') {
          setAttributionOverview(attributionOverviewResult.value);
        }
        if (paymentOverviewResult.status === 'fulfilled') {
          setPaymentOverview(paymentOverviewResult.value);
        } else {
          setPaymentOverview(null);
        }
        if (messagingOverviewResult.status === 'fulfilled') {
          setMessagingOverview(messagingOverviewResult.value);
        } else {
          setMessagingOverview(null);
        }
        if (organicSocialOverviewResult.status === 'fulfilled') {
          setOrganicSocialOverview(organicSocialOverviewResult.value);
        } else {
          setOrganicSocialOverview(null);
        }
        if (telegramSettingsResult.status === 'fulfilled') {
          setTelegramTrackingSettings(nextTelegramTrackingSettings);
          telegramForwardingSecretRef.current = nextTelegramTrackingSettings?.customerBotForwardingSecret || null;
        } else {
          setTelegramTrackingSettings(null);
          telegramForwardingSecretRef.current = null;
        }
        if (telegramLinksResult.status === 'fulfilled') {
          setTelegramTrackedLinks(nextTelegramTrackedLinks);
        } else {
          setTelegramTrackedLinks([]);
        }
        if (audienceOverviewResult.status !== 'fulfilled') {
          setAudienceOverview(null);
        }
        if (attributionOverviewResult.status !== 'fulfilled') {
          setAttributionOverview(null);
        }
        notifyIntegrationReconnectWarningsChanged(buildIntegrationReconnectWarnings({
          integrations: nextIntegrations,
          audienceOverview: audienceOverviewResult.status === 'fulfilled' ? audienceOverviewResult.value : null,
          organicSocialOverview: organicSocialOverviewResult.status === 'fulfilled' ? organicSocialOverviewResult.value : null,
          attributionOverview: attributionOverviewResult.status === 'fulfilled' ? attributionOverviewResult.value : null,
          paymentOverview: paymentOverviewResult.status === 'fulfilled' ? paymentOverviewResult.value : null,
        }), requestWorkspaceId || null);
      }

      return nextIntegrations;
    } finally {
      if (showLoading && shouldApplyLoad()) {
        setIntegrationsLoading(false);
      }
    }
  }, [hasFeatureAccess, token, workspaceId]);

  return {
    integrations,
    audienceOverview,
    attributionOverview,
    messagingOverview,
    organicSocialOverview,
    paymentOverview,
    telegramTrackingSettings,
    telegramTrackedLinks,
    integrationsLoading,
    audienceOverviewError,
    attributionOverviewError,
    messagingOverviewError,
    organicSocialOverviewError,
    paymentOverviewError,
    applyTelegramTrackingSettings,
    loadIntegrations,
  };
}
