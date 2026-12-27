import { useCallback, useEffect, useRef, useState } from 'react';
import { adPulseApi } from '../lib/api';
import {
  buildIntegrationReconnectWarnings,
  INTEGRATION_RECONNECT_WARNINGS_EVENT,
  type IntegrationReconnectWarning,
  type IntegrationReconnectWarningsEventDetail,
} from '../lib/integrationReconnectWarnings';
import { captureFrontendException } from '../lib/telemetry';

type ReconnectWarningFailure = {
  area: string;
  reason: unknown;
};

function normalizeWorkspaceId(workspaceId: string | null | undefined) {
  return workspaceId?.trim() || null;
}

function reportReconnectWarningFailures(failures: ReconnectWarningFailure[]) {
  failures.forEach(({ area, reason }) => {
    captureFrontendException(reason, { area });
  });
}

async function fetchIntegrationReconnectWarnings(token: string, workspaceId: string) {
  const [integrationsResult, audienceOverviewResult, organicSocialOverviewResult, attributionOverviewResult, paymentOverviewResult] = await Promise.allSettled([
    adPulseApi.getIntegrations(token, workspaceId),
    adPulseApi.getAudienceConnectionsOverview(token, workspaceId),
    adPulseApi.getOrganicSocialConnections(token, workspaceId),
    adPulseApi.getAttributionConnectionsOverview(token, workspaceId),
    adPulseApi.getPaymentConnectionsOverview(token, workspaceId),
  ] as const);

  const failures = [
    { area: 'global_integrations_reconnect_load', result: integrationsResult },
    { area: 'global_audience_reconnect_load', result: audienceOverviewResult },
    { area: 'global_organic_social_reconnect_load', result: organicSocialOverviewResult },
    { area: 'global_attribution_reconnect_load', result: attributionOverviewResult },
    { area: 'global_payment_reconnect_load', result: paymentOverviewResult },
  ].flatMap(({ area, result }) => (result.status === 'rejected' ? [{ area, reason: result.reason }] : []));

  return {
    failures,
    warnings: buildIntegrationReconnectWarnings({
      integrations: integrationsResult.status === 'fulfilled' ? integrationsResult.value : null,
      audienceOverview: audienceOverviewResult.status === 'fulfilled' ? audienceOverviewResult.value : null,
      organicSocialOverview: organicSocialOverviewResult.status === 'fulfilled' ? organicSocialOverviewResult.value : null,
      attributionOverview: attributionOverviewResult.status === 'fulfilled' ? attributionOverviewResult.value : null,
      paymentOverview: paymentOverviewResult.status === 'fulfilled' ? paymentOverviewResult.value : null,
    }),
  };
}

export function useIntegrationReconnectWarnings(token: string | null | undefined, workspaceId?: string | null) {
  const [warnings, setWarnings] = useState<IntegrationReconnectWarning[]>([]);
  const workspaceIdRef = useRef<string | null>(normalizeWorkspaceId(workspaceId));

  useEffect(() => {
    workspaceIdRef.current = normalizeWorkspaceId(workspaceId);
  }, [workspaceId]);

  const loadWarnings = useCallback(async () => {
    const requestedWorkspaceId = normalizeWorkspaceId(workspaceId);
    if (!token || !requestedWorkspaceId) {
      setWarnings([]);
      return;
    }

    const { failures, warnings: nextWarnings } = await fetchIntegrationReconnectWarnings(token, requestedWorkspaceId);
    if (workspaceIdRef.current === requestedWorkspaceId) {
      reportReconnectWarningFailures(failures);
      setWarnings(nextWarnings);
    }
  }, [token, workspaceId]);

  useEffect(() => {
    let isCurrent = true;
    const requestedWorkspaceId = normalizeWorkspaceId(workspaceId);

    async function loadCurrentWarnings() {
      if (!token || !requestedWorkspaceId) {
        setWarnings([]);
        return;
      }

      setWarnings([]);
      const { failures, warnings: nextWarnings } = await fetchIntegrationReconnectWarnings(token, requestedWorkspaceId);

      if (!isCurrent || workspaceIdRef.current !== requestedWorkspaceId) {
        return;
      }

      reportReconnectWarningFailures(failures);
      setWarnings(nextWarnings);
    }

    void loadCurrentWarnings();

    return () => {
      isCurrent = false;
    };
  }, [token, workspaceId]);

  useEffect(() => {
    function handleWarningsUpdated(event: Event) {
      const detail = (event as CustomEvent<IntegrationReconnectWarning[] | IntegrationReconnectWarningsEventDetail>).detail;

      if (detail && typeof detail === 'object' && !Array.isArray(detail) && 'workspaceId' in detail) {
        if (detail.workspaceId === workspaceIdRef.current && Array.isArray(detail.warnings)) {
          setWarnings(detail.warnings);
        }
        return;
      }

      if (Array.isArray(detail)) {
        setWarnings(detail);
        return;
      }

      void loadWarnings();
    }

    window.addEventListener(INTEGRATION_RECONNECT_WARNINGS_EVENT, handleWarningsUpdated);
    return () => {
      window.removeEventListener(INTEGRATION_RECONNECT_WARNINGS_EVENT, handleWarningsUpdated);
    };
  }, [loadWarnings]);

  return warnings;
}
