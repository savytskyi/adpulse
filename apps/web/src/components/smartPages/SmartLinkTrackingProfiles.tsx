import { useEffect, useRef, useState } from 'react';
import { LuPlus } from 'react-icons/lu';
import { adPulseApi } from '../../lib/api';
import { captureFrontendException } from '../../lib/telemetry';
import type { TrackingProfile, TrackingProvider } from '../../lib/types';
import { ProtectedForm } from '../ProtectedForm';

const trackingProviderOptions: Array<{ value: TrackingProvider; label: string; requiredFields: string[]; placeholder: string }> = [
  { value: 'META_PIXEL', label: 'Meta Pixel', requiredFields: ['pixelId'], placeholder: '{ "pixelId": "123456789" }' },
  { value: 'GOOGLE_GTAG', label: 'Google tag', requiredFields: ['measurementId or adsConversionId'], placeholder: '{ "measurementId": "G-XXXX", "adsConversionId": "AW-XXXX" }' },
  { value: 'GOOGLE_ANALYTICS_4', label: 'Google Analytics 4', requiredFields: ['measurementId'], placeholder: '{ "measurementId": "G-XXXX" }' },
  { value: 'GOOGLE_ADS', label: 'Google Ads', requiredFields: ['adsConversionId'], placeholder: '{ "adsConversionId": "AW-XXXX", "defaultConversionLabel": "label" }' },
  { value: 'TIKTOK_PIXEL', label: 'TikTok Pixel', requiredFields: ['pixelId'], placeholder: '{ "pixelId": "CXXXX" }' },
  { value: 'LINKEDIN_INSIGHT', label: 'LinkedIn Insight', requiredFields: ['partnerId'], placeholder: '{ "partnerId": "12345", "conversionIds": { "lead": "123" } }' },
  { value: 'POSTHOG', label: 'PostHog', requiredFields: ['apiKey'], placeholder: '{ "apiKey": "phc_...", "host": "https://app.posthog.com" }' },
  { value: 'MIXPANEL', label: 'Mixpanel', requiredFields: ['token'], placeholder: '{ "token": "..." }' },
];

function providerLabel(provider: TrackingProvider) {
  return trackingProviderOptions.find((option) => option.value === provider)?.label || provider;
}

function defaultProviderConfig(provider: TrackingProvider) {
  if (provider === 'GOOGLE_GTAG') return { measurementId: 'G-', adsConversionId: '' };
  if (provider === 'GOOGLE_ANALYTICS_4') return { measurementId: 'G-' };
  if (provider === 'GOOGLE_ADS') return { adsConversionId: 'AW-', defaultConversionLabel: '' };
  if (provider === 'LINKEDIN_INSIGHT') return { partnerId: '', conversionIds: { lead: '' } };
  if (provider === 'POSTHOG') return { apiKey: '', host: 'https://app.posthog.com' };
  if (provider === 'MIXPANEL') return { token: '' };
  return { pixelId: '' };
}

function validateProviderDraft(provider: TrackingProvider, config: Record<string, unknown>) {
  const has = (key: string) => typeof config[key] === 'string' && String(config[key]).trim().length > 0;
  if (provider === 'GOOGLE_GTAG') return has('measurementId') || has('adsConversionId');
  if (provider === 'GOOGLE_ANALYTICS_4') return has('measurementId');
  if (provider === 'GOOGLE_ADS') return has('adsConversionId');
  if (provider === 'LINKEDIN_INSIGHT') return has('partnerId');
  if (provider === 'POSTHOG') return has('apiKey');
  if (provider === 'MIXPANEL') return has('token');
  return has('pixelId');
}

export function useSmartLinkTrackingProfiles(token: string, workspaceId: string) {
  const [profiles, setProfiles] = useState<TrackingProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (loaded) return;
    let current = true;
    adPulseApi.listTrackingProfiles(token, workspaceId).then((next) => {
      if (!current) return;
      setProfiles(next);
      setError(null);
      setLoaded(true);
    }).catch((failure) => {
      if (!current) return;
      captureFrontendException(failure, { area: 'smart_link_tracking_profiles_load' });
      setError(failure instanceof Error ? failure.message : 'Unable to load tracking profiles');
    });
    return () => { current = false; };
  }, [loaded, token, workspaceId]);

  function updateProfile(profile: TrackingProfile) {
    setProfiles((current) => current.some((item) => item.id === profile.id)
      ? current.map((item) => item.id === profile.id ? profile : item)
      : [...current, profile]);
  }

  return { profiles, error, loading: !loaded, updateProfile };
}

