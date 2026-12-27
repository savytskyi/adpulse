import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveAccountInterpretation } from '../lib/accountInterpretation';
import { adPulseApi, settingsApi, workspaceApi } from '../lib/api';
import { DEFAULT_CUSTOM_REPORT_TEMPLATE } from '../lib/customReportTemplate';
import { isAccessRequiredError } from '../lib/integrationsPage';
import { isSupportedIntegrationPlatform } from '../lib/platformCatalog';
import { captureFrontendException } from '../lib/telemetry';
import type { IntegrationItem, LatestReport, ReportConfig, SettingsProfile, WorkspaceMembersResponse } from '../lib/types';

function toConfigForm(config: ReportConfig): ReportConfig {
  const interpretation = resolveAccountInterpretation(config);
  return {
    ...config,
    funnelType: config.funnelType || interpretation.funnelType,
    primaryKpi: config.primaryKpi || interpretation.primaryKpi,
    reportContentMode: config.reportContentMode === 'custom' ? 'custom' : 'standard',
    customReportTemplate: config.customReportTemplate || DEFAULT_CUSTOM_REPORT_TEMPLATE,
    includedPlatforms: config.includedPlatforms.filter((platform) => isSupportedIntegrationPlatform(platform)),
  };
}

function toProfileForm(profile: SettingsProfile): SettingsProfile {
  return { ...profile, birthdate: profile.birthdate ? new Date(profile.birthdate).toISOString().slice(0, 10) : null };
}

/**
 * Loads the settings of one workspace. The page mounts it again for another workspace. `config` and `profile` hold the
 * unsaved input too, so each part reloads on its own and never replaces what the person typed elsewhere.
 */
export function useSettingsData(token: string | null, workspaceId: string, hasFeatureAccess = true) {
  const [config, setConfig] = useState<ReportConfig | null>(null);
  const [profile, setProfile] = useState<SettingsProfile | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [latestReport, setLatestReport] = useState<LatestReport | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reportConfigDenied, setReportConfigDenied] = useState(false);
  const [reportConfigError, setReportConfigError] = useState<string | null>(null);
  const isProfileLoaded = useRef(false);
  const isReportConfigLoaded = useRef(false);

  const fetchIntegrations = useCallback(async (requestToken: string) => {
    try {
      return await adPulseApi.getIntegrations(requestToken);
    } catch (error) {
      if (!isAccessRequiredError(error)) captureFrontendException(error, { area: 'settings_telegram_delivery_load' });
      return [];
    }
  }, []);

  useEffect(() => {
    // A refreshed token shows the same data, so the profile form stays as it is.
    if (!token || isProfileLoaded.current) return undefined;

    let isCurrent = true;
    setLoadError(null);
    void settingsApi.getProfile(token, workspaceId).then((nextProfile) => {
      if (!isCurrent) return;
      isProfileLoaded.current = true;
      setProfile(toProfileForm(nextProfile));
    }).catch((error) => {
      if (isCurrent) setLoadError(error instanceof Error ? error.message : 'Unable to load settings');
    });
    return () => { isCurrent = false; };
  }, [token, workspaceId]);

  useEffect(() => {
    if (!token || !hasFeatureAccess || isReportConfigLoaded.current) return undefined;

    let isCurrent = true;
    setReportConfigError(null);
    setReportConfigDenied(false);
    void Promise.all([
      adPulseApi.getReportConfig(token),
      adPulseApi.getLatestReport(token).catch(() => null),
      fetchIntegrations(token),
    ]).then(([nextConfig, nextReport, nextIntegrations]) => {
      if (!isCurrent) return;
      isReportConfigLoaded.current = true;
      setConfig(toConfigForm(nextConfig));
      setLatestReport(nextReport);
      setIntegrations(nextIntegrations);
    }).catch((error) => {
      if (!isCurrent) return;
      if (isAccessRequiredError(error)) {
        setReportConfigDenied(true);
        return;
      }
      setReportConfigError(error instanceof Error ? error.message : 'Unable to load report settings');
    });
    return () => { isCurrent = false; };
  }, [fetchIntegrations, hasFeatureAccess, token]);

  const reloadIntegrations = useCallback(async () => {
    if (token) setIntegrations(await fetchIntegrations(token));
  }, [fetchIntegrations, token]);

  async function reloadProfile() {
    if (token) setProfile(toProfileForm(await settingsApi.getProfile(token, workspaceId)));
  }

  return { config, integrations, latestReport, loadError, profile, reportConfigDenied, reportConfigError, reloadIntegrations, reloadProfile, setConfig, setProfile };
}

/** Only the owner may read the members. */
export function useWorkspaceMembers(token: string | null, canWrite: boolean) {
  const [members, setMembers] = useState<WorkspaceMembersResponse | null>(null);

  const reloadMembers = useCallback(async () => {
    setMembers(token && canWrite ? await workspaceApi.listMembers(token) : null);
  }, [canWrite, token]);

  useEffect(() => {
    reloadMembers().catch((error) => captureFrontendException(error, { area: 'settings_workspace_members' }));
  }, [reloadMembers]);

  return { members, reloadMembers };
}