export function SmartLinkTrackingProfiles({
  token, workspaceId, readOnly, tracking,
}: {
  token: string;
  workspaceId: string;
  readOnly: boolean;
  tracking: ReturnType<typeof useSmartLinkTrackingProfiles>;
}) {
  const { profiles: trackingProfiles, loading, updateProfile } = tracking;
  const [actionError, setActionError] = useState<string | null>(null);
  const [newProfileName, setNewProfileName] = useState('');
  const [selectedProfileId, setProviderProfileId] = useState('');
  const [providerType, setProviderType] = useState<TrackingProvider>('META_PIXEL');
  const [providerConfigJson, setProviderConfigJson] = useState(JSON.stringify(defaultProviderConfig('META_PIXEL'), null, 2));
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const providerProfileId = trackingProfiles.find((profile) => profile.id === selectedProfileId)?.id ?? trackingProfiles[0]?.id ?? '';
  const isWorkspaceReadOnly = readOnly || loading || busy;
  const error = actionError || tracking.error;

  async function changeProfile(action: () => Promise<TrackingProfile>, area: string, fallback: string) {
    if (isWorkspaceReadOnly || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const updated = await action();
      updateProfile(updated);
      setProviderProfileId(updated.id);
      return true;
    } catch (failure) {
      captureFrontendException(failure, { area });
      setActionError(failure instanceof Error ? failure.message : fallback);
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function handleCreateTrackingProfile() {
    const name = newProfileName.trim();
    if (name && await changeProfile(
      () => adPulseApi.createTrackingProfile(token, { name }, workspaceId),
      'smart_link_tracking_profile_create', 'Unable to create tracking profile',
    )) setNewProfileName('');
  }

  async function handleAddTrackingProvider() {
    if (!providerProfileId) return;
    if (await changeProfile(async () => {
      const config = JSON.parse(providerConfigJson) as Record<string, unknown> | null;
      if (!config || !validateProviderDraft(providerType, config)) {
        const option = trackingProviderOptions.find((item) => item.value === providerType);
        throw new Error(`Missing required provider field: ${option?.requiredFields.join(', ') || 'public ID'}`);
      }
      return adPulseApi.createTrackingProviderConfig(token, providerProfileId, {
        provider: providerType, name: providerLabel(providerType), enabled: true, config,
      }, workspaceId);
    }, 'smart_link_tracking_provider_create', 'Unable to add tracking provider')) {
      setProviderConfigJson(JSON.stringify(defaultProviderConfig(providerType), null, 2));
    }
  }

  function handleToggleTrackingProvider(providerConfigId: string, enabled: boolean) {
    return changeProfile(
      () => adPulseApi.updateTrackingProviderConfig(token, providerConfigId, { enabled }, workspaceId),
      'smart_link_tracking_provider_toggle', 'Unable to update tracking provider',
    );
  }

  function handleDeleteTrackingProvider(providerConfigId: string) {
    return changeProfile(
      () => adPulseApi.deleteTrackingProviderConfig(token, providerConfigId, workspaceId),
      'smart_link_tracking_provider_delete', 'Unable to remove tracking provider',
    );
  }

  return (
    <section className="panel-card">
      <div className="section-header">
        <div>
          <p className="eyebrow">Tracking profiles</p>
          <h3>Reusable pixels and analytics codes</h3>
          <p className="muted-text">Profiles keep public IDs reusable across Smart Pages. Server-side tokens are accepted by the API but never returned to the public runtime.</p>
        </div>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      <div className="smart-link-pages__settings-grid">
        <label>
          New profile name
          <input disabled={isWorkspaceReadOnly} onChange={(event) => setNewProfileName(event.target.value)} placeholder="Telegram funnel tracking" type="text" value={newProfileName} />
        </label>
        <div className="button-row smart-link-pages__align-end">
          <button className="primary-button" disabled={isWorkspaceReadOnly || !newProfileName.trim()} onClick={handleCreateTrackingProfile} type="button"><LuPlus /> Create profile</button>
        </div>
      </div>
      <div className="smart-link-pages__variant-grid">
        {trackingProfiles.map((profile) => (
          <article className="smart-link-pages__variant-card" key={profile.id}>
            <strong>{profile.name}</strong>
            <span className="muted-text">{profile.isDefault ? 'Default profile' : 'Reusable profile'} · {profile.providers.length} provider{profile.providers.length === 1 ? '' : 's'}</span>
            {profile.description ? <span className="muted-text">{profile.description}</span> : null}
            <div className="smart-link-pages__cta-list">
              {profile.providers.map((provider) => (
                <div className="smart-link-pages__cta-row" key={provider.id}>
                  <strong>{provider.name}</strong>
                  <span className="muted-text">{providerLabel(provider.provider)}</span>
                  <label className="checkbox-row"><input checked={provider.enabled} disabled={isWorkspaceReadOnly} onChange={(event) => handleToggleTrackingProvider(provider.id, event.target.checked)} type="checkbox" />Enabled</label>
                  <button className="secondary-button" disabled={isWorkspaceReadOnly} onClick={() => handleDeleteTrackingProvider(provider.id)} type="button">Remove</button>
                </div>
              ))}
            </div>
          </article>
        ))}
        {trackingProfiles.length === 0 && !loading && !error ? <p className="muted-text">Create a profile before attaching pixels to a Smart Page.</p> : null}
      </div>
      {trackingProfiles.length > 0 ? (
        <ProtectedForm form="tracking_provider">
          <div className="smart-link-pages__settings-grid">
            <label>
              Profile
              <select disabled={isWorkspaceReadOnly} onChange={(event) => setProviderProfileId(event.target.value)} value={providerProfileId}>
                {trackingProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </label>
            <label>
              Provider
              <select disabled={isWorkspaceReadOnly} onChange={(event) => {
                const nextProvider = event.target.value as TrackingProvider;
                setProviderType(nextProvider);
                setProviderConfigJson(JSON.stringify(defaultProviderConfig(nextProvider), null, 2));
              }} value={providerType}>
                {trackingProviderOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label>
              Config JSON
              <textarea className="smart-link-pages__textarea" disabled={isWorkspaceReadOnly} onChange={(event) => setProviderConfigJson(event.target.value)} placeholder={trackingProviderOptions.find((option) => option.value === providerType)?.placeholder} value={providerConfigJson} />
            </label>
            <div className="button-row smart-link-pages__align-end">
              <button className="primary-button" disabled={isWorkspaceReadOnly} onClick={handleAddTrackingProvider} type="button"><LuPlus /> Add provider</button>
            </div>
          </div>
        </ProtectedForm>
      ) : null}
    </section>
  );
}
